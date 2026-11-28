import type { IPlatformSDK } from '../sdk/types';
import { HudController } from '../ui/hud';
import {
  createEnemiesForWave,
  createWaveObstacles3D,
  DIFFICULTY_CONFIG,
  getWaveDistance,
  getWaveEnemyCount,
  updateEnemyAI3D,
} from './ai';
import { SoundEngine } from './audio';
import { Camera } from './camera';
import {
  BRIDGE_WALK_HALF_X,
  clampFighterPosition,
  createFighter,
  getArenaZoneLines,
  getSpearSpawnPoint3D,
  triggerFighterJump,
  updateFighter,
} from './fighter';
import { InputController } from './input';
import {
  createSpear3D,
  evaluateJumpNearMiss3D,
  evaluateMatrixNearMiss3D,
  resolveSpearClash3D,
  splitTripleSpear3D,
  stepSpear3D,
  testSpearHitsFighter3D,
  testSpearObstacle3D,
} from './physics';
import { NeonRenderer } from './renderer';
import type {
  AimStyle,
  Difficulty,
  FighterId,
  FighterState,
  FloatingText,
  GameMode,
  GameScreen,
  HitZone,
  ObstacleEntity,
  Particle,
  SaveData,
  ShockwaveRing,
  SpearEntity,
  WeaponType,
} from './types';
import { createDefaultSave, deserializeSave, serializeSave, SKINS, WEAPON_ORDER, WEAPONS } from './weapons';

const FIXED_DT = 1 / 100;
const MAX_SUBSTEPS = 4;
const MAX_PARTICLES = 55;
const MAX_RINGS = 10;
const MAX_SPEARS = 40;

export class MatrixSpearEngine {
  private ctx: CanvasRenderingContext2D;
  private camera = new Camera();
  private renderer = new NeonRenderer();
  private audio = new SoundEngine();
  private input: InputController;
  private hud: HudController;

  private save: SaveData = createDefaultSave();
  private mode: GameMode = 'endless';
  private screen: GameScreen = 'menu';

  private p1!: FighterState;
  private p2!: FighterState;
  private enemies: FighterState[] = [];
  private spears: SpearEntity[] = [];
  private obstacles: ObstacleEntity[] = [];
  private particles: Particle[] = [];
  private rings: ShockwaveRing[] = [];
  private floatingTexts: FloatingText[] = [];

  private wave = 1;
  private arenaDistance = 24;
  private windAccelX = 0; // 0 for straight-flying Matrix pistol bullets!
  private dodgeStreak = 0;
  private score = 0;
  private sessionCoins = 0;
  private dodgesCount = 0;
  private clashesCount = 0;
  private laserShotsLeft = 0;
  private reviveUsed = false;
  private doubleCoinsUsed = false;

  private timeScale = 1;
  private wasBulletTime = false;
  private hitstopTimer = 0;
  private waveClearTimer = 0;
  private deathSlowMoTimer = 0;
  private pendingDefeated: FighterState | null = null;
  private hitmarkerTimer = 0;
  private hitmarkerHeadshot = false;
  private playerDamageFlashTimer = 0;
  private bulletTimeSfxCooldown = 0;
  private elapsed = 0;
  private hasPlayerThrown = false;
  private hasPlayerDodged = false;
  private demoThrowTimer = 0.7;
  private hudSyncTimer = 0;
  private accumulator = 0;
  private lastFrameTime = 0;
  private firstFrameDispatched = false;
  private rafId = 0;
  private nextObstacleId = 100;

  constructor(private canvas: HTMLCanvasElement, private sdk: IPlatformSDK) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D Canvas context unavailable');
    this.ctx = ctx;

    this.hud = new HudController({
      onStartEndless: () => {
        this.audio.unlock();
        this.audio.playUiClick();
        this.startMatch('endless');
      },
      onStartLocal2P: () => {
        this.audio.unlock();
        this.audio.playUiClick();
        this.startMatch('local2p');
      },
      onResume: () => {
        this.audio.playUiClick();
        this.resumeGame();
      },
      onPauseClick: () => {
        this.audio.playUiClick();
        this.pauseGame();
      },
      onRestart: () => {
        this.audio.playUiClick();
        this.startMatch(this.mode);
      },
      onReturnMenu: () => {
        this.audio.playUiClick();
        this.returnToMenu();
      },
      onToggleAudio: () => {
        this.audio.unlock();
        this.audio.setUserEnabled(!this.audio.isUserEnabled);
        this.audio.playUiClick();
        this.syncHud();
      },
      onSelectWeapon: (weapon) => {
        this.audio.playUiClick();
        if (weapon === 'neon' || this.save.ammo[weapon] > 0) {
          this.p1.selectedWeapon = weapon;
          this.syncHud();
        }
      },
      onBuyWeaponPack: (weapon) => this.buyWeaponPack(weapon),
      onBuyOrEquipSkin: (skinId) => this.buyOrEquipSkin(skinId),
      onChangeAimStyle: (style: AimStyle) => {
        this.save.aimStyle = style;
        this.hud.syncAimStyle(style);
        this.audio.playUiClick();
        void this.persistSave();
      },
      onChangeDifficulty: (difficulty: Difficulty) => {
        this.save.difficulty = difficulty;
        this.hud.syncDifficulty(difficulty);
        this.audio.playUiClick();
        void this.persistSave();
      },
      onRequestLaserAd: () => void this.handleLaserAd(),
      onRequestReviveAd: () => void this.handleReviveAd(),
      onRequestDoubleCoinsAd: () => void this.handleDoubleCoinsAd(),
    });

    this.input = new InputController(canvas, this.camera, {
      getMode: () => this.mode,
      getAimStyle: () => this.save.aimStyle,
      isPlaying: () => this.screen === 'playing',
      onUnlockAudio: () => this.audio.unlock(),
      onLookUpdate: (id, lookYaw, lookPitch) => {
        const f = this.getFighter(id);
        f.lookYaw = lookYaw;
        f.lookPitch = lookPitch;
        this.syncFighterAimFromCrosshair(f);
      },
      onMoveInput: (id, forward, right) => {
        const f = this.getFighter(id);
        f.moveForward = forward;
        f.moveRight = right;
      },
      onThrow: (id, power) => {
        const f = this.getFighter(id);
        f.charging = false;
        if (!f.alive || f.throwCooldown > 0) return;
        if (id === 'p1') this.hasPlayerThrown = true;
        this.syncFighterAimFromCrosshair(f);
        f.aimPower = power;
        this.fireFighterSpear(f);
      },
      onDodgeChange: (id, active) => {
        if (id === 'p1' && active) this.hasPlayerDodged = true;
        this.getFighter(id).dodgeInput = active;
      },
      onJump: (id) => {
        const f = this.getFighter(id);
        if (triggerFighterJump(f)) {
          this.onFighterJumpVfx(f);
        }
      },
      onCrouchChange: (id, active) => {
        this.getFighter(id).crouchInput = active;
      },
      onSelectWeaponIndex: (idx) => {
        if (this.mode !== 'endless') return;
        const w = WEAPON_ORDER[idx];
        if (!w) return;
        if (w === 'neon' || this.save.ammo[w] > 0) {
          this.p1.selectedWeapon = w;
          this.audio.playUiClick();
          this.syncHud();
        }
      },
      onCycleWeapon: (delta) => {
        if (this.mode !== 'endless') return;
        const available = WEAPON_ORDER.filter((w) => w === 'neon' || this.save.ammo[w] > 0);
        if (available.length <= 1) return;
        const curIdx = available.indexOf(this.p1.selectedWeapon);
        const nextIdx = (curIdx + delta + available.length) % available.length;
        this.p1.selectedWeapon = available[nextIdx];
        this.audio.playUiClick();
        this.syncHud();
      },
      onTogglePause: () => {
        if (this.screen === 'playing') this.pauseGame();
        else if (this.screen === 'paused') this.resumeGame();
      },
      onPointerLockLost: () => {
        if (this.screen === 'playing') this.pauseGame();
      },
    });

    this.setupDemoScene();
    this.bindLifecycle();
  }

  async boot(): Promise<void> {
    await this.sdk.init();
    this.audio.setPlatformEnabled(this.sdk.isAudioEnabled());

    const rawSave = await this.sdk.loadData();
    this.save = deserializeSave(rawSave);
    this.applyPlayerSkin();
    this.hud.syncAimStyle(this.save.aimStyle);
    this.hud.syncDifficulty(this.save.difficulty);
    this.hud.showMenu(this.save);

    this.handleResize();
    window.addEventListener('resize', () => this.handleResize());

    this.lastFrameTime = performance.now();
    this.rafId = requestAnimationFrame((t) => this.loop(t));
  }

  private bindLifecycle(): void {
    this.sdk.onAudioChange((enabled) => {
      this.audio.setPlatformEnabled(enabled);
      this.syncHud();
    });
    this.sdk.onPause(() => {
      this.audio.setPaused(true);
      if (this.screen === 'playing') this.pauseGame();
    });
    this.sdk.onResume(() => {
      this.audio.setPaused(false);
    });
  }

  private handleResize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const dpr = Math.min(1.5, window.devicePixelRatio || 1);
    this.canvas.width = Math.floor(w * dpr);
    this.canvas.height = Math.floor(h * dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.camera.resize(w, h, dpr);
  }

  private getFighter(id: FighterId): FighterState {
    return id === 'p1' ? this.p1 : this.p2;
  }

  private getViewportForFighter(id: FighterId) {
    if (this.mode === 'local2p') {
      const halfW = Math.floor(this.camera.width * 0.5);
      return id === 'p1'
        ? { x: 0, y: 0, w: halfW, h: this.camera.height }
        : { x: halfW, y: 0, w: this.camera.width - halfW, h: this.camera.height };
    }
    return { x: 0, y: 0, w: this.camera.width, h: this.camera.height };
  }

  /**
   * Computes exact parallax-free 3D aim angles from the fighter's weapon hand directly
   * toward the 3D world point under the center crosshair at the targeted enemy's depth plane.
   */
  private syncFighterAimFromCrosshair(f: FighterState): void {
    const vp = this.getViewportForFighter(f.id);
    const cam = this.camera.buildOverShoulder(f, vp, 0);

    let targetZ = this.arenaDistance;
    if (f.id === 'p1' && this.mode === 'endless' && this.enemies.length > 0) {
      // Pick the alive enemy closest to center crosshair so staggered rows are hit dead-on!
      const cx = vp.x + vp.w * 0.5;
      const cy = vp.y + vp.h * 0.5;
      let bestDistSq = Infinity;
      let bestZ = this.p2?.z ?? this.arenaDistance;
      for (const e of this.enemies) {
        if (!e.alive) continue;
        const proj = this.camera.project({ x: e.x, y: e.groundY + 1.25 * e.scale + e.jumpY, z: e.z }, cam, vp);
        if (!proj.visible) continue;
        const dSq = (proj.x - cx) * (proj.x - cx) + (proj.y - cy) * (proj.y - cy);
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestZ = e.z;
        }
      }
      targetZ = bestZ;
    } else {
      const opp = f.id === 'p1' ? this.p2 : this.p1;
      if (!opp) return;
      targetZ = opp.z;
    }

    // Crosshair is always locked dead-center (0, 0) in CS2 FPS mode!
    const target3D = this.camera.unprojectCrosshairToTarget(0, 0, cam, vp, targetZ);
    const spawn = getSpearSpawnPoint3D(f);
    const { yaw, pitch } = this.camera.aimAnglesFromSpawnToTarget(spawn, target3D, f.facingZ);
    f.aimYaw = yaw;
    f.aimPitch = pitch;
  }

  private getPlayerSkin() {
    return SKINS.find((s) => s.id === this.save.equippedSkin) ?? SKINS[0];
  }

  private applyPlayerSkin(): void {
    if (!this.p1) return;
    const skin = this.getPlayerSkin();
    this.p1.color = skin.color;
    this.p1.glow = skin.glow;
  }

  private setupDemoScene(): void {
    const skin = this.getPlayerSkin();
    this.arenaDistance = 28;
    this.windAccelX = 0;
    this.p1 = createFighter({
      id: 'p1',
      name: 'NEO',
      x: 0,
      z: 0,
      facingZ: 1,
      color: skin.color,
      glow: skin.glow,
      maxHp: 240,
      helmetHp: 1,
    });
    this.p2 = createFighter({
      id: 'p2',
      name: 'SENTINEL-01',
      x: 0,
      z: this.arenaDistance,
      facingZ: -1,
      color: '#ff2e88',
      glow: 'rgba(255, 46, 136, 0.55)',
      maxHp: 180,
      helmetHp: 1,
    });
    this.enemies = [this.p2];
    this.spears = [];
    this.obstacles = [];
    this.particles = [];
    this.rings = [];
    this.floatingTexts = [];
  }

  private startMatch(mode: GameMode): void {
    this.mode = mode;
    this.screen = 'playing';
    this.wave = 1;
    this.dodgeStreak = 0;
    this.score = 0;
    this.sessionCoins = 0;
    this.dodgesCount = 0;
    this.clashesCount = 0;
    this.laserShotsLeft = 0;
    this.reviveUsed = false;
    this.doubleCoinsUsed = false;
    this.waveClearTimer = 0;
    this.deathSlowMoTimer = 0;
    this.pendingDefeated = null;
    this.hitmarkerTimer = 0;
    this.playerDamageFlashTimer = 0;
    this.hasPlayerThrown = false;
    this.hasPlayerDodged = false;
    this.timeScale = 1;
    this.wasBulletTime = false;
    this.hitstopTimer = 0;
    this.input.resetAll();
    this.input.resetLook();

    if (mode === 'local2p') {
      this.setupLocal2P();
    } else {
      this.setupEndlessWave(1, true);
    }

    this.hud.showPlaying(mode);
    this.canvas.classList.toggle('fps-locked', mode === 'endless');
    if (mode === 'endless') {
      this.input.requestPointerLock();
    }
    this.syncHud();
  }

  private setupLocal2P(): void {
    const skin = this.getPlayerSkin();
    this.arenaDistance = 30;
    this.windAccelX = 0;
    this.p1 = createFighter({
      id: 'p1',
      name: 'PLAYER 1',
      x: 0,
      z: 0,
      facingZ: 1,
      color: skin.color,
      glow: skin.glow,
      maxHp: 240,
      helmetHp: 1,
    });
    this.p2 = createFighter({
      id: 'p2',
      name: 'PLAYER 2',
      x: 0,
      z: this.arenaDistance,
      facingZ: -1,
      color: '#ff2e88',
      glow: 'rgba(255, 46, 136, 0.55)',
      maxHp: 240,
      helmetHp: 1,
    });
    this.enemies = [this.p2];
    this.spears = [];
    this.obstacles = [
      {
        id: this.nextObstacleId++,
        kind: 'shield',
        x: 0,
        y: 1.5,
        z: 15,
        baseX: 0,
        baseY: 1.5,
        width: 2.0,
        height: 1.55,
        depth: 0.4,
        hp: 3,
        maxHp: 3,
        moveAmpX: 1.8,
        moveAmpY: 0,
        moveSpeed: 1.25,
        phase: 0,
        alive: true,
        flashTimer: 0,
      },
    ];
    this.particles = [];
    this.rings = [];
    this.floatingTexts = [];
    this.spawnFloatingText(0, 3.0, 15, '1v1 SPLIT-SCREEN 3D', 'CYBER DUEL', '#00e5ff', 1.15);
  }

  private setupEndlessWave(waveNum: number, resetPlayer: boolean): void {
    this.wave = waveNum;
    this.arenaDistance = getWaveDistance(waveNum);
    this.windAccelX = 0;

    this.obstacles = createWaveObstacles3D(waveNum, this.arenaDistance, this.nextObstacleId);
    this.nextObstacleId += this.obstacles.length + 2;
    this.spears = [];

    const skin = this.getPlayerSkin();
    if (resetPlayer || !this.p1) {
      this.p1 = createFighter({
        id: 'p1',
        name: 'NEO',
        x: 0,
        z: 0,
        facingZ: 1,
        color: skin.color,
        glow: skin.glow,
        maxHp: 240,
        helmetHp: 1,
        shieldHp: 1,
      });
    } else {
      this.p1.hp = Math.min(this.p1.maxHp, this.p1.hp + 65);
      this.p1.stamina = 1;
      this.p1.dodgeDisabledTimer = 0;
      this.p1.throwCooldown = 0;
      this.p1.charging = false;
      if (this.p1.helmetHp <= 0 && waveNum % 2 === 0) this.p1.helmetHp = 1;
      if (this.p1.shieldHp <= 0 && waveNum % 3 === 0) this.p1.shieldHp = 1;
    }

    this.enemies = createEnemiesForWave(waveNum, this.arenaDistance, this.save.difficulty);
    this.p2 = this.enemies[0];
    const botCount = this.enemies.length;
    const isBossWave = this.enemies.some((e) => e.isBoss);

    this.spawnFloatingText(
      0,
      3.1,
      Math.min(20, this.arenaDistance * 0.7),
      isBossWave ? `BOSS WAVE • 1 vs ${botCount}` : `WAVE ${waveNum} • 1 vs ${botCount}`,
      isBossWave
        ? `${this.p2.name} + ${botCount - 1} ESCORTS!`
        : botCount > 1
          ? `${botCount} HOSTILE BOTS INCOMING!`
          : this.p2.name,
      isBossWave ? '#ffd166' : '#00ff9c',
      1.2
    );
  }

  private fireFighterSpear(fighter: FighterState, weaponOverride?: WeaponType): void {
    let weapon = weaponOverride ?? fighter.selectedWeapon;

    if (this.mode === 'endless' && fighter.id === 'p1' && weapon !== 'neon') {
      if (this.save.ammo[weapon] > 0) {
        this.save.ammo[weapon] -= 1;
        if (this.save.ammo[weapon] <= 0) fighter.selectedWeapon = 'neon';
        void this.persistSave();
      } else {
        weapon = 'neon';
        fighter.selectedWeapon = 'neon';
      }
    }

    const isMatrixShot =
      fighter.id === 'p1' && this.timeScale < 0.5 && (fighter.dodgeInput || fighter.leanProgress > 0.2);

    const spawn = getSpearSpawnPoint3D(fighter);
    const yawOffsets = weapon === 'triple' ? [-0.045, 0, 0.045] : [0];
    const shotPower = isMatrixShot ? Math.min(1, fighter.aimPower + 0.1) : fighter.aimPower;
    for (const dyaw of yawOffsets) {
      const bullet = createSpear3D({
        owner: fighter.id,
        weapon,
        pos: spawn,
        facingZ: fighter.facingZ,
        yaw: fighter.aimYaw + dyaw,
        pitch: fighter.aimPitch,
        power: shotPower,
        overcharged: fighter.overcharged,
        colorOverride: weapon === 'neon' ? fighter.color : undefined,
      });
      bullet.hasSplit = true; // Spread fires all 3 straight rounds immediately!
      this.spears.push(bullet);
    }

    fighter.overcharged = false;
    fighter.recoilKick = weapon === 'heavy' ? 1.0 : 0.72;
    fighter.muzzleFlashTimer = isMatrixShot ? 0.022 : 0.055;
    if (isMatrixShot) {
      // Tactical Bullet-Time Counter-Shot: responsive ~0.5s real-time cadence, costs a small stamina burst!
      fighter.stamina = Math.max(0, fighter.stamina - 0.16);
      fighter.throwCooldown = weapon === 'heavy' ? 0.11 : 0.085;
    } else {
      const playerCd = weapon === 'heavy' ? 0.3 : 0.22;
      const botCd = DIFFICULTY_CONFIG[this.save.difficulty].botCooldown;
      fighter.throwCooldown = this.mode === 'local2p' ? playerCd + 0.04 : fighter.id === 'p1' ? playerCd : botCd;
    }

    if (fighter.id === 'p1' && this.laserShotsLeft > 0) {
      this.laserShotsLeft -= 1;
    }

    // Crisp pistol muzzle flash (+ extra Bullet-Time shockwave ring when counter-firing in Matrix!)
    this.spawnBurst(spawn.x, spawn.y, spawn.z, weapon === 'heavy' ? '#ffd166' : fighter.color, isMatrixShot ? 10 : 6);
    this.spawnRing(
      spawn.x,
      spawn.y,
      spawn.z,
      isMatrixShot ? 1.15 : 0.55,
      isMatrixShot ? '#00ff9c' : '#ffffff',
      isMatrixShot ? 3.0 : 2.2
    );
    this.audio.playThrow(weapon === 'heavy' || isMatrixShot, fighter.id === 'p2' && this.mode === 'endless');
    this.syncHud();
  }

  private loop(now: number): void {
    this.rafId = requestAnimationFrame((t) => this.loop(t));
    if (document.hidden) {
      this.lastFrameTime = now;
      return;
    }

    const rawDt = Math.min(0.04, Math.max(0, (now - this.lastFrameTime) / 1000));
    this.lastFrameTime = now;

    if (this.screen === 'playing') {
      this.updatePlaying(rawDt);
    } else if (this.screen === 'menu') {
      this.updateMenuDemo(rawDt);
    } else {
      this.elapsed += rawDt;
      this.camera.update(rawDt, false, false);
    }

    this.renderer.updateAmbient(rawDt * (this.screen === 'playing' ? this.timeScale : 0.65));

    const deathSlowMoIntensity = this.deathSlowMoTimer > 0 ? Math.min(1, this.deathSlowMoTimer / 1.4) : 0;
    const bulletTimeIntensity =
      deathSlowMoIntensity > 0 ? 0 : Math.max(0, Math.min(1, (1 - this.timeScale) / 0.82));
    const showDodgeHint =
      this.screen === 'playing' &&
      this.mode === 'endless' &&
      this.wave === 1 &&
      !this.hasPlayerDodged &&
      this.spears.some((s) => s.active && !s.deflected && s.owner === 'p2' && s.vz < -3 && s.z > 0 && s.z < 18);

    this.renderer.render({
      ctx: this.ctx,
      camera: this.camera,
      p1: this.p1,
      p2: this.p2,
      enemies: this.enemies,
      spears: this.spears,
      obstacles: this.obstacles,
      particles: this.particles,
      rings: this.rings,
      texts: this.floatingTexts,
      mode: this.mode,
      windAccelX: this.windAccelX,
      arenaDistance: this.arenaDistance,
      bulletTimeIntensity,
      deathSlowMoIntensity,
      hitmarkerAlpha: Math.min(1, this.hitmarkerTimer / 0.14),
      hitmarkerHeadshot: this.hitmarkerHeadshot,
      playerDamageFlash: Math.min(1, this.playerDamageFlashTimer / 0.28),
      laserAimCharges: this.laserShotsLeft,
      time: this.elapsed,
      isBossWave: this.screen !== 'menu' && this.mode === 'endless' && this.wave % 5 === 0,
      isMenuDemo: this.screen === 'menu',
      showThrowHint: this.screen === 'playing' && this.mode === 'endless' && this.wave === 1 && !this.hasPlayerThrown,
      showDodgeHint,
    });

    if (!this.firstFrameDispatched) {
      this.firstFrameDispatched = true;
      this.sdk.firstFrameReady();
      this.sdk.gameReady();
    }
  }

  private updateMenuDemo(rawDt: number): void {
    this.elapsed += rawDt;
    this.timeScale = 1;

    updateFighter(this.p1, rawDt);
    updateFighter(this.p2, rawDt);

    this.p1.dodgeInput = this.spears.some(
      (s) => s.active && !s.deflected && s.owner === 'p2' && s.z > -0.5 && s.z < 11
    );
    this.p2.dodgeInput = this.spears.some(
      (s) => s.active && !s.deflected && s.owner === 'p1' && s.z > this.p2.z - 11 && s.z < this.p2.z + 0.5
    );
    this.camera.update(rawDt, this.p1.leanProgress > 0.25, false);

    this.demoThrowTimer -= rawDt;
    if (this.demoThrowTimer <= 0) {
      this.demoThrowTimer = 1.5;
      const s1 = getSpearSpawnPoint3D(this.p1);
      const s2 = getSpearSpawnPoint3D(this.p2);
      if (Math.random() < 0.5) {
        this.spears.push(
          createSpear3D({
            owner: 'p1',
            weapon: 'neon',
            pos: s1,
            facingZ: 1,
            yaw: 0,
            pitch: 0.0,
            power: 0.55,
            overcharged: false,
            colorOverride: this.p1.color,
          }),
          createSpear3D({
            owner: 'p2',
            weapon: 'neon',
            pos: s2,
            facingZ: -1,
            yaw: 0,
            pitch: 0.0,
            power: 0.55,
            overcharged: false,
            colorOverride: this.p2.color,
          })
        );
      } else {
        this.spears.push(
          createSpear3D({
            owner: 'p2',
            weapon: 'neon',
            pos: s2,
            facingZ: -1,
            yaw: 0,
            pitch: 0.008,
            power: 0.55,
            overcharged: false,
            colorOverride: this.p2.color,
          })
        );
      }
    }

    for (const s of this.spears) stepSpear3D(s, rawDt, 0);
    for (let i = 0; i < this.spears.length; i++) {
      for (let j = i + 1; j < this.spears.length; j++) {
        const outcome = resolveSpearClash3D(this.spears[i], this.spears[j]);
        if (outcome.occurred) {
          this.spawnBurst(outcome.point.x, outcome.point.y, outcome.point.z, '#00e5ff', 14);
          this.spawnRing(outcome.point.x, outcome.point.y, outcome.point.z, 1.8, '#00e5ff', 3);
        }
      }
    }

    this.spears = this.spears.filter((s) => s.age < 3.5 && s.z > -10 && s.z < this.arenaDistance + 12);
    this.updateEffects(rawDt);
  }

  private updatePlaying(rawDt: number): void {
    this.input.update(rawDt);
    this.bulletTimeSfxCooldown = Math.max(0, this.bulletTimeSfxCooldown - rawDt);
    this.hitmarkerTimer = Math.max(0, this.hitmarkerTimer - rawDt);
    this.playerDamageFlashTimer = Math.max(0, this.playerDamageFlashTimer - rawDt);

    if (this.hitstopTimer > 0) {
      this.hitstopTimer = Math.max(0, this.hitstopTimer - rawDt);
      this.camera.update(rawDt, this.p1.leanProgress > 0.25, this.p2.leanProgress > 0.25);
      return;
    }

    const p1Bullet = this.isBulletTimeActive(this.p1);
    const p2Bullet = this.mode === 'local2p' && this.isBulletTimeActive(this.p2);
    const anyBulletTime = p1Bullet || p2Bullet;
    if (anyBulletTime && !this.wasBulletTime) {
      // Immediately engage Matrix slow-mo from frame 1 so the backbend & bullets start slow right away!
      this.timeScale = Math.min(this.timeScale, 0.22);
      if (this.bulletTimeSfxCooldown <= 0) {
        this.audio.playMatrixDodge();
        this.bulletTimeSfxCooldown = 0.65;
      }
    }
    this.wasBulletTime = anyBulletTime;

    // Deep Matrix Bullet-Time (0.16x) while holding Shift/RMB; cinematic 0.22x Slow-Mo on fatal knockback!
    const isDeathSlowMo = this.deathSlowMoTimer > 0;
    const targetScale = isDeathSlowMo
      ? 0.22
      : this.waveClearTimer > 0.65
        ? 0.36
        : anyBulletTime
          ? 0.16
          : 1.0;
    const blendRate = isDeathSlowMo ? 14 : anyBulletTime ? 16 : 18;
    this.timeScale += (targetScale - this.timeScale) * Math.min(1, rawDt * blendRate);

    // CS2 First-Person by default; swing out slowly into Matrix 3rd-person (or dramatic death cam!), snap fast back to FPS on release!
    const p1MatrixCam = this.p1.dodgeInput || this.p1.leanProgress > 0.18 || !this.p1.alive;
    const p2MatrixCam = this.p2.dodgeInput || this.p2.leanProgress > 0.18 || !this.p2.alive;
    this.camera.update(rawDt, p1MatrixCam, p2MatrixCam);

    const scaledDt = rawDt * this.timeScale;
    this.elapsed += scaledDt;
    this.accumulator += scaledDt;

    // Keep player 3D aim locked cleanly to crosshair even while jumping/crouching/Matrix leaning
    this.syncFighterAimFromCrosshair(this.p1);
    if (this.mode === 'local2p') {
      this.syncFighterAimFromCrosshair(this.p2);
    }

    let steps = 0;
    while (this.accumulator >= FIXED_DT && steps < MAX_SUBSTEPS) {
      this.fixedStep(FIXED_DT);
      this.accumulator -= FIXED_DT;
      steps++;
    }
    if (this.accumulator > FIXED_DT * MAX_SUBSTEPS) this.accumulator = 0;

    this.updateEffects(scaledDt);

    this.hudSyncTimer -= rawDt;
    if (this.hudSyncTimer <= 0) {
      this.hudSyncTimer = 0.08;
      this.syncHud();
    }

    if (this.deathSlowMoTimer > 0) {
      this.deathSlowMoTimer -= rawDt;
      if (this.deathSlowMoTimer <= 0 && this.screen === 'playing' && this.pendingDefeated) {
        const defeated = this.pendingDefeated;
        this.pendingDefeated = null;
        this.finalizeMatchGameOver(defeated);
      }
      return;
    }

    if (this.waveClearTimer > 0) {
      this.waveClearTimer -= rawDt;
      if (this.waveClearTimer <= 0 && this.screen === 'playing') {
        const nextWave = this.wave + 1;
        if (nextWave % 3 === 0) void this.sdk.showInterstitial();
        this.setupEndlessWave(nextWave, false);
        this.syncHud();
      }
    }
  }

  private isBulletTimeActive(f: FighterState): boolean {
    if (!f.alive) return false;
    return f.dodgeInput && f.jumpY <= 0.04 && f.stamina > 0.02 && f.dodgeDisabledTimer <= 0;
  }

  private fixedStep(dt: number): void {
    const { p1MaxZ, p2MinZ } = getArenaZoneLines(this.arenaDistance);
    const p1Bounds = {
      minX: -BRIDGE_WALK_HALF_X,
      maxX: BRIDGE_WALK_HALF_X,
      minZ: -2.0,
      maxZ: p1MaxZ,
      obstacles: this.obstacles,
    };
    const p2Bounds = {
      minX: -BRIDGE_WALK_HALF_X,
      maxX: BRIDGE_WALK_HALF_X,
      minZ: p2MinZ,
      maxZ: this.arenaDistance + 5.0,
      obstacles: this.obstacles,
    };

    const p1Res = updateFighter(this.p1, dt, p1Bounds);
    if (p1Res.jumped) this.onFighterJumpVfx(this.p1);
    if (p1Res.stepped) this.audio.playFootstep(this.p1.crouchProgress > 0.4);

    for (const enemy of this.enemies) {
      const res = updateFighter(enemy, dt, p2Bounds);
      if (res.jumped) this.onFighterJumpVfx(enemy);
    }

    // Soft bot-to-bot separation so squad bots never stack on top of each other while strafing!
    for (let i = 0; i < this.enemies.length; i++) {
      const a = this.enemies[i];
      if (!a.alive) continue;
      for (let j = i + 1; j < this.enemies.length; j++) {
        const b = this.enemies[j];
        if (!b.alive) continue;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const dist = Math.hypot(dx, dz);
        const minSep = 1.45;
        if (dist > 0.001 && dist < minSep) {
          const push = (minSep - dist) * 0.5;
          const nx = dx / dist;
          const nz = dz / dist;
          a.x -= nx * push;
          a.z -= nz * push;
          b.x += nx * push;
          b.z += nz * push;
          clampFighterPosition(a, p2Bounds);
          clampFighterPosition(b, p2Bounds);
        }
      }
    }

    // In 1v1 Split-Screen keyboard duels, gently assist camera yaw toward the moving opponent
    if (this.mode === 'local2p' && this.p1.alive && this.p2.alive) {
      const targetYawP1 = Math.atan2(this.p2.x - this.p1.x, Math.max(2, this.p2.z - this.p1.z));
      const targetYawP2 = Math.atan2(-(this.p1.x - this.p2.x), Math.max(2, this.p2.z - this.p1.z));
      this.p1.lookYaw += (targetYawP1 - this.p1.lookYaw) * Math.min(1, 3.2 * dt);
      this.p2.lookYaw += (targetYawP2 - this.p2.lookYaw) * Math.min(1, 3.2 * dt);
    }

    for (const obs of this.obstacles) {
      if (!obs.alive) continue;
      if (obs.moveAmpX > 0) {
        obs.x = obs.baseX + Math.sin(this.elapsed * obs.moveSpeed + obs.phase) * obs.moveAmpX;
      }
      if (obs.flashTimer > 0) obs.flashTimer = Math.max(0, obs.flashTimer - dt);
    }

    if (this.mode === 'endless' && this.waveClearTimer <= 0) {
      let aliveCount = 0;
      for (const enemy of this.enemies) {
        if (enemy.alive) aliveCount++;
      }
      for (const enemy of this.enemies) {
        if (!enemy.alive) continue;
        const shot = updateEnemyAI3D({
          ai: enemy,
          player: this.p1,
          spears: this.spears,
          windAccelX: this.windAccelX,
          wave: this.wave,
          dt,
          squadSize: aliveCount,
          difficulty: this.save.difficulty,
        });
        if (shot) {
          enemy.aimYaw = shot.yaw;
          enemy.aimPitch = shot.pitch;
          enemy.aimPower = shot.power;
          this.fireFighterSpear(enemy, shot.weapon);
        }
      }
    }

    const newlySpawned: SpearEntity[] = [];
    for (const s of this.spears) {
      stepSpear3D(s, dt, this.windAccelX);
      if (s.weapon === 'triple' && !s.hasSplit && s.active && s.vy < 1.2 && s.age > 0.25) {
        const extras = splitTripleSpear3D(s);
        if (extras.length > 0) {
          newlySpawned.push(...extras);
          this.spawnBurst(s.x, s.y, s.z, '#00e5ff', 10);
          this.audio.playSplit();
        }
      }
    }
    if (newlySpawned.length > 0) this.spears.push(...newlySpawned);

    // 1. 3D Mid-Air Spear Clash & Parry
    for (let i = 0; i < this.spears.length; i++) {
      for (let j = i + 1; j < this.spears.length; j++) {
        const a = this.spears[i];
        const b = this.spears[j];
        const outcome = resolveSpearClash3D(a, b);
        if (outcome.occurred) {
          this.handleSpearClash(outcome.point.x, outcome.point.y, outcome.point.z, outcome.winner, a, b);
        }
      }
    }

    // 2. 3D Spear vs Obstacles
    for (const s of this.spears) {
      if (!s.active) continue;
      for (const obs of this.obstacles) {
        const res = testSpearObstacle3D(s, obs);
        if (res === 'shield_block') {
          this.audio.playHit('shield');
          this.spawnBurst(s.x, s.y, s.z, '#00e5ff', 12);
        } else if (res === 'shield_break') {
          this.audio.playClash(true);
          this.camera.addShake(8);
          this.spawnBurst(obs.x, obs.y, obs.z, '#00e5ff', 22);
          this.spawnRing(obs.x, obs.y, obs.z, 2.2, '#00e5ff', 3);
          this.spawnFloatingText(obs.x, obs.y + 1.2, obs.z, 'SHIELD SHATTER!', undefined, '#00e5ff', 1.0);
        } else if (res === 'barrel_explode') {
          s.age = 99;
          this.handleBarrelExplosion(obs.x, obs.y, obs.z, s.owner);
        }
      }
    }

    // 3. 3D Bullet vs Fighters + Matrix Near-Miss & CS Jump Dodge
    const allFighters = [this.p1, ...this.enemies];
    for (const s of this.spears) {
      for (const target of allFighters) {
        const zone = testSpearHitsFighter3D(s, target);
        if (zone) {
          this.handleFighterHit(s, target, zone);
          break;
        }
        if (evaluateMatrixNearMiss3D(s, target)) {
          this.handleMatrixDodgeSuccess(target);
        } else if (evaluateJumpNearMiss3D(s, target)) {
          this.handleJumpDodgeSuccess(target);
        }
      }
    }

    this.spears = this.spears.filter(
      (s) => s.age < (s.stuck ? 2.6 : 6.5) && s.z > -12 && s.z < this.arenaDistance + 18 && s.y > -4
    );
    if (this.spears.length > MAX_SPEARS) {
      this.spears.splice(0, this.spears.length - MAX_SPEARS);
    }
  }

  private handleSpearClash(
    x: number,
    y: number,
    z: number,
    winner: 'both' | 'a' | 'b',
    a: SpearEntity,
    b: SpearEntity
  ): void {
    this.clashesCount += 1;
    this.hitstopTimer = 0.05;
    this.camera.addShake(winner === 'both' ? 9 : 13);
    this.audio.playClash(winner !== 'both');

    const color = winner === 'both' ? '#00e5ff' : '#ffd166';
    this.spawnBurst(x, y, z, color, winner === 'both' ? 16 : 24);
    this.spawnRing(x, y, z, winner === 'both' ? 2.0 : 2.8, color, 3.5);

    if (winner === 'both') {
      this.spawnFloatingText(x, y + 0.8, z, 'BULLET CLASH!', '+20', '#00e5ff', 1.05);
      if (this.mode === 'endless') {
        this.dodgeStreak += 1;
        this.score += 20;
        this.addCoins(4);
      }
    } else {
      const winSpear = winner === 'a' ? a : b;
      this.spawnFloatingText(x, y + 0.9, z, 'PERFECT PARRY!', 'PIERCING SHOT!', '#ffd166', 1.2);
      if (this.mode === 'endless' && winSpear.owner === 'p1') {
        this.dodgeStreak += 1;
        this.score += 45;
        this.addCoins(10);
      }
    }
  }

  private handleMatrixDodgeSuccess(fighter: FighterState): void {
    this.dodgesCount += 1;
    fighter.overcharged = true;
    fighter.stamina = Math.min(1, fighter.stamina + 0.42);
    if (this.bulletTimeSfxCooldown <= 0) {
      this.audio.playMatrixDodge();
      this.bulletTimeSfxCooldown = 0.4;
    }
    this.spawnRing(fighter.x, 1.3, fighter.z, 2.2, '#00ff9c', 3.2);
    this.spawnBurst(fighter.x, 1.3, fighter.z, '#00ff9c', 14);
    this.spawnFloatingText(fighter.x, 2.5, fighter.z + fighter.facingZ * 2.5, 'MATRIX DODGE!', 'OVERCHARGE READY', '#00ff9c', 1.15);

    if (this.mode === 'endless' && fighter.id === 'p1') {
      this.dodgeStreak += 1;
      this.score += 35 + this.dodgeStreak * 5;
      this.addCoins(8);
    }
  }

  private onFighterJumpVfx(fighter: FighterState): void {
    this.audio.playJump();
    this.spawnRing(fighter.x, 0.1, fighter.z, 1.3, fighter.color, 2.5);
    this.spawnBurst(fighter.x, 0.15, fighter.z, fighter.color, 7);
  }

  private handleJumpDodgeSuccess(fighter: FighterState): void {
    this.dodgesCount += 1;
    this.spawnRing(fighter.x, 0.4, fighter.z, 1.8, '#00e5ff', 2.8);
    this.spawnFloatingText(fighter.x, 2.4, fighter.z + fighter.facingZ * 2.5, 'JUMP DODGE!', '+25', '#00e5ff', 1.05);
    if (this.mode === 'endless' && fighter.id === 'p1') {
      this.dodgeStreak += 1;
      this.score += 25 + this.dodgeStreak * 5;
      this.addCoins(5);
    }
  }

  private handleFighterHit(spear: SpearEntity, target: FighterState, zone: HitZone): void {
    // Disintegrate spear immediately on impact so it never floats in mid-air
    spear.active = false;
    spear.stuck = false;
    spear.age = 99;
    spear.vx = 0;
    spear.vy = 0;
    spear.vz = 0;

    if (target.shieldHp > 0 && spear.weapon !== 'emp') {
      const dmgShield = spear.weapon === 'heavy' || spear.overcharged ? 2 : 1;
      target.shieldHp = Math.max(0, target.shieldHp - dmgShield);
      if (target.id === 'p1') {
        this.audio.playPlayerHit('shield');
      } else {
        this.audio.playBotHit('shield');
        this.hitmarkerTimer = 0.13;
        this.hitmarkerHeadshot = false;
      }
      this.camera.addShake(6);
      this.spawnBurst(spear.x, spear.y, spear.z, '#00e5ff', 14);
      this.spawnFloatingText(
        target.x,
        2.3 * target.scale,
        target.z,
        target.shieldHp <= 0 ? 'SHIELD BROKEN!' : 'SHIELD BLOCK',
        undefined,
        '#00e5ff',
        1.0
      );
      this.syncHud();
      return;
    }

    let mult = 1.0;
    let label = '';
    let labelColor = '#ff2e88';

    if (zone === 'head') {
      if (target.helmetHp > 0 && spear.weapon !== 'heavy') {
        target.helmetHp -= 1;
        mult = 0.55;
        label = 'HELMET CRACK!';
        labelColor = '#ffd166';
      } else {
        target.helmetHp = 0;
        mult = 1.85;
        label = 'HEADSHOT!';
        labelColor = '#ffd166';
        this.hitstopTimer = 0.055;
        this.camera.addShake(13);
      }
    } else if (zone === 'legs') {
      mult = 0.65;
      label = target.leanProgress > 0.35 ? 'LEG PUNISH!' : 'LEG HIT';
      labelColor = '#ff6b4a';
    } else if (zone === 'arms') {
      mult = 0.65;
      label = 'ARM HIT';
      labelColor = '#ff8c42';
    }

    const dmg = Math.round(spear.damage * mult);
    target.hp = Math.max(0, target.hp - dmg);
    target.hitFlashTimer = 0.16;
    if (target.id === 'p1') this.dodgeStreak = 0;

    if (spear.weapon === 'emp') {
      target.shieldHp = 0;
      target.dodgeDisabledTimer = 4.2;
      this.spawnRing(spear.x, spear.y, spear.z, 2.6, '#c77dff', 3.5);
      this.spawnFloatingText(target.x, 2.8 * target.scale, target.z, 'EMP DISRUPTED!', 'DODGE LOCKED', '#c77dff', 1.0);
    }

    if (target.id === 'p1') {
      // Heavy low-end player hurt feedback + crimson edge damage flash!
      this.audio.playPlayerHit(zone);
      this.playerDamageFlashTimer = zone === 'head' ? 0.36 : 0.25;
    } else {
      // Crisp CS2 bot hitmarker sound + crosshair X-hitmarker flash!
      this.audio.playBotHit(zone);
      if (spear.owner === 'p1') {
        this.hitmarkerTimer = zone === 'head' ? 0.2 : 0.14;
        this.hitmarkerHeadshot = zone === 'head';
      }
    }
    this.camera.addShake(zone === 'head' ? 12 : 6);
    this.spawnBurst(spear.x, spear.y, spear.z, labelColor, zone === 'head' ? 20 : 12);

    const textZ = target.id === 'p1' ? target.z + 2.5 : target.z;
    if (label) {
      this.spawnFloatingText(target.x, 2.35 * target.scale, textZ, label, `-${dmg} HP`, labelColor, zone === 'head' ? 1.2 : 0.95);
    } else {
      this.spawnFloatingText(target.x, 2.1 * target.scale, textZ, `-${dmg}`, undefined, '#ffffff', 0.92);
    }

    if (this.mode === 'endless' && spear.owner === 'p1') {
      this.score += zone === 'head' ? 60 : 25;
    }

    this.syncHud();
    if (target.hp <= 0 && target.alive) {
      this.handleFighterDefeated(target, zone);
    }
  }

  private handleBarrelExplosion(x: number, y: number, z: number, attacker: FighterId): void {
    this.audio.playHit('barrel');
    this.camera.addShake(16);
    this.hitstopTimer = 0.05;
    this.spawnRing(x, y, z, 3.8, '#ff415a', 4.5);
    this.spawnBurst(x, y, z, '#ffd166', 24);
    this.spawnFloatingText(x, y + 1.4, z, 'BOOM!', undefined, '#ffd166', 1.25);

    for (const f of [this.p1, ...this.enemies]) {
      if (!f.alive) continue;
      const dist = Math.hypot(f.x - x, f.z - z);
      if (dist < 4.5) {
        const dmg = Math.round(58 * (1 - dist / 6));
        f.hp = Math.max(0, f.hp - dmg);
        f.hitFlashTimer = 0.2;
        this.spawnFloatingText(f.x, 2.3, f.z, `-${dmg}`, 'BLAST', '#ff415a', 1.0);
        if (this.mode === 'endless' && attacker === 'p1' && f.id === 'p2') this.score += 50;
        if (f.hp <= 0 && f.alive) this.handleFighterDefeated(f, 'torso');
      }
    }
    this.syncHud();
  }

  private handleFighterDefeated(target: FighterState, killZone: HitZone = 'torso'): void {
    target.alive = false;
    target.deathHitZone = killZone;
    target.charging = false;
    target.dodgeInput = false;
    target.crouchInput = false;
    // Zone-specific knockback impulse: Headshot -> high Salto flip, Torso -> fast Belly Launch, Legs -> Leg Sweep!
    target.jumpY = Math.max(target.jumpY, 0.08);
    const launchUp = killZone === 'head' ? 6.1 : killZone === 'legs' ? 4.6 : 4.0;
    const launchBack = killZone === 'torso' ? 8.4 : killZone === 'head' ? 6.5 : 5.8;
    target.jumpVy = target.isBoss ? launchUp * 0.72 : launchUp;
    target.vx = (Math.random() - 0.5) * 2.0;
    target.vz = -target.facingZ * (target.isBoss ? launchBack * 0.75 : launchBack);
    this.spawnBurst(target.x, 1.2, target.z, target.color, 26);
    this.spawnRing(target.x, 1.2, target.z, 2.8, target.color, 3.8);

    if (this.mode === 'local2p') {
      this.audio.playFatalImpact();
      this.camera.addShake(16);
      this.timeScale = 0.24;
      this.pendingDefeated = target;
      this.deathSlowMoTimer = 2.0;
      this.spawnFloatingText(
        target.x,
        2.5,
        target.z,
        target.id === 'p2' ? 'PLAYER 1 WINS!' : 'PLAYER 2 WINS!',
        'K.O.!',
        target.id === 'p2' ? '#00ff9c' : '#ff2e88',
        1.3
      );
      return;
    }

    if (target.id === 'p2') {
      const aliveEnemies = this.enemies.filter((e) => e.alive);
      if (aliveEnemies.length > 0) {
        // Multi-bot wave: bot eliminated, keep fighting remaining squad!
        this.p2 = aliveEnemies.find((e) => e.isBoss) ?? aliveEnemies[0];
        this.score += target.isBoss ? 180 : 55;
        this.addCoins(target.isBoss ? 35 : 15);
        this.p1.hp = Math.min(this.p1.maxHp, this.p1.hp + 15);
        this.audio.playBotKill();
        this.spawnFloatingText(
          target.x,
          2.6 * target.scale,
          target.z,
          target.isBoss ? 'BOSS DOWN!' : 'BOT DOWN!',
          `${aliveEnemies.length} LEFT • +15 HP`,
          '#00ff9c',
          1.15
        );
        this.syncHud();
        return;
      }

      // Entire enemy squad eliminated -> Wave Cleared! Next wave spawns more bots (1v1 -> 1v2 -> 1v3...)!
      this.audio.playWaveClear();
      const waveCoins = target.isBoss ? 75 : 20 + this.wave * 6;
      const waveScore = target.isBoss ? 300 : 100 + this.wave * 25;
      this.score += waveScore;
      this.addCoins(waveCoins);

      if (this.wave + 1 > this.save.bestWave) this.save.bestWave = this.wave + 1;
      if (this.score > this.save.bestScore) this.save.bestScore = this.score;
      void this.persistSave();
      void this.sdk.sendScore(this.score);

      const nextCount = getWaveEnemyCount(this.wave + 1);
      this.spawnFloatingText(
        0,
        2.9,
        Math.min(18, this.arenaDistance * 0.65),
        this.enemies.some((e) => e.isBoss) ? 'BOSS SQUAD CLEARED!' : 'WAVE CLEARED!',
        `NEXT: 1 vs ${nextCount} • +${waveCoins} CR`,
        '#00ff9c',
        1.25
      );
      this.waveClearTimer = 1.65;
    } else {
      // Player fatally hit -> Smooth Shift-like 3rd-person camera pull-out + Zone-Specific Slow-Mo Ragdoll!
      this.audio.playFatalImpact();
      this.camera.addShake(18);
      this.timeScale = 0.24;
      this.hitstopTimer = 0.06;
      this.pendingDefeated = target;
      this.deathSlowMoTimer = 2.4;
      const deathLabel =
        killZone === 'head' ? 'HEADSHOT K.O.!' : killZone === 'legs' ? 'SWEPT OFF FEET!' : 'FATAL IMPACT!';
      this.spawnBurst(target.x, 1.35, target.z, '#ff2e63', 28);
      this.spawnRing(target.x, 1.35, target.z, 3.2, '#ff2e63', 4.5);
      this.spawnFloatingText(target.x, 2.3, target.z + 2.5, deathLabel, 'SIGNAL LOST', '#ff2e63', 1.3);
    }
  }

  private finalizeMatchGameOver(target: FighterState): void {
    this.screen = 'gameover';
    this.canvas.classList.remove('fps-locked');
    this.input.releasePointerLock();
    this.input.resetAll();

    if (this.mode === 'local2p') {
      this.audio.playWaveClear();
      this.hud.showGameOver({
        mode: 'local2p',
        winnerText: target.id === 'p2' ? 'PLAYER 1 WINS!' : 'PLAYER 2 WINS!',
        score: 0,
        wave: 1,
        sessionCoins: 0,
        dodges: this.dodgesCount,
        clashes: this.clashesCount,
        canRevive: false,
        canDoubleCoins: false,
      });
      return;
    }

    if (this.score > this.save.bestScore) this.save.bestScore = this.score;
    void this.persistSave();
    void this.sdk.sendScore(this.score);
    void this.sdk.showInterstitial();

    this.hud.showGameOver({
      mode: 'endless',
      score: this.score,
      wave: this.wave,
      sessionCoins: this.sessionCoins,
      dodges: this.dodgesCount,
      clashes: this.clashesCount,
      canRevive: !this.reviveUsed,
      canDoubleCoins: !this.doubleCoinsUsed,
    });
  }

  private addCoins(amount: number): void {
    this.sessionCoins += amount;
    this.save.coins += amount;
  }

  private updateEffects(dt: number): void {
    for (const p of this.particles) {
      p.life -= dt;
      p.vy -= p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
    }
    this.particles = this.particles.filter((p) => p.life > 0);

    for (const r of this.rings) {
      r.life -= dt;
      const progress = 1 - Math.max(0, r.life / r.maxLife);
      r.radius = 0.25 + (r.maxRadius - 0.25) * progress;
    }
    this.rings = this.rings.filter((r) => r.life > 0);

    for (const ft of this.floatingTexts) {
      ft.life -= dt;
      ft.y += ft.vy * dt;
    }
    this.floatingTexts = this.floatingTexts.filter((ft) => ft.life > 0);
  }

  private spawnBurst(x: number, y: number, z: number, color: string, count: number): void {
    const budget = Math.max(0, MAX_PARTICLES - this.particles.length);
    const n = Math.min(count, budget);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 2.5 + Math.random() * 7.5;
      this.particles.push({
        x,
        y,
        z,
        vx: Math.cos(a) * spd,
        vy: 1.5 + Math.random() * 5.5,
        vz: Math.sin(a) * spd,
        life: 0.25 + Math.random() * 0.28,
        maxLife: 0.53,
        size: 1.8 + Math.random() * 2.2,
        color,
        gravity: 13,
      });
    }
  }

  private spawnRing(x: number, y: number, z: number, maxRadius: number, color: string, lineWidth: number): void {
    if (this.rings.length >= MAX_RINGS) this.rings.shift();
    this.rings.push({ x, y, z, radius: 0.25, maxRadius, life: 0.34, maxLife: 0.34, color, lineWidth });
  }

  private spawnFloatingText(
    x: number,
    y: number,
    z: number,
    text: string,
    subText: string | undefined,
    color: string,
    scale: number
  ): void {
    this.floatingTexts.push({ x, y, z, vy: 1.2, text, subText, color, life: 1.15, maxLife: 1.15, scale });
  }

  private pauseGame(): void {
    if (this.screen !== 'playing') return;
    this.screen = 'paused';
    this.canvas.classList.remove('fps-locked');
    this.input.releasePointerLock();
    this.input.resetAll();
    this.hud.showPaused();
  }

  private resumeGame(): void {
    if (this.screen !== 'paused') return;
    this.screen = 'playing';
    this.hud.hidePaused();
    if (this.mode === 'endless') {
      this.canvas.classList.add('fps-locked');
      this.input.requestPointerLock();
    }
  }

  private returnToMenu(): void {
    this.screen = 'menu';
    this.deathSlowMoTimer = 0;
    this.pendingDefeated = null;
    this.canvas.classList.remove('fps-locked');
    this.input.releasePointerLock();
    this.input.resetAll();
    this.setupDemoScene();
    this.hud.showMenu(this.save);
  }

  private buyWeaponPack(weapon: WeaponType): void {
    const cfg = WEAPONS[weapon];
    if (this.save.coins < cfg.cost) return;
    this.save.coins -= cfg.cost;
    this.save.ammo[weapon] += cfg.packAmount;
    this.audio.playUiClick();
    void this.persistSave();
    this.hud.syncMenuStats(this.save);
  }

  private buyOrEquipSkin(skinId: string): void {
    const skin = SKINS.find((s) => s.id === skinId);
    if (!skin) return;
    if (!this.save.unlockedSkins.includes(skinId)) {
      if (this.save.coins < skin.cost) return;
      this.save.coins -= skin.cost;
      this.save.unlockedSkins.push(skinId);
    }
    this.save.equippedSkin = skinId;
    this.applyPlayerSkin();
    this.audio.playUiClick();
    void this.persistSave();
    this.hud.syncMenuStats(this.save);
  }

  private async handleLaserAd(): Promise<void> {
    if (this.laserShotsLeft > 0 || this.screen !== 'playing') return;
    const prevScreen = this.screen;
    this.screen = 'paused';
    const granted = await this.sdk.showRewarded('laser_aim_3_shots');
    this.screen = prevScreen;
    if (granted) {
      this.laserShotsLeft = 3;
      this.spawnFloatingText(0, 2.5, 4, 'LASER AIM ACTIVE!', '3 SHOTS', '#00e5ff', 1.1);
      this.syncHud();
    }
  }

  private async handleReviveAd(): Promise<void> {
    if (this.reviveUsed || this.mode !== 'endless') return;
    const granted = await this.sdk.showRewarded('revive_with_shield');
    if (granted) {
      this.reviveUsed = true;
      this.deathSlowMoTimer = 0;
      this.pendingDefeated = null;
      this.p1.alive = true;
      this.p1.deathTimer = 0;
      this.p1.deathHitZone = null;
      this.p1.vx = 0;
      this.p1.vz = 0;
      this.p1.jumpY = 0;
      this.p1.jumpVy = 0;
      this.p1.z = Math.max(-1.5, Math.min(4, this.p1.z));
      this.p1.hp = Math.round(this.p1.maxHp * 0.7);
      this.p1.shieldHp = 2;
      this.p1.stamina = 1;
      this.p1.leanProgress = 0;
      this.p1.overcharged = true;
      this.spears = [];
      this.screen = 'playing';
      this.hud.showPlaying('endless');
      this.canvas.classList.add('fps-locked');
      this.input.requestPointerLock();
      this.spawnFloatingText(0, 2.5, 4, 'SYSTEM REBOOTED!', '+SHIELD & OVERCHARGE', '#00ff9c', 1.2);
      this.syncHud();
    }
  }

  private async handleDoubleCoinsAd(): Promise<void> {
    if (this.doubleCoinsUsed || this.sessionCoins <= 0) return;
    const granted = await this.sdk.showRewarded('double_session_credits');
    if (granted) {
      this.doubleCoinsUsed = true;
      const bonus = this.sessionCoins;
      this.save.coins += bonus;
      this.sessionCoins += bonus;
      void this.persistSave();
      this.hud.showGameOver({
        mode: 'endless',
        score: this.score,
        wave: this.wave,
        sessionCoins: this.sessionCoins,
        dodges: this.dodgesCount,
        clashes: this.clashesCount,
        canRevive: !this.reviveUsed,
        canDoubleCoins: false,
      });
    }
  }

  private async persistSave(): Promise<void> {
    await this.sdk.saveData(serializeSave(this.save));
  }

  private syncHud(): void {
    this.hud.updateHud({
      mode: this.mode,
      p1: this.p1,
      p2: this.p2,
      enemies: this.enemies,
      wave: this.wave,
      // Pass Dodge/Clash streak into the center telemetry meter!
      windAccel: this.dodgeStreak,
      score: this.score,
      coins: this.save.coins,
      ammo: this.save.ammo,
      laserShotsLeft: this.laserShotsLeft,
      audioEnabled: this.audio.isAudible,
    });
  }

  destroy(): void {
    cancelAnimationFrame(this.rafId);
  }
}
