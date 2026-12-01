import type { IPlatformSDK } from '../sdk/types';
import { HudController } from '../ui/hud';
import { AdManager } from './ads';
import {
  createDuelOpponent,
  createEnemiesForWave,
  DIFFICULTY_CONFIG,
  getDuelDistance,
  getWaveDistance,
  getWaveEnemyCount,
  updateEnemyAI3D,
} from './ai';
import { SoundEngine } from './audio';
import { Camera } from './camera';
import {
  applyFireCooldowns,
  canFighterFire,
  computeHitDamage,
  performKnifeSlash,
  stepCombatPhysics,
} from './combat';
import {
  clampFighterPosition,
  createFighter,
  getPlayerEyeSpawnPoint3D,
  getSpearSpawnPoint3D,
  grantGrenades,
  grantRifleAmmo,
  KNIFE_SLASH_DURATION,
  KNIFE_STAB_DURATION,
  startWeaponReload,
  triggerFighterJump,
  updateFighter,
  WEAPON_EQUIP_TIME,
} from './fighter';
import { InputController } from './input';
import {
  ARENA_WALK_HALF_D,
  ARENA_WALK_HALF_W,
  createArenaMap,
  pickDistributedBotSpawns,
  pickPlayerSpawn,
  pickPowerupSpawn,
} from './maps';
import {
  createGrenade3D,
  createSpear3D,
  GRENADE_BLAST_RADIUS,
  hasLineOfSight3D,
  raycastCrosshairTarget3D,
  resolveSpearClash3D,
  stepGrenade3D,
  stepSpear3D,
  type WorldRaycastResult,
} from './physics';
import { computeCS2ShotRecoil, decayFighterRecoil } from './recoil';
import { NeonRenderer } from './renderer';
import type {
  Difficulty,
  FighterId,
  FighterState,
  GameMode,
  GameScreen,
  GrenadeEntity,
  GrenadeThrowMode,
  HitZone,
  ObstacleEntity,
  PowerupEntity,
  PowerupKind,
  SaveData,
  SpearEntity,
  WeaponType,
} from './types';
import { VfxManager } from './vfx';
import {
  createDefaultSave,
  deserializeSave,
  MAX_MOUSE_SENSITIVITY,
  MIN_MOUSE_SENSITIVITY,
  serializeSave,
  SKINS,
  WEAPON_ORDER,
} from './weapons';

const FIXED_DT = 1 / 100;
const MAX_SUBSTEPS = 4;

export class MatrixDuelEngine {
  private ctx: CanvasRenderingContext2D;
  private camera = new Camera();
  private renderer = new NeonRenderer();
  private audio = new SoundEngine();
  private vfx = new VfxManager();
  private ads: AdManager;
  private input: InputController;
  private hud: HudController;

  private save: SaveData = createDefaultSave();
  private mode: GameMode = 'endless';
  private screen: GameScreen = 'menu';

  private p1!: FighterState;
  private p2!: FighterState;
  private enemies: FighterState[] = [];
  private spears: SpearEntity[] = [];
  private grenades: GrenadeEntity[] = [];
  private obstacles: ObstacleEntity[] = [];
  private powerups: PowerupEntity[] = [];

  private wave = 1;
  private duelRound = 1;
  private duelP1Wins = 0;
  private duelP2Wins = 0;
  private duelRoundTimer = 0;
  private powerupSpawnTimer = 6.5;
  private enemyFreezeTimer = 0;
  private nextPowerupId = 1;

  private arenaDistance = 24;
  private dodgeStreak = 0;
  private score = 0;
  private sessionCoins = 0;
  private dodgesCount = 0;
  private clashesCount = 0;
  private laserShotsLeft = 0;
  private lastWeapon: WeaponType = 'knife';
  private primaryAttackHeld = false;
  private secondaryAttackHeld = false;
  private requireFreshTrigger = false;
  private grenadeAutoSwitchTimer = 0;
  private reviveUsed = false;

  private timeScale = 1;
  private wasBulletTime = false;
  private hitstopTimer = 0;
  private waveClearTimer = 0;
  private deathSlowMoTimer = 0;
  private freezeTimeTimer = 0;
  private roundLiveFlashTimer = 0;
  private currentMapName = 'MIRAGE CYBER';
  private currentRoundTitle = 'WAVE 1';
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
  private reducedMotion = false;
  private lastLaserTarget: WorldRaycastResult | null = null;
  private onResizeBound: () => void;

  constructor(private canvas: HTMLCanvasElement, private sdk: IPlatformSDK) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D Canvas context unavailable');
    this.ctx = ctx;
    this.ads = new AdManager(sdk);

    if (typeof window !== 'undefined' && window.matchMedia) {
      this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      this.camera.reducedMotion = this.reducedMotion;
    }

    this.hud = new HudController({
      onStartEndless: () => {
        this.audio.unlock();
        this.audio.playUiClick();
        this.startMatch('endless');
      },
      onStartDuel: () => {
        this.audio.unlock();
        this.audio.playUiClick();
        this.startMatch('duel');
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
      onToggleFullscreen: () => {
        this.audio.playUiClick();
        this.input.toggleFullscreen();
      },
      onSelectWeapon: (weapon) => {
        if ((weapon === 'neon' || weapon === 'rifle') && this.p1.selectedWeapon === weapon) {
          this.triggerManualReload();
          return;
        }
        this.equipPlayerWeapon(weapon);
      },
      onEquipSkin: (skinId) => this.equipSkin(skinId),
      onChangeDifficulty: (difficulty: Difficulty) => {
        this.save.difficulty = difficulty;
        this.hud.syncDifficulty(difficulty);
        this.audio.playUiClick();
        void this.persistSave();
      },
      onChangeSensitivity: (sensitivity: number) => {
        const clamped = Math.round(Math.max(MIN_MOUSE_SENSITIVITY, Math.min(MAX_MOUSE_SENSITIVITY, sensitivity)) * 100) / 100;
        this.save.mouseSensitivity = clamped;
        this.input.setSensitivity(clamped);
        this.hud.syncSettings(this.save);
        void this.persistSave();
      },
      onChangeVolume: (volume: number) => {
        this.save.masterVolume = Math.max(0, Math.min(1, volume));
        this.audio.setMasterVolume(this.save.masterVolume);
        this.hud.syncSettings(this.save);
        this.syncHud();
        void this.persistSave();
      },
      onRequestLaserAd: () => void this.handleLaserAd(),
      onRequestReviveAd: () => void this.handleReviveAd(),
    });

    this.input = new InputController(canvas, {
      isPlaying: () => this.screen === 'playing',
      isPaused: () => this.screen === 'paused',
      onUnlockAudio: () => this.audio.unlock(),
      onLookUpdate: (lookYaw, lookPitch) => {
        this.p1.lookYaw = lookYaw;
        this.p1.lookPitch = lookPitch;
        this.syncFighterAimFromCrosshair();
      },
      onMoveInput: (forward, right) => {
        if (this.freezeTimeTimer > 0) {
          this.p1.moveForward = 0;
          this.p1.moveRight = 0;
          return;
        }
        this.p1.moveForward = forward;
        this.p1.moveRight = right;
      },
      onThrow: (power, isHoldRepeat = false) => {
        if (this.freezeTimeTimer > 0) return;
        if (!isHoldRepeat) {
          this.requireFreshTrigger = false;
        } else if (this.requireFreshTrigger) {
          // Never carry over a held trigger (e.g. Knife LMB -> switch Q/2 to Pistol) into an accidental shot!
          return;
        }
        if (!canFighterFire(this.p1)) {
          if (this.p1.alive && this.p1.minigunTimer <= 0 && this.p1.reloadTimer <= 0) {
            if (this.p1.selectedWeapon === 'neon' && this.p1.magAmmo <= 0) {
              this.triggerManualReload();
            } else if (this.p1.selectedWeapon === 'rifle' && this.p1.rifleMag <= 0) {
              if (this.p1.rifleReserve > 0) {
                this.triggerManualReload();
              } else if (this.p1.throwCooldown <= 0 && this.p1.realFireCooldown <= 0) {
                // Empty AK-47 dry-click feedback (user must shoot Supply Drop with Pistol to earn AK-47 ammo!)
                this.p1.realFireCooldown = 0.28;
                this.audio.playUiError();
              }
            } else if (
              this.p1.selectedWeapon === 'grenade' &&
              this.p1.grenadeCount <= 0 &&
              this.p1.throwCooldown <= 0 &&
              this.p1.realFireCooldown <= 0
            ) {
              // Empty HE Grenade slot dry-click feedback (shoot HE GRENADE +2 drop!)
              this.p1.realFireCooldown = 0.28;
              this.audio.playUiError();
            }
          }
          return;
        }
        this.hasPlayerThrown = true;
        if (this.p1.minigunTimer <= 0 && this.p1.selectedWeapon === 'knife') {
          this.handlePlayerKnifeAttack('slash');
          return;
        }
        if (this.p1.minigunTimer <= 0 && this.p1.selectedWeapon === 'grenade') {
          if (this.p1.grenadePinPulled) {
            if (this.primaryAttackHeld && this.secondaryAttackHeld) {
              this.p1.grenadeHoldMode = 'medium';
            }
            return;
          }
          if (this.primaryAttackHeld || this.secondaryAttackHeld) {
            this.primePlayerGrenade(this.secondaryAttackHeld ? 'medium' : 'long');
          } else {
            // Instant stationary touch-tap convenience on mobile canvas
            this.launchPlayerGrenade('long');
          }
          return;
        }
        this.syncFighterAimFromCrosshair();
        this.p1.aimPower = power;
        this.fireFighterSpear(this.p1);
      },
      onSecondaryAttack: (isHoldRepeat = false) => {
        if (this.freezeTimeTimer > 0) return;
        if (!isHoldRepeat) {
          this.requireFreshTrigger = false;
        } else if (this.requireFreshTrigger) {
          return;
        }
        if (!canFighterFire(this.p1)) {
          if (
            this.p1.alive &&
            this.p1.minigunTimer <= 0 &&
            this.p1.selectedWeapon === 'grenade' &&
            this.p1.grenadeCount <= 0 &&
            this.p1.throwCooldown <= 0 &&
            this.p1.realFireCooldown <= 0
          ) {
            this.p1.realFireCooldown = 0.28;
            this.audio.playUiError();
          }
          return;
        }
        if (this.p1.minigunTimer <= 0 && this.p1.selectedWeapon === 'knife') {
          this.hasPlayerThrown = true;
          this.handlePlayerKnifeAttack('stab');
        } else if (this.p1.minigunTimer <= 0 && this.p1.selectedWeapon === 'grenade') {
          this.hasPlayerThrown = true;
          if (this.p1.grenadePinPulled) {
            if (this.primaryAttackHeld && this.secondaryAttackHeld) {
              this.p1.grenadeHoldMode = 'medium';
            }
            return;
          }
          this.primePlayerGrenade(this.primaryAttackHeld ? 'medium' : 'short');
        }
      },
      onAttackHoldChange: (primaryHeld, secondaryHeld) => {
        this.primaryAttackHeld = primaryHeld;
        this.secondaryAttackHeld = secondaryHeld;
        if (!primaryHeld && !secondaryHeld) {
          this.requireFreshTrigger = false;
        }
        if (!this.p1) return;
        if (this.screen !== 'playing' || !this.p1.alive || this.freezeTimeTimer > 0) {
          if (!primaryHeld && !secondaryHeld && this.p1.grenadePinPulled) {
            this.p1.grenadePinPulled = false;
            this.p1.grenadeHoldTime = 0;
          }
          return;
        }
        if (this.p1.minigunTimer <= 0 && this.p1.selectedWeapon === 'grenade' && this.p1.grenadePinPulled) {
          if (primaryHeld && secondaryHeld) {
            this.p1.grenadeHoldMode = 'medium';
          } else if (!primaryHeld && !secondaryHeld) {
            this.releasePrimedGrenade();
          }
        }
      },
      onDodgeChange: (active) => {
        if (this.freezeTimeTimer > 0) {
          this.p1.dodgeInput = false;
          return;
        }
        if (active) this.hasPlayerDodged = true;
        this.p1.dodgeInput = active;
      },
      onJump: () => {
        if (this.freezeTimeTimer > 0) return;
        if (triggerFighterJump(this.p1)) {
          this.onFighterJumpVfx(this.p1);
        }
      },
      onCrouchChange: (active) => {
        this.p1.crouchInput = active;
      },
      onSelectWeaponIndex: (idx) => {
        const w = WEAPON_ORDER[idx];
        if (!w) return;
        this.equipPlayerWeapon(w);
      },
      onCycleWeapon: (delta) => {
        const curIdx = WEAPON_ORDER.indexOf(this.p1.selectedWeapon);
        const safeIdx = curIdx >= 0 ? curIdx : 1;
        const nextIdx = (safeIdx + delta + WEAPON_ORDER.length) % WEAPON_ORDER.length;
        this.equipPlayerWeapon(WEAPON_ORDER[nextIdx]);
      },
      onQuickSwitch: () => {
        // Authentic CS2 'Q' Last-Weapon Quick-Switch (toggles current <-> previous weapon!)
        const target =
          this.lastWeapon && this.lastWeapon !== this.p1.selectedWeapon
            ? this.lastWeapon
            : this.p1.selectedWeapon === 'knife'
              ? 'neon'
              : 'knife';
        this.equipPlayerWeapon(target);
      },
      onReload: () => this.triggerManualReload(),
      onAdjustSensitivity: (delta: number) => {
        const next =
          Math.round(
            Math.max(MIN_MOUSE_SENSITIVITY, Math.min(MAX_MOUSE_SENSITIVITY, this.save.mouseSensitivity + delta)) * 100
          ) / 100;
        if (next === this.save.mouseSensitivity) return;
        this.save.mouseSensitivity = next;
        this.input.setSensitivity(next);
        this.hud.syncSettings(this.save);
        this.audio.playUiClick();
        const fwdX = Math.sin(this.p1.lookYaw);
        const fwdZ = Math.cos(this.p1.lookYaw);
        this.vfx.spawnFloatingText(
          this.p1.x + fwdX * 4,
          this.p1.groundY + 1.8,
          this.p1.z + fwdZ * 4,
          `SENS ${next.toFixed(2)}`,
          '[ / ] ADJUST',
          '#00e5ff',
          0.95
        );
        void this.persistSave();
      },
      onRequestLaserAd: () => {
        if (this.ads.supportsRewarded && this.laserShotsLeft <= 0) {
          void this.handleLaserAd();
        }
      },
      onTogglePause: () => {
        if (this.ads.isInFlight) return;
        if (this.screen === 'playing') this.pauseGame();
        else if (this.screen === 'paused') this.resumeGame();
      },
      onPointerLockLost: () => {
        if (this.screen === 'playing' && !this.ads.isInFlight) {
          this.pauseGame();
        }
      },
    });

    this.onResizeBound = () => this.handleResize();
    this.setupDemoScene();
    this.bindLifecycle();
  }

  async boot(): Promise<void> {
    await this.sdk.init();
    this.audio.setPlatformEnabled(this.sdk.isAudioEnabled());

    // Start rendering IMMEDIATELY so YouTube Playables firstFrameReady() is never delayed by cloud I/O!
    this.handleResize();
    window.addEventListener('resize', this.onResizeBound);
    this.hud.syncDifficulty(this.save.difficulty);
    this.hud.syncSettings(this.save);
    this.hud.showMenu(this.save);
    this.lastFrameTime = performance.now();
    this.rafId = requestAnimationFrame((t) => this.loop(t));

    // Load saved progress with a 2.5s timeout safeguard so a stalled storage call never blocks gameReady()
    const rawSave = await Promise.race<string | null>([
      this.sdk.loadData().catch(() => null),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500)),
    ]);

    this.save = deserializeSave(rawSave);
    this.applyPlayerSkin();
    this.input.setSensitivity(this.save.mouseSensitivity);
    this.audio.setMasterVolume(this.save.masterVolume);
    this.hud.syncDifficulty(this.save.difficulty);
    this.hud.syncSettings(this.save);
    if (this.screen === 'menu') {
      this.hud.showMenu(this.save);
    }
    this.sdk.gameReady();
  }

  private bindLifecycle(): void {
    this.sdk.onAudioChange((enabled) => {
      this.audio.setPlatformEnabled(enabled);
      this.syncHud();
    });
    this.sdk.onPause(() => {
      this.audio.setPaused(true);
      if (this.screen === 'playing') this.pauseGame();
      this.syncHud();
    });
    this.sdk.onResume(() => {
      if (!this.ads.isInFlight) {
        this.audio.setPaused(false);
      }
      this.syncHud();
    });
  }

  private handleResize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.floor(w * dpr);
    this.canvas.height = Math.floor(h * dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.camera.resize(w, h, dpr);
  }

  private getCurrentBulletTimeIntensity(): number {
    if (this.deathSlowMoTimer > 0) return 0;
    return Math.max(0, Math.min(1, (1 - this.timeScale) / 0.82));
  }

  /**
   * Computes exact parallax-free 3D aim angles using the EXACT same FOV/bulletTime camera
   * as the renderer and raycasting against incoming bullets, obstacles, and enemies.
   */
  private syncFighterAimFromCrosshair(): void {
    const vp = { x: 0, y: 0, w: this.camera.width, h: this.camera.height };
    // Base aim camera excludes visual viewpunch so AK-47 spray offset is applied cleanly once (no feedback loop!)
    const cam = this.camera.buildOverShoulder(
      this.p1,
      vp,
      this.getCurrentBulletTimeIntensity(),
      false,
      false,
      this.obstacles
    );
    const ray = this.camera.getCrosshairRay(0, 0, cam, vp);

    const hit = raycastCrosshairTarget3D({
      origin: ray.origin,
      dir: ray.dir,
      maxDist: 132,
      enemies: this.enemies,
      obstacles: this.obstacles,
      spears: this.spears,
      powerups: this.powerups,
      defaultZ: this.p2?.z ?? 24,
    });
    this.lastLaserTarget = hit;

    const spawn =
      this.camera.matrixAngleBlend < 0.45 ? getPlayerEyeSpawnPoint3D(this.p1) : getSpearSpawnPoint3D(this.p1);
    const { yaw, pitch } = this.camera.aimAnglesFromSpawnToTarget(spawn, hit.point, this.p1.facingZ);
    this.p1.aimYaw = yaw;
    this.p1.aimPitch = pitch;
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
    this.arenaDistance = 36;
    this.p1 = createFighter({
      id: 'p1',
      name: 'NEO',
      x: 0,
      z: -18,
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
      z: 18,
      facingZ: -1,
      color: '#ff2e88',
      glow: 'rgba(255, 46, 136, 0.55)',
      maxHp: 180,
      helmetHp: 1,
    });
    this.enemies = [this.p2];
    this.spears = [];
    this.grenades = [];
    // Show flanking CS2 walls in menu demo while keeping center lane open for demo bullet clashes
    this.obstacles = createArenaMap(0, 1, false).obstacles.filter((o) => Math.abs(o.x) > 3.5);
    this.powerups = [];
    this.vfx.clear();
  }

  private startMatch(mode: GameMode): void {
    this.ads.invalidateSession();
    this.audio.setPaused(false);
    this.mode = mode;
    this.screen = 'playing';
    this.wave = 1;
    this.duelRound = 1;
    this.duelP1Wins = 0;
    this.duelP2Wins = 0;
    this.duelRoundTimer = 0;
    this.grenades = [];
    this.powerups = [];
    this.powerupSpawnTimer = 4.5;
    this.enemyFreezeTimer = 0;
    this.dodgeStreak = 0;
    this.score = 0;
    this.sessionCoins = 0;
    this.dodgesCount = 0;
    this.clashesCount = 0;
    this.laserShotsLeft = 0;
    this.lastWeapon = 'knife';
    this.requireFreshTrigger = false;
    this.grenadeAutoSwitchTimer = 0;
    this.reviveUsed = false;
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
    this.accumulator = 0;
    this.input.resetAll();
    this.input.resetLook();

    if (mode === 'duel') {
      this.setupDuelRound(1);
    } else {
      this.setupEndlessWave(1, true);
    }

    this.hud.showPlaying(this.ads.supportsRewarded);
    this.canvas.classList.add('fps-locked');
    this.input.requestPointerLock();
    this.syncHud();
  }

  private setupDuelRound(roundNum: number): void {
    this.duelRound = roundNum;
    this.arenaDistance = getDuelDistance(roundNum);
    this.spears = [];
    this.grenades = [];
    this.powerups = [];
    this.powerupSpawnTimer = 4.5;
    this.enemyFreezeTimer = 0;
    this.vfx.clear();

    const map = createArenaMap(roundNum - 1, this.nextObstacleId, roundNum >= 2);
    this.obstacles = map.obstacles;
    this.nextObstacleId += this.obstacles.length + 2;

    const p1Spawn = pickPlayerSpawn(this.obstacles);
    const botSpawns = pickDistributedBotSpawns(1, p1Spawn, this.obstacles);
    const rivalSpawn = botSpawns[0] ?? { x: -p1Spawn.x, z: -p1Spawn.z };
    const startYaw = Math.atan2(rivalSpawn.x - p1Spawn.x, rivalSpawn.z - p1Spawn.z);

    const skin = this.getPlayerSkin();
    this.p1 = createFighter({
      id: 'p1',
      name: 'NEO',
      x: p1Spawn.x,
      z: p1Spawn.z,
      facingZ: 1,
      color: skin.color,
      glow: skin.glow,
      maxHp: 220,
      helmetHp: 1,
      shieldHp: 1,
    });
    this.input.setLook(startYaw, -0.02);
    this.p1.bodyYaw = startYaw;

    const rival = createDuelOpponent(roundNum, this.arenaDistance, this.save.difficulty, rivalSpawn, p1Spawn);
    this.enemies = [rival];
    this.p2 = rival;

    this.currentMapName = map.name;
    this.currentRoundTitle = `DUEL R${roundNum} (${this.duelP1Wins}-${this.duelP2Wins})`;
    this.startRoundFreezeTime();
  }

  private startRoundFreezeTime(): void {
    this.freezeTimeTimer = 3.0;
    this.roundLiveFlashTimer = 0;
    this.timeScale = 1.0;
    if (this.p1) {
      this.p1.vx = 0;
      this.p1.vz = 0;
      this.p1.moveForward = 0;
      this.p1.moveRight = 0;
      this.p1.dodgeInput = false;
      this.p1.equipDuration = WEAPON_EQUIP_TIME[this.p1.selectedWeapon] ?? 0.34;
      this.p1.equipTimer = this.p1.equipDuration;
    }
    this.audio.playFreezeTick(3);
  }

  private setupEndlessWave(waveNum: number, resetPlayer: boolean): void {
    this.wave = waveNum;
    this.arenaDistance = getWaveDistance(waveNum);

    const map = createArenaMap(waveNum - 1, this.nextObstacleId, waveNum >= 2);
    this.obstacles = map.obstacles;
    this.nextObstacleId += this.obstacles.length + 2;
    this.spears = [];
    this.grenades = [];
    this.powerups = [];
    this.powerupSpawnTimer = waveNum === 1 ? 4.5 : 5.5;
    this.enemyFreezeTimer = 0;

    const skin = this.getPlayerSkin();
    // CS2 Round Reset: player ALWAYS spawns cleanly inside the South Player Spawn Zone!
    const p1Pos = pickPlayerSpawn(this.obstacles);
    if (resetPlayer || !this.p1) {
      this.p1 = createFighter({
        id: 'p1',
        name: 'NEO',
        x: p1Pos.x,
        z: p1Pos.z,
        facingZ: 1,
        color: skin.color,
        glow: skin.glow,
        maxHp: 240,
        helmetHp: 1,
        shieldHp: 1,
      });
    } else {
      this.p1.x = p1Pos.x;
      this.p1.z = p1Pos.z;
      this.p1.vx = 0;
      this.p1.vz = 0;
      this.p1.jumpY = 0;
      this.p1.jumpVy = 0;
      this.p1.hp = Math.min(this.p1.maxHp, this.p1.hp + 65);
      this.p1.stamina = 1;
      this.p1.dodgeDisabledTimer = 0;
      this.p1.throwCooldown = 0;
      this.p1.realFireCooldown = 0;
      this.p1.magAmmo = this.p1.magCapacity;
      this.p1.reloadTimer = 0;
      this.p1.sprayIndex = 0;
      if (this.p1.helmetHp <= 0 && waveNum % 2 === 0) this.p1.helmetHp = 1;
      if (this.p1.shieldHp <= 0 && waveNum % 3 === 0) this.p1.shieldHp = 1;
    }

    const botCount = getWaveEnemyCount(waveNum);
    const botSpawns = pickDistributedBotSpawns(botCount, p1Pos, this.obstacles);
    this.enemies = createEnemiesForWave(waveNum, this.arenaDistance, this.save.difficulty, botSpawns, p1Pos);
    this.p2 = this.enemies[0];
    const isBossWave = this.enemies.some((e) => e.isBoss);

    // Every new wave/round faces downrange toward the North Enemy Spawn Zone (classic CS2 round start!)
    let nearest = this.p2;
    let bestD = Infinity;
    for (const e of this.enemies) {
      const d = Math.hypot(e.x - p1Pos.x, e.z - p1Pos.z);
      if (d < bestD) {
        bestD = d;
        nearest = e;
      }
    }
    const lookYaw = Math.atan2(nearest.x - p1Pos.x, nearest.z - p1Pos.z);
    this.input.setLook(lookYaw, -0.02);
    this.p1.bodyYaw = lookYaw;

    this.currentMapName = map.name;
    this.currentRoundTitle = isBossWave ? `BOSS WAVE ${waveNum} • 1v${botCount}` : `WAVE ${waveNum} • 1v${botCount}`;
    this.startRoundFreezeTime();
  }

  private equipPlayerWeapon(weapon: WeaponType): void {
    if (!this.p1 || !this.p1.alive || this.p1.selectedWeapon === weapon) return;
    this.lastWeapon = this.p1.selectedWeapon;
    this.p1.selectedWeapon = weapon;
    this.p1.reloadTimer = 0;
    this.p1.sprayIndex = 0;
    this.p1.sprayDecayTimer = 0;
    this.p1.knifeSlashTimer = 0;
    this.p1.grenadePinPulled = false;
    this.p1.grenadeHoldTime = 0;
    this.p1.grenadeThrowAnim = 0;
    this.grenadeAutoSwitchTimer = 0;
    // Switching weapons (e.g. Knife while holding LMB -> Q or 2 Pistol) requires a fresh click to fire!
    if (this.primaryAttackHeld || this.secondaryAttackHeld) {
      this.requireFreshTrigger = true;
    }
    const dur = WEAPON_EQUIP_TIME[weapon] ?? 0.34;
    this.p1.equipDuration = dur;
    this.p1.equipTimer = dur;
    this.audio.playWeaponEquip(weapon);
    this.syncHud();
  }

  private triggerManualReload(): void {
    if (this.screen !== 'playing' || !this.p1.alive) return;
    if (this.p1.minigunTimer > 0) return;
    if (this.p1.selectedWeapon !== 'neon' && this.p1.selectedWeapon !== 'rifle') return;
    if (startWeaponReload(this.p1)) {
      this.audio.playReloadStart();
      this.syncHud();
    }
  }

  private handlePlayerKnifeAttack(mode: 'slash' | 'stab'): void {
    const isStab = mode === 'stab';
    const dur = isStab ? KNIFE_STAB_DURATION : KNIFE_SLASH_DURATION;
    this.p1.knifeAttackMode = mode;
    this.p1.knifeSlashDuration = dur;
    this.p1.knifeSlashTimer = dur;
    this.p1.recoilKick = isStab ? 0.55 : 0.35;
    applyFireCooldowns(this.p1, 'knife', false, 0.42);
    this.audio.playKnifeSwing(isStab);

    const slash = performKnifeSlash({
      attacker: this.p1,
      enemies: this.enemies,
      obstacles: this.obstacles,
      powerups: this.powerups,
      mode,
    });

    if (slash.hitEnemy) {
      const target = slash.hitEnemy;
      target.hp = Math.max(0, target.hp - slash.damage);
      target.hitFlashTimer = 0.2;
      this.hitmarkerTimer = isStab ? 0.22 : 0.16;
      this.hitmarkerHeadshot = slash.backstab || isStab;
      this.hitstopTimer = slash.backstab ? 0.068 : isStab ? 0.05 : 0.035;
      this.camera.addShake(slash.backstab ? 15 : isStab ? 11 : 7);
      this.audio.playKnifeHit(slash.backstab || isStab);
      const col = slash.backstab ? '#ffd166' : isStab ? '#ff9f1c' : '#00e5ff';
      const label = slash.backstab ? 'BACKSTAB!' : isStab ? 'HEAVY STAB!' : 'KNIFE SLASH!';
      this.vfx.spawnBurst(target.x, 1.35 * target.scale, target.z, col, slash.backstab ? 26 : isStab ? 18 : 12);
      this.vfx.spawnFloatingText(
        target.x,
        2.35 * target.scale,
        target.z,
        label,
        `-${slash.damage} HP`,
        col,
        slash.backstab ? 1.3 : isStab ? 1.15 : 1.0
      );
      this.score += slash.backstab ? 130 : isStab ? 65 : 35;
      if (target.hp <= 0 && target.alive) {
        this.addCoins(slash.backstab ? 45 : 25);
        this.handleFighterDefeated(target, slash.backstab ? 'head' : 'torso');
      }
    } else if (slash.hitPowerup) {
      slash.hitPowerup.alive = false;
      this.handlePowerupCollected(slash.hitPowerup);
    } else if (slash.hitBarrel) {
      slash.hitBarrel.alive = false;
      this.handleBarrelExplosion(slash.hitBarrel.x, slash.hitBarrel.y, slash.hitBarrel.z, 'p1');
    }

    this.syncHud();
  }

  private primePlayerGrenade(mode: GrenadeThrowMode): void {
    if (this.p1.grenadeCount <= 0 || this.p1.grenadePinPulled) return;
    this.p1.grenadePinPulled = true;
    this.p1.grenadeHoldMode = mode;
    this.p1.grenadeHoldTime = 0;
    this.grenadeAutoSwitchTimer = 0;
    this.audio.playGrenadePinPull();
  }

  private releasePrimedGrenade(): void {
    if (!this.p1.grenadePinPulled) return;
    const mode = this.p1.grenadeHoldMode;
    this.p1.grenadePinPulled = false;
    this.p1.grenadeHoldTime = 0;
    this.launchPlayerGrenade(mode);
  }

  private launchPlayerGrenade(mode: GrenadeThrowMode): void {
    if (this.p1.grenadeCount <= 0) return;
    this.p1.grenadeCount = Math.max(0, this.p1.grenadeCount - 1);

    const origin = getPlayerEyeSpawnPoint3D(this.p1);
    const fwdX = Math.sin(this.p1.lookYaw);
    const fwdZ = Math.cos(this.p1.lookYaw);
    const grenade = createGrenade3D({
      owner: 'p1',
      pos: { x: origin.x + fwdX * 0.45, y: origin.y - 0.1, z: origin.z + fwdZ * 0.45 },
      facingZ: 1,
      yaw: this.p1.lookYaw,
      pitch: this.p1.lookPitch,
      throwMode: mode,
    });
    this.grenades.push(grenade);

    applyFireCooldowns(this.p1, 'grenade', false, 0.42);
    this.p1.grenadeThrowAnim = 0.24;
    this.p1.recoilKick = mode === 'short' ? 0.28 : 0.52;
    this.audio.playGrenadeThrow();

    // Let the crisp forward throw follow-through finish (0.24s) before drawing next grenade or previous weapon!
    this.grenadeAutoSwitchTimer = 0.24;
    this.syncHud();
  }

  private fireFighterSpear(fighter: FighterState, weaponOverride?: WeaponType): void {
    const isMinigun = fighter.id === 'p1' && fighter.minigunTimer > 0;
    let weapon: WeaponType = isMinigun ? 'neon' : weaponOverride ?? fighter.selectedWeapon;

    // Slot 1 AK-47 Rifle (30-round mag, ammo earned from Supply Drops!)
    if (fighter.id === 'p1' && !isMinigun && weapon === 'rifle') {
      if (fighter.reloadTimer > 0 || fighter.rifleMag <= 0) {
        if (fighter.reloadTimer <= 0 && fighter.rifleReserve > 0 && startWeaponReload(fighter)) {
          this.audio.playReloadStart();
          this.syncHud();
        }
        return;
      }
      fighter.rifleMag = Math.max(0, fighter.rifleMag - 1);
    } else if (fighter.id === 'p1' && !isMinigun && weapon !== 'neon') {
      if (this.save.ammo[weapon] > 0) {
        this.save.ammo[weapon] -= 1;
        if (this.save.ammo[weapon] <= 0) {
          fighter.selectedWeapon = 'neon';
          this.vfx.spawnFloatingText(
            fighter.x + Math.sin(fighter.lookYaw) * 4,
            2.2,
            fighter.z + Math.cos(fighter.lookYaw) * 4,
            'OUT OF AMMO',
            'SWITCHED TO PISTOL',
            '#ffd166',
            0.9
          );
        }
        void this.persistSave();
      } else {
        weapon = 'neon';
        fighter.selectedWeapon = 'neon';
      }
    }

    // Slot 2 Default Pistol uses a 12-round magazine with infinite reserve + auto-reload on empty!
    if (fighter.id === 'p1' && !isMinigun && weapon === 'neon') {
      if (fighter.reloadTimer > 0 || fighter.magAmmo <= 0) {
        if (fighter.reloadTimer <= 0 && startWeaponReload(fighter)) {
          this.audio.playReloadStart();
          this.syncHud();
        }
        return;
      }
      fighter.magAmmo = Math.max(0, fighter.magAmmo - 1);
    }

    const isMatrixShot =
      fighter.id === 'p1' && this.timeScale < 0.5 && (fighter.dodgeInput || fighter.leanProgress > 0.2);
    const hasLaserBoost = fighter.id === 'p1' && this.laserShotsLeft > 0;

    // CS2 First-Person eye-origin ballistics eliminate right-hand corner-peek self-wall hits!
    const spawn =
      fighter.id === 'p1' && this.camera.matrixAngleBlend < 0.45
        ? getPlayerEyeSpawnPoint3D(fighter)
        : getSpearSpawnPoint3D(fighter);
    const yawOffsets = weapon === 'triple' ? [-0.045, 0, 0.045] : [0];
    const shotPower = isMinigun || isMatrixShot || hasLaserBoost ? Math.min(1, fighter.aimPower + 0.1) : fighter.aimPower;

    // CS2 AK-47 continuous spray pattern physics for Player 1!
    let sprayYaw = 0;
    let sprayPitch = 0;
    if (fighter.id === 'p1') {
      const recoil = computeCS2ShotRecoil(fighter, weapon, isMinigun);
      sprayYaw = recoil.bulletYawOffset;
      sprayPitch = recoil.bulletPitchOffset;
      fighter.sprayIndex = recoil.nextSprayIndex;
      fighter.sprayDecayTimer = recoil.sprayResetDelay;
      fighter.recoilYaw = recoil.viewPunchYaw;
      fighter.recoilPitch = recoil.viewPunchPitch;
    }

    for (const dyaw of yawOffsets) {
      const bullet = createSpear3D({
        owner: fighter.id,
        weapon,
        pos: spawn,
        facingZ: fighter.facingZ,
        yaw: fighter.aimYaw + dyaw + sprayYaw,
        pitch: fighter.aimPitch + sprayPitch,
        power: shotPower,
        overcharged: fighter.overcharged || hasLaserBoost,
        colorOverride: isMinigun ? '#ffd166' : weapon === 'neon' ? fighter.color : undefined,
      });
      if (isMinigun) {
        bullet.damage = 14; // Balanced for 13+ rounds/sec rapid-fire melting!
      }
      this.spears.push(bullet);
    }

    fighter.overcharged = false;
    fighter.recoilKick = isMinigun ? 0.36 : weapon === 'heavy' ? 1.0 : 0.72;
    fighter.muzzleFlashTimer = isMinigun ? 0.035 : 0.055;

    const botCd = DIFFICULTY_CONFIG[this.save.difficulty].botCooldown;
    applyFireCooldowns(fighter, weapon, isMatrixShot, botCd);

    if (hasLaserBoost && !isMinigun) {
      this.laserShotsLeft -= 1;
    }

    // Keep FPS shooting visually crisp: no expanding shockwave border in the player's face!
    if (fighter.id === 'p2' || this.camera.matrixAngleBlend > 0.35) {
      this.vfx.spawnBurst(spawn.x, spawn.y, spawn.z, isMinigun || weapon === 'heavy' ? '#ffd166' : fighter.color, 5);
    }
    if (isMinigun) {
      this.audio.playMinigunShot();
    } else if (weapon === 'rifle' && fighter.id === 'p1') {
      this.audio.playRifleShot();
    } else {
      this.audio.playThrow(weapon === 'heavy' || isMatrixShot, fighter.id === 'p2');
    }
    if (fighter.id === 'p1' && !isMinigun) {
      if (weapon === 'neon' && fighter.magAmmo <= 0 && startWeaponReload(fighter)) {
        this.audio.playReloadStart();
      } else if (weapon === 'rifle' && fighter.rifleMag <= 0 && fighter.rifleReserve > 0 && startWeaponReload(fighter)) {
        this.audio.playReloadStart();
      }
    }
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
      this.camera.update(rawDt, false);
    }

    this.renderer.updateAmbient(rawDt * (this.screen === 'playing' ? this.timeScale : 0.65));

    const deathSlowMoIntensity = this.deathSlowMoTimer > 0 ? Math.min(1, this.deathSlowMoTimer / 1.4) : 0;
    const bulletTimeIntensity = this.getCurrentBulletTimeIntensity();
    const showDodgeHint =
      this.screen === 'playing' &&
      this.mode === 'endless' &&
      this.wave === 1 &&
      !this.hasPlayerDodged &&
      this.spears.some(
        (s) =>
          s.active &&
          !s.deflected &&
          s.owner === 'p2' &&
          (this.p1.x - s.x) * s.vx + (this.p1.z - s.z) * s.vz > 0 &&
          Math.hypot(this.p1.x - s.x, this.p1.z - s.z) < 38
      );

    this.renderer.render({
      ctx: this.ctx,
      camera: this.camera,
      p1: this.p1,
      p2: this.p2,
      enemies: this.enemies,
      spears: this.spears,
      grenades: this.grenades,
      obstacles: this.obstacles,
      powerups: this.powerups,
      particles: this.vfx.particles,
      rings: this.vfx.rings,
      texts: this.vfx.floatingTexts,
      arenaDistance: this.arenaDistance,
      bulletTimeIntensity,
      deathSlowMoIntensity,
      hitmarkerAlpha: Math.min(1, this.hitmarkerTimer / 0.14),
      hitmarkerHeadshot: this.hitmarkerHeadshot,
      playerDamageFlash: Math.min(1, this.playerDamageFlashTimer / 0.28),
      laserAimCharges: this.laserShotsLeft,
      laserTarget: this.lastLaserTarget,
      time: this.elapsed,
      isBossWave: this.screen !== 'menu' && (this.mode === 'endless' ? this.wave % 5 === 0 : this.duelRound === 3),
      isMenuDemo: this.screen === 'menu',
      showThrowHint: this.screen === 'playing' && this.wave === 1 && this.duelRound === 1 && !this.hasPlayerThrown,
      showDodgeHint,
      freezeTimeTimer: this.screen === 'playing' ? this.freezeTimeTimer : 0,
      roundLiveFlash: this.screen === 'playing' ? this.roundLiveFlashTimer : 0,
      mapName: this.currentMapName,
      roundTitle: this.currentRoundTitle,
      reducedMotion: this.reducedMotion,
    });

    if (!this.firstFrameDispatched) {
      this.firstFrameDispatched = true;
      this.sdk.firstFrameReady();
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
    this.camera.update(rawDt, this.p1.leanProgress > 0.25);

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
            pitch: 0,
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
            pitch: 0,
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
          this.vfx.spawnBurst(outcome.point.x, outcome.point.y, outcome.point.z, '#00e5ff', 14);
          this.vfx.spawnRing(outcome.point.x, outcome.point.y, outcome.point.z, 1.8, '#00e5ff', 3);
        }
      }
    }

    this.spears = this.spears.filter((s) => s.age < 3.5 && s.z > -10 && s.z < this.arenaDistance + 12);
    this.vfx.update(rawDt);
  }

  private updatePlaying(rawDt: number): void {
    this.bulletTimeSfxCooldown = Math.max(0, this.bulletTimeSfxCooldown - rawDt);
    this.hitmarkerTimer = Math.max(0, this.hitmarkerTimer - rawDt);
    this.playerDamageFlashTimer = Math.max(0, this.playerDamageFlashTimer - rawDt);
    if (this.roundLiveFlashTimer > 0) {
      this.roundLiveFlashTimer = Math.max(0, this.roundLiveFlashTimer - rawDt);
    }

    // Authentic CS2 3-second Round Freezetime: look around 360° & inspect/spin weapons (1/2/3/Q), zero movement or combat!
    if (this.freezeTimeTimer > 0) {
      const prevSec = Math.ceil(this.freezeTimeTimer);
      this.freezeTimeTimer = Math.max(0, this.freezeTimeTimer - rawDt);
      const nextSec = Math.ceil(this.freezeTimeTimer);
      if (nextSec !== prevSec) {
        this.audio.playFreezeTick(nextSec);
        if (nextSec === 0) {
          this.roundLiveFlashTimer = 0.65;
        }
      }

      this.input.update(rawDt);
      this.p1.moveForward = 0;
      this.p1.moveRight = 0;
      this.p1.vx = 0;
      this.p1.vz = 0;
      this.p1.dodgeInput = false;
      this.p1.equipTimer = Math.max(0, this.p1.equipTimer - rawDt);
      this.p1.realFireCooldown = Math.max(0, this.p1.realFireCooldown - rawDt);
      this.timeScale = 1.0;
      this.elapsed += rawDt;
      this.camera.update(rawDt, false);
      this.syncFighterAimFromCrosshair();
      this.vfx.update(rawDt);
      return;
    }

    if (this.hitstopTimer > 0) {
      this.hitstopTimer = Math.max(0, this.hitstopTimer - rawDt);
      this.camera.update(rawDt, this.p1.leanProgress > 0.25 || !this.p1.alive);
      return;
    }

    this.input.update(rawDt);

    const p1Bullet = this.isBulletTimeActive(this.p1);
    if (p1Bullet && !this.wasBulletTime) {
      this.timeScale = Math.min(this.timeScale, 0.22);
      if (this.bulletTimeSfxCooldown <= 0) {
        this.audio.playMatrixDodge();
        this.bulletTimeSfxCooldown = 0.65;
      }
    }
    this.wasBulletTime = p1Bullet;

    const isDeathSlowMo = this.deathSlowMoTimer > 0;
    const targetScale = isDeathSlowMo
      ? 0.22
      : this.waveClearTimer > 0.65 || this.duelRoundTimer > 0.65
        ? 0.36
        : p1Bullet
          ? 0.16
          : 1.0;
    const blendRate = isDeathSlowMo ? 14 : p1Bullet ? 16 : 18;
    this.timeScale += (targetScale - this.timeScale) * Math.min(1, rawDt * blendRate);

    const p1MatrixCam = this.p1.dodgeInput || this.p1.leanProgress > 0.18 || !this.p1.alive;
    this.camera.update(rawDt, p1MatrixCam);

    const scaledDt = rawDt * this.timeScale;
    this.elapsed += scaledDt;
    this.accumulator += scaledDt;

    this.syncFighterAimFromCrosshair();

    // Distribute realDt evenly across substeps so stamina & realFireCooldown stay exact!
    let steps = 0;
    let remainingRealDt = rawDt;
    const plannedSteps = Math.min(MAX_SUBSTEPS, Math.floor(this.accumulator / FIXED_DT));
    const stepRealDt = plannedSteps > 0 ? rawDt / plannedSteps : rawDt;

    while (this.accumulator >= FIXED_DT && steps < MAX_SUBSTEPS) {
      this.fixedStep(FIXED_DT, stepRealDt);
      this.accumulator -= FIXED_DT;
      remainingRealDt -= stepRealDt;
      steps++;
    }
    if (this.accumulator > FIXED_DT * MAX_SUBSTEPS) this.accumulator = 0;
    // If deep slow-mo produced 0 physics steps on this frame, still tick real-time timers smoothly
    if (steps === 0 && remainingRealDt > 0) {
      this.p1.realFireCooldown = Math.max(0, this.p1.realFireCooldown - remainingRealDt);
      this.p1.knifeSlashTimer = Math.max(0, this.p1.knifeSlashTimer - remainingRealDt);
      this.p1.equipTimer = Math.max(0, this.p1.equipTimer - remainingRealDt);
      if (this.p1.grenadePinPulled) {
        this.p1.grenadeHoldTime += remainingRealDt;
      } else {
        this.p1.grenadeHoldTime = 0;
      }
      if (this.p1.grenadeThrowAnim > 0) {
        this.p1.grenadeThrowAnim = Math.max(0, this.p1.grenadeThrowAnim - remainingRealDt);
      }
      if (this.p1.reloadTimer > 0) {
        this.p1.reloadTimer = Math.max(0, this.p1.reloadTimer - remainingRealDt);
        if (this.p1.reloadTimer === 0) {
          if (this.p1.selectedWeapon === 'rifle') {
            const need = Math.max(0, this.p1.rifleMagCapacity - this.p1.rifleMag);
            const take = Math.min(need, this.p1.rifleReserve);
            this.p1.rifleMag += take;
            this.p1.rifleReserve -= take;
          } else {
            this.p1.magAmmo = this.p1.magCapacity;
          }
          this.audio.playReloadComplete();
          this.syncHud();
        }
      }
      this.p1.minigunTimer = Math.max(0, this.p1.minigunTimer - remainingRealDt);
      this.p1.muzzleFlashTimer = Math.max(0, this.p1.muzzleFlashTimer - remainingRealDt);
      this.p1.recoilKick = Math.max(0, this.p1.recoilKick - remainingRealDt * 8.5);
      decayFighterRecoil(this.p1, remainingRealDt);
    }
    if (this.enemyFreezeTimer > 0) {
      this.enemyFreezeTimer = Math.max(0, this.enemyFreezeTimer - rawDt);
    }
    if (this.grenadeAutoSwitchTimer > 0) {
      this.grenadeAutoSwitchTimer = Math.max(0, this.grenadeAutoSwitchTimer - rawDt);
      if (this.grenadeAutoSwitchTimer === 0 && this.p1.alive && this.p1.selectedWeapon === 'grenade') {
        if (this.p1.grenadeCount <= 0) {
          const fallback: WeaponType =
            this.lastWeapon && this.lastWeapon !== 'grenade' ? this.lastWeapon : 'neon';
          this.equipPlayerWeapon(fallback);
        } else if (!this.p1.grenadePinPulled) {
          // Smoothly raise next HE grenade into hand after throw follow-through!
          this.p1.equipDuration = 0.28;
          this.p1.equipTimer = 0.28;
        }
      }
    }

    this.vfx.update(scaledDt);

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
        this.finalizeAfterDeathSlowMo(defeated);
      }
      return;
    }

    if (this.duelRoundTimer > 0) {
      this.duelRoundTimer -= rawDt;
      if (this.duelRoundTimer <= 0 && this.screen === 'playing') {
        this.setupDuelRound(this.duelRound + 1);
        this.syncHud();
      }
      return;
    }

    if (this.waveClearTimer > 0) {
      this.waveClearTimer -= rawDt;
      if (this.waveClearTimer <= 0 && this.screen === 'playing') {
        void this.advanceEndlessWave();
      }
    }
  }

  private async advanceEndlessWave(): Promise<void> {
    const nextWave = this.wave + 1;
    if (nextWave % 3 === 0 && this.ads.supportsInterstitial) {
      const stillValid = await this.ads.runInterstitial(this.makeAdHooks());
      if (!stillValid || this.screen !== 'playing') return;
    }
    this.setupEndlessWave(nextWave, false);
    this.syncHud();
  }

  private isBulletTimeActive(f: FighterState): boolean {
    if (!f.alive) return false;
    return f.dodgeInput && f.jumpY <= 0.04 && f.stamina > 0.02 && f.dodgeDisabledTimer <= 0;
  }

  private fixedStep(dt: number, realDt: number): void {
    // Wide open CS2 arena — ZERO middle dividing lines! Player & bots roam freely across the entire map!
    const arenaBounds = {
      minX: -ARENA_WALK_HALF_W,
      maxX: ARENA_WALK_HALF_W,
      minZ: -ARENA_WALK_HALF_D,
      maxZ: ARENA_WALK_HALF_D,
      obstacles: this.obstacles,
    };

    const p1Res = updateFighter(this.p1, dt, arenaBounds, realDt);
    if (p1Res.jumped) this.onFighterJumpVfx(this.p1);
    if (p1Res.stepped) this.audio.playFootstep(this.p1.crouchProgress > 0.4);
    if (p1Res.reloaded) {
      this.audio.playReloadComplete();
      this.syncHud();
    }

    const enemyStepDt = this.enemyFreezeTimer > 0 ? dt * 0.45 : dt;
    for (const enemy of this.enemies) {
      const res = updateFighter(enemy, enemyStepDt, arenaBounds, enemyStepDt);
      if (res.jumped) this.onFighterJumpVfx(enemy);
    }

    // Soft bot-to-bot separation
    for (let i = 0; i < this.enemies.length; i++) {
      const a = this.enemies[i];
      if (!a.alive) continue;
      for (let j = i + 1; j < this.enemies.length; j++) {
        const b = this.enemies[j];
        if (!b.alive) continue;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const dist = Math.hypot(dx, dz);
        const minSep = 1.65;
        if (dist > 0.001 && dist < minSep) {
          const push = (minSep - dist) * 0.5;
          const nx = dx / dist;
          const nz = dz / dist;
          a.x -= nx * push;
          a.z -= nz * push;
          b.x += nx * push;
          b.z += nz * push;
          clampFighterPosition(a, arenaBounds);
          clampFighterPosition(b, arenaBounds);
        }
      }
    }

    for (const obs of this.obstacles) {
      if (!obs.alive) continue;
      if (obs.moveAmpX > 0) {
        obs.x = obs.baseX + Math.sin(this.elapsed * obs.moveSpeed + obs.phase) * obs.moveAmpX;
      }
      if (obs.flashTimer > 0) obs.flashTimer = Math.max(0, obs.flashTimer - dt);
    }

    if (this.waveClearTimer <= 0 && this.duelRoundTimer <= 0 && this.deathSlowMoTimer <= 0) {
      let aliveCount = 0;
      for (const enemy of this.enemies) {
        if (enemy.alive) aliveCount++;
      }
      const effectiveWave = this.mode === 'duel' ? this.duelRound + 2 : this.wave;
      for (const enemy of this.enemies) {
        if (!enemy.alive) continue;
        const shot = updateEnemyAI3D({
          ai: enemy,
          player: this.p1,
          spears: this.spears,
          obstacles: this.obstacles,
          windAccelX: 0,
          wave: effectiveWave,
          dt: enemyStepDt,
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

      // Spawn & animate floating Cyber-Gift Powerup crates across the wide CS2 arena!
      this.updatePowerups(dt);
    }

    // Step live CS2 HE Frag Grenades (3D gravity, floor/wall ricochets & 1.65s fuse detonation!)
    if (this.grenades.length > 0) {
      let write = 0;
      for (let i = 0; i < this.grenades.length; i++) {
        const g = this.grenades[i];
        if (!g.alive) continue;
        const step = stepGrenade3D(g, dt, this.obstacles);
        if (step.bounced) {
          this.audio.playGrenadeBounce();
          this.vfx.spawnBurst(g.x, g.y, g.z, '#ffd166', 4);
        }
        if (step.exploded) {
          this.handleGrenadeExplosion(g);
          continue;
        }
        if (g.alive) {
          this.grenades[write++] = g;
        }
      }
      this.grenades.length = write;
    }

    stepCombatPhysics({
      dt,
      arenaDistance: this.arenaDistance,
      p1: this.p1,
      enemies: this.enemies,
      spears: this.spears,
      obstacles: this.obstacles,
      powerups: this.powerups,
      cb: {
        onClash: (x, y, z, winner, a, b) => this.handleSpearClash(x, y, z, winner, a, b),
        onObstacleShieldBlock: (s) => {
          this.audio.playHit('shield');
          this.vfx.spawnBurst(s.x, s.y, s.z, '#00e5ff', 12);
        },
        onObstacleShieldBreak: (_s, obs) => {
          this.audio.playClash(true);
          this.camera.addShake(8);
          this.vfx.spawnBurst(obs.x, obs.y, obs.z, '#00e5ff', 22);
          this.vfx.spawnRing(obs.x, obs.y, obs.z, 2.2, '#00e5ff', 3);
          this.vfx.spawnFloatingText(obs.x, obs.y + 1.2, obs.z, 'SHIELD SHATTER!', undefined, '#00e5ff', 1.0);
        },
        onCoverImpact: (hitPoint, exitPoint, _s, obs, wallbang) => {
          this.audio.playCoverHit(wallbang);
          const sparkCol = wallbang ? '#ffd166' : obs.kind === 'cover_half' ? '#ffd166' : '#8ecae6';
          this.vfx.spawnBurst(hitPoint.x, hitPoint.y, hitPoint.z, sparkCol, wallbang ? 10 : 7);
          if (wallbang && exitPoint) {
            this.vfx.spawnBurst(exitPoint.x, exitPoint.y, exitPoint.z, '#ff9f1c', 7);
          }
        },
        onBarrelExplode: (obs, attacker) => this.handleBarrelExplosion(obs.x, obs.y, obs.z, attacker),
        onPowerupHit: (_s, pu) => this.handlePowerupCollected(pu),
        onFighterHit: (s, target, zone) => this.handleFighterHit(s, target, zone),
        onMatrixDodge: (target) => this.handleMatrixDodgeSuccess(target),
        onJumpDodge: (target) => this.handleJumpDodgeSuccess(target),
      },
    });
  }

  private updatePowerups(dt: number): void {
    let write = 0;
    for (let i = 0; i < this.powerups.length; i++) {
      const pu = this.powerups[i];
      if (!pu.alive) continue;
      pu.life -= dt;
      if (pu.life <= 0) {
        pu.alive = false;
        continue;
      }
      pu.x = Math.max(
        -ARENA_WALK_HALF_W + 2,
        Math.min(ARENA_WALK_HALF_W - 2, pu.baseX + Math.sin(this.elapsed * pu.driftSpeed + pu.phase) * pu.driftAmpX)
      );
      pu.y = pu.baseY + Math.sin(this.elapsed * 2.8 + pu.phase) * 0.28;
      this.powerups[write++] = pu;
    }
    this.powerups.length = write;

    if (this.powerups.length > 0 || !this.p1.alive) return;

    this.powerupSpawnTimer -= dt;
    if (this.powerupSpawnTimer <= 0) {
      this.powerupSpawnTimer = 8.5 + Math.random() * 3.5;
      this.spawnArenaPowerup();
    }
  }

  private spawnArenaPowerup(): void {
    const needsRifleAmmo = this.p1.rifleMag + this.p1.rifleReserve === 0;
    const needsGrenade = this.p1.grenadeCount === 0;
    const lowHp = this.p1.hp < this.p1.maxHp * 0.58;
    const roll = Math.random();
    let kind: PowerupKind;
    if (needsRifleAmmo && needsGrenade) {
      if (roll < 0.42) kind = 'rifle_ammo';
      else if (roll < 0.8) kind = 'grenade';
      else if (roll < 0.9) kind = 'medkit';
      else if (roll < 0.96) kind = 'shield';
      else kind = 'freeze';
    } else if (needsRifleAmmo) {
      if (roll < 0.48) kind = 'rifle_ammo';
      else if (roll < 0.7) kind = 'grenade';
      else if (roll < 0.85) kind = 'medkit';
      else if (roll < 0.94) kind = 'shield';
      else kind = 'freeze';
    } else if (needsGrenade) {
      if (roll < 0.46) kind = 'grenade';
      else if (roll < 0.72) kind = 'rifle_ammo';
      else if (roll < 0.86) kind = 'medkit';
      else if (roll < 0.94) kind = 'shield';
      else kind = 'freeze';
    } else if (lowHp) {
      if (roll < 0.34) kind = 'medkit';
      else if (roll < 0.58) kind = 'rifle_ammo';
      else if (roll < 0.8) kind = 'grenade';
      else if (roll < 0.92) kind = 'shield';
      else kind = 'freeze';
    } else {
      if (roll < 0.28) kind = 'rifle_ammo';
      else if (roll < 0.56) kind = 'grenade';
      else if (roll < 0.74) kind = 'medkit';
      else if (roll < 0.88) kind = 'shield';
      else kind = 'freeze';
    }

    const spot = pickPowerupSpawn({ x: this.p1.x, z: this.p1.z }, this.obstacles);
    const baseX = spot.x;
    const zPos = spot.z;
    const baseY = 2.4 + Math.random() * 0.55;

    this.powerups.push({
      id: this.nextPowerupId++,
      kind,
      x: baseX,
      y: baseY,
      z: zPos,
      baseX,
      baseY,
      radius: 0.78,
      driftAmpX: 1.8 + Math.random() * 1.1,
      driftSpeed: 1.05 + Math.random() * 0.45,
      phase: Math.random() * Math.PI * 2,
      life: 14.0,
      maxLife: 14.0,
      alive: true,
    });

    const colorMap: Record<PowerupKind, string> = {
      rifle_ammo: '#ff9f1c',
      grenade: '#ff595e',
      minigun: '#ff9f1c',
      medkit: '#00ff9c',
      shield: '#00e5ff',
      freeze: '#c77dff',
    };
    const labelMap: Record<PowerupKind, string> = {
      rifle_ammo: 'AK-47 AMMO DROP!',
      grenade: 'HE GRENADE DROP!',
      minigun: 'AK-47 AMMO DROP!',
      medkit: 'MEDKIT DROP!',
      shield: 'SHIELD DROP!',
      freeze: 'EMP DROP!',
    };
    this.audio.playPowerupSpawn();
    this.vfx.spawnBurst(baseX, baseY, zPos, colorMap[kind], 10);
    this.vfx.spawnFloatingText(baseX, baseY + 1.1, zPos, labelMap[kind], 'SHOOT TO CLAIM!', colorMap[kind], 1.0);
  }

  private handlePowerupCollected(pu: PowerupEntity): void {
    this.audio.playPowerupCollect(pu.kind);
    this.hitmarkerTimer = 0.2;
    this.hitmarkerHeadshot = true;
    this.camera.addShake(6);
    this.score += 100;
    this.addCoins(12);

    if (pu.kind === 'rifle_ammo' || pu.kind === 'minigun') {
      const { loadedNow } = grantRifleAmmo(this.p1, 30);
      this.vfx.spawnBurst(pu.x, pu.y, pu.z, '#ff9f1c', 22);
      this.vfx.spawnRing(pu.x, pu.y, pu.z, 2.2, '#ff9f1c', 3.2);
      this.vfx.spawnFloatingText(
        pu.x,
        pu.y + 0.9,
        pu.z,
        'AK-47 +30 AMMO!',
        loadedNow > 0 ? 'PRESS [1] TO EQUIP AK-47!' : `RESERVE: ${this.p1.rifleMag}/${this.p1.rifleReserve}`,
        '#ff9f1c',
        1.25
      );
    } else if (pu.kind === 'grenade') {
      const added = grantGrenades(this.p1, 2);
      this.vfx.spawnBurst(pu.x, pu.y, pu.z, '#ff595e', 24);
      this.vfx.spawnRing(pu.x, pu.y, pu.z, 2.4, '#ff595e', 3.2);
      this.vfx.spawnFloatingText(
        pu.x,
        pu.y + 0.9,
        pu.z,
        added > 0 ? `HE GRENADE +${added}!` : 'HE GRENADES MAX!',
        `PRESS [4] TO THROW (${this.p1.grenadeCount}/3)`,
        '#ff595e',
        1.25
      );
    } else if (pu.kind === 'medkit') {
      const before = this.p1.hp;
      this.p1.hp = Math.min(this.p1.maxHp, this.p1.hp + 75);
      const healed = Math.round(this.p1.hp - before);
      this.p1.stamina = 1;
      this.p1.dodgeDisabledTimer = 0;
      this.vfx.spawnBurst(pu.x, pu.y, pu.z, '#00ff9c', 22);
      this.vfx.spawnRing(pu.x, pu.y, pu.z, 2.2, '#00ff9c', 3.2);
      this.vfx.spawnFloatingText(
        pu.x,
        pu.y + 0.9,
        pu.z,
        healed > 0 ? `+${healed} HP RESTORED!` : 'FULL STAMINA!',
        'MEDKIT CLAIMED',
        '#00ff9c',
        1.2
      );
    } else if (pu.kind === 'shield') {
      this.p1.shieldHp = Math.min(3, this.p1.shieldHp + 2);
      this.p1.overcharged = true;
      this.vfx.spawnBurst(pu.x, pu.y, pu.z, '#00e5ff', 22);
      this.vfx.spawnRing(pu.x, pu.y, pu.z, 2.2, '#00e5ff', 3.2);
      this.vfx.spawnFloatingText(pu.x, pu.y + 0.9, pu.z, 'AEGIS SHIELD +2!', 'OVERCHARGE READY', '#00e5ff', 1.2);
    } else if (pu.kind === 'freeze') {
      this.enemyFreezeTimer = 6.0;
      for (const e of this.enemies) {
        if (!e.alive) continue;
        e.dodgeDisabledTimer = Math.max(e.dodgeDisabledTimer, 6.0);
        if (e.shieldHp > 0) e.shieldHp = Math.max(0, e.shieldHp - 1);
      }
      this.vfx.spawnBurst(pu.x, pu.y, pu.z, '#c77dff', 24);
      this.vfx.spawnRing(pu.x, pu.y, pu.z, 2.8, '#c77dff', 3.5);
      this.vfx.spawnFloatingText(pu.x, pu.y + 0.9, pu.z, 'EMP STORM!', 'ENEMIES SLOWED 6s', '#c77dff', 1.25);
    }

    this.syncHud();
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
    this.vfx.spawnBurst(x, y, z, color, winner === 'both' ? 16 : 24);
    this.vfx.spawnRing(x, y, z, winner === 'both' ? 2.0 : 2.8, color, 3.5);

    if (winner === 'both') {
      this.vfx.spawnFloatingText(x, y + 0.8, z, 'BULLET CLASH!', '+20', '#00e5ff', 1.05);
      this.dodgeStreak += 1;
      this.score += 20;
      this.addCoins(4);
    } else {
      const winSpear = winner === 'a' ? a : b;
      this.vfx.spawnFloatingText(x, y + 0.9, z, 'PERFECT PARRY!', 'PIERCING SHOT!', '#ffd166', 1.2);
      if (winSpear.owner === 'p1') {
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
      this.audio.playMatrixDodge(true);
      this.bulletTimeSfxCooldown = 0.4;
    }
    this.vfx.spawnRing(fighter.x, 1.3, fighter.z, 2.2, '#00ff9c', 3.2);
    this.vfx.spawnBurst(fighter.x, 1.3, fighter.z, '#00ff9c', 14);
    this.vfx.spawnFloatingText(
      fighter.x,
      2.5,
      fighter.z + fighter.facingZ * 2.5,
      'MATRIX DODGE!',
      'OVERCHARGE READY',
      '#00ff9c',
      1.15
    );

    if (fighter.id === 'p1') {
      this.dodgeStreak += 1;
      this.score += 35 + this.dodgeStreak * 5;
      this.addCoins(8);
    }
  }

  private onFighterJumpVfx(fighter: FighterState): void {
    this.audio.playJump();
    this.vfx.spawnRing(fighter.x, 0.1, fighter.z, 1.3, fighter.color, 2.5);
    this.vfx.spawnBurst(fighter.x, 0.15, fighter.z, fighter.color, 7);
  }

  private handleJumpDodgeSuccess(fighter: FighterState): void {
    this.dodgesCount += 1;
    this.vfx.spawnRing(fighter.x, 0.4, fighter.z, 1.8, '#00e5ff', 2.8);
    this.vfx.spawnFloatingText(
      fighter.x,
      2.4,
      fighter.z + fighter.facingZ * 2.5,
      'JUMP DODGE!',
      '+25',
      '#00e5ff',
      1.05
    );
    if (fighter.id === 'p1') {
      this.dodgeStreak += 1;
      this.score += 25 + this.dodgeStreak * 5;
      this.addCoins(5);
    }
  }

  private handleFighterHit(spear: SpearEntity, target: FighterState, zone: HitZone): void {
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
      this.vfx.spawnBurst(spear.x, spear.y, spear.z, '#00e5ff', 14);
      this.vfx.spawnFloatingText(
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

    const hitRes = computeHitDamage({
      baseDamage: spear.damage,
      zone,
      weapon: spear.weapon,
      targetId: target.id,
      targetHelmetHp: target.helmetHp,
      targetLeanProgress: target.leanProgress,
    });
    if (hitRes.crackedHelmet) {
      target.helmetHp = Math.max(0, target.helmetHp - 1);
    } else if (hitRes.isLethalHeadshot) {
      target.helmetHp = 0;
      this.hitstopTimer = 0.06;
      this.camera.addShake(15);
    }

    let { damage: dmg, label, labelColor } = hitRes;
    if (spear.wallbanged) {
      label = label ? `WALLBANG ${label}` : 'WALLBANG!';
      labelColor = '#ff9f1c';
    }
    target.hp = Math.max(0, target.hp - dmg);
    target.hitFlashTimer = 0.16;
    if (target.id === 'p1') this.dodgeStreak = 0;

    if (spear.weapon === 'emp') {
      target.shieldHp = 0;
      target.dodgeDisabledTimer = 4.2;
      this.vfx.spawnRing(spear.x, spear.y, spear.z, 2.6, '#c77dff', 3.5);
      this.vfx.spawnFloatingText(
        target.x,
        2.8 * target.scale,
        target.z,
        'EMP DISRUPTED!',
        'DODGE LOCKED',
        '#c77dff',
        1.0
      );
    }

    if (target.id === 'p1') {
      this.audio.playPlayerHit(zone);
      this.playerDamageFlashTimer = zone === 'head' ? 0.36 : 0.25;
    } else {
      this.audio.playBotHit(zone);
      if (spear.owner === 'p1') {
        this.hitmarkerTimer = zone === 'head' ? 0.2 : 0.14;
        this.hitmarkerHeadshot = zone === 'head' || spear.wallbanged;
      }
    }
    this.camera.addShake(zone === 'head' ? 12 : 6);
    this.vfx.spawnBurst(spear.x, spear.y, spear.z, labelColor, zone === 'head' ? 20 : 12);

    const textX = target.id === 'p1' ? target.x + Math.sin(target.lookYaw) * 3.2 : target.x;
    const textZ = target.id === 'p1' ? target.z + Math.cos(target.lookYaw) * 3.2 : target.z;
    if (label) {
      this.vfx.spawnFloatingText(
        textX,
        2.35 * target.scale,
        textZ,
        label,
        `-${dmg} HP`,
        labelColor,
        zone === 'head' ? 1.2 : 0.95
      );
    } else {
      this.vfx.spawnFloatingText(textX, 2.1 * target.scale, textZ, `-${dmg}`, undefined, '#ffffff', 0.92);
    }

    if (spear.owner === 'p1') {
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
    this.vfx.spawnRing(x, y, z, 3.8, '#ff415a', 4.5);
    this.vfx.spawnBurst(x, y, z, '#ffd166', 24);
    this.vfx.spawnFloatingText(x, y + 1.4, z, 'BOOM!', undefined, '#ffd166', 1.25);

    for (const f of [this.p1, ...this.enemies]) {
      if (!f.alive) continue;
      const dist = Math.hypot(f.x - x, f.z - z);
      if (dist < 4.5) {
        const dmg = Math.round(58 * (1 - dist / 6));
        f.hp = Math.max(0, f.hp - dmg);
        f.hitFlashTimer = 0.2;
        this.vfx.spawnFloatingText(f.x, 2.3, f.z, `-${dmg}`, 'BLAST', '#ff415a', 1.0);
        if (attacker === 'p1' && f.id === 'p2') this.score += 50;
        if (f.hp <= 0 && f.alive) this.handleFighterDefeated(f, 'torso');
      }
    }
    this.syncHud();
  }

  private handleGrenadeExplosion(g: GrenadeEntity): void {
    const { x, y, z, owner } = g;
    this.audio.playGrenadeExplode();
    this.camera.addShake(19);
    this.hitstopTimer = 0.055;
    this.vfx.spawnRing(x, Math.max(0.3, y), z, 5.4, '#ff595e', 5.2);
    this.vfx.spawnRing(x, Math.max(0.3, y), z, 3.2, '#ffd166', 4.0);
    this.vfx.spawnBurst(x, Math.max(0.4, y), z, '#ff595e', 24);
    this.vfx.spawnBurst(x, Math.max(0.4, y), z, '#ffd166', 22);
    this.vfx.spawnFloatingText(x, Math.max(1.2, y + 1.3), z, 'HE BOOM!', undefined, '#ffd166', 1.35);

    const blastOrigin = { x, y: Math.max(0.55, y + 0.25), z };
    let hitAnyEnemy = false;

    for (const f of [this.p1, ...this.enemies]) {
      if (!f.alive) continue;
      const dist = Math.hypot(f.x - x, f.z - z);
      if (dist > GRENADE_BLAST_RADIUS) continue;

      const falloff = Math.max(0.18, 1 - dist / (GRENADE_BLAST_RADIUS * 1.15));
      const hasLos = hasLineOfSight3D(
        blastOrigin,
        { x: f.x, y: f.groundY + f.jumpY + 1.15 * f.scale, z: f.z },
        this.obstacles
      );
      const coverMult = hasLos ? 1.0 : 0.55;
      const selfMult = f.id === owner ? 0.52 : 1.0;
      const dmg = Math.max(12, Math.round(145 * falloff * coverMult * selfMult));

      // HE blast shatters energy shields & deals heavy splash damage!
      if (f.shieldHp > 0) {
        f.shieldHp = Math.max(0, f.shieldHp - 1);
      }
      f.hp = Math.max(0, f.hp - dmg);
      f.hitFlashTimer = 0.22;

      if (f.id === 'p1') {
        this.playerDamageFlashTimer = 0.34;
        this.dodgeStreak = 0;
        this.vfx.spawnFloatingText(
          f.x + Math.sin(f.lookYaw) * 3.2,
          2.2,
          f.z + Math.cos(f.lookYaw) * 3.2,
          `-${dmg}`,
          'HE BLAST',
          '#ff595e',
          1.05
        );
      } else {
        hitAnyEnemy = true;
        this.vfx.spawnFloatingText(
          f.x,
          2.4 * f.scale,
          f.z,
          f.hp <= 0 ? 'GRENADE KILL!' : `-${dmg} HE`,
          hasLos ? 'DIRECT BLAST' : 'COVER SPLASH',
          '#ff595e',
          f.hp <= 0 ? 1.25 : 1.05
        );
        if (owner === 'p1') {
          this.score += f.hp <= 0 ? 100 : 45;
          if (f.hp <= 0) this.addCoins(30);
        }
      }

      if (f.hp <= 0 && f.alive) {
        this.handleFighterDefeated(f, 'torso');
      }
    }

    if (hitAnyEnemy && owner === 'p1') {
      this.hitmarkerTimer = 0.24;
      this.hitmarkerHeadshot = true;
    }

    // Chain-detonate any TNT barrels inside the blast radius!
    for (const obs of this.obstacles) {
      if (!obs.alive || obs.kind !== 'barrel') continue;
      if (Math.hypot(obs.x - x, obs.z - z) <= GRENADE_BLAST_RADIUS * 0.85) {
        obs.alive = false;
        this.handleBarrelExplosion(obs.x, obs.y, obs.z, owner);
      }
    }

    this.syncHud();
  }

  private handleFighterDefeated(target: FighterState, killZone: HitZone = 'torso'): void {
    target.alive = false;
    target.deathHitZone = killZone;
    target.dodgeInput = false;
    target.crouchInput = false;
    target.grenadePinPulled = false;
    target.grenadeHoldTime = 0;
    target.jumpY = Math.max(target.jumpY, 0.08);
    const launchUp = killZone === 'head' ? 6.1 : killZone === 'legs' ? 4.6 : 4.0;
    const launchBack = killZone === 'torso' ? 8.4 : killZone === 'head' ? 6.5 : 5.8;
    target.jumpVy = target.isBoss ? launchUp * 0.72 : launchUp;
    target.vx = (Math.random() - 0.5) * 2.0;
    target.vz = -target.facingZ * (target.isBoss ? launchBack * 0.75 : launchBack);
    this.vfx.spawnBurst(target.x, 1.2, target.z, target.color, 26);
    this.vfx.spawnRing(target.x, 1.2, target.z, 2.8, target.color, 3.8);

    // 1v1 ARENA DUEL (Best-of-3)
    if (this.mode === 'duel') {
      if (target.id === 'p1') {
        this.duelP2Wins += 1;
        this.audio.playFatalImpact();
        this.camera.addShake(16);
        this.timeScale = 0.24;
        this.hitstopTimer = 0.06;
        this.pendingDefeated = target;
        this.deathSlowMoTimer = 2.0;
        this.vfx.spawnFloatingText(
          target.x,
          2.3,
          target.z + 2.5,
          this.duelP2Wins >= 2 ? 'DUEL LOST!' : 'ROUND LOST',
          `SCORE ${this.duelP1Wins} - ${this.duelP2Wins}`,
          '#ff2e63',
          1.25
        );
      } else {
        // Prevent awarding win if player already died on the same tick!
        if (!this.p1.alive) return;
        this.duelP1Wins += 1;
        this.addCoins(25);
        this.score += 180;
        this.audio.playWaveClear();
        if (this.duelP1Wins >= 2) {
          this.addCoins(50);
          this.score += 300;
          this.timeScale = 0.28;
          this.pendingDefeated = target;
          this.deathSlowMoTimer = 1.8;
          this.vfx.spawnFloatingText(
            target.x,
            2.6,
            target.z,
            'ARENA CHAMPION!',
            `${this.duelP1Wins} - ${this.duelP2Wins} • VICTORY`,
            '#00ff9c',
            1.3
          );
        } else {
          this.duelRoundTimer = 1.75;
          this.vfx.spawnFloatingText(
            target.x,
            2.6,
            target.z,
            `ROUND ${this.duelRound} WON!`,
            `SCORE ${this.duelP1Wins} - ${this.duelP2Wins}`,
            '#00ff9c',
            1.2
          );
        }
      }
      this.syncHud();
      return;
    }

    // ENDLESS MODE
    if (target.id === 'p2') {
      // Simultaneous death safeguard: never grant wave clear if player died on the same tick!
      if (!this.p1.alive) return;

      const aliveEnemies = this.enemies.filter((e) => e.alive);
      if (aliveEnemies.length > 0) {
        this.p2 = aliveEnemies.find((e) => e.isBoss) ?? aliveEnemies[0];
        this.score += target.isBoss ? 180 : 55;
        this.addCoins(target.isBoss ? 35 : 15);
        this.p1.hp = Math.min(this.p1.maxHp, this.p1.hp + 15);
        this.audio.playBotKill();
        this.vfx.spawnFloatingText(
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
      this.vfx.spawnFloatingText(
        this.p1.x + Math.sin(this.p1.lookYaw) * 14,
        2.9,
        this.p1.z + Math.cos(this.p1.lookYaw) * 14,
        this.enemies.some((e) => e.isBoss) ? 'BOSS SQUAD CLEARED!' : 'WAVE CLEARED!',
        `NEXT: 1 vs ${nextCount} • +${waveScore} PTS`,
        '#00ff9c',
        1.25
      );
      this.waveClearTimer = 1.65;
    } else {
      this.waveClearTimer = 0; // Cancel any wave clear queued in the same tick
      this.audio.playFatalImpact();
      this.camera.addShake(18);
      this.timeScale = 0.24;
      this.hitstopTimer = 0.06;
      this.pendingDefeated = target;
      this.deathSlowMoTimer = 2.2;
      const deathLabel =
        killZone === 'head' ? 'HEADSHOT K.O.!' : killZone === 'legs' ? 'SWEPT OFF FEET!' : 'FATAL IMPACT!';
      this.vfx.spawnBurst(target.x, 1.35, target.z, '#ff2e63', 28);
      this.vfx.spawnRing(target.x, 1.35, target.z, 3.2, '#ff2e63', 4.5);
      this.vfx.spawnFloatingText(target.x, 2.3, target.z + 2.5, deathLabel, 'SIGNAL LOST', '#ff2e63', 1.3);
    }
  }

  private finalizeAfterDeathSlowMo(target: FighterState): void {
    // In 1v1 Arena Duel, if neither fighter has reached 2 wins yet, advance to next round!
    if (this.mode === 'duel' && this.duelP1Wins < 2 && this.duelP2Wins < 2) {
      this.timeScale = 1;
      this.setupDuelRound(this.duelRound + 1);
      this.syncHud();
      return;
    }

    this.screen = 'gameover';
    this.canvas.classList.remove('fps-locked');
    this.input.releasePointerLock();
    this.input.resetAll();

    if (this.score > this.save.bestScore) this.save.bestScore = this.score;
    void this.persistSave();
    void this.sdk.sendScore(this.score);

    const showGameOverModal = () => {
      if (this.screen !== 'gameover') return;
      const duelWon = this.mode === 'duel' && target.id === 'p2';
      this.hud.showGameOver({
        mode: this.mode,
        duelWon,
        duelScoreText: `${this.duelP1Wins} - ${this.duelP2Wins}`,
        score: this.score,
        bestScore: this.save.bestScore,
        wave: this.wave,
        dodges: this.dodgesCount,
        clashes: this.clashesCount,
        canRevive: this.mode === 'endless' && !this.reviveUsed && this.ads.supportsRewarded,
      });
    };

    if (this.ads.supportsInterstitial) {
      void this.ads.runInterstitial(this.makeAdHooks()).then(showGameOverModal);
    } else {
      showGameOverModal();
    }
  }

  private addCoins(amount: number): void {
    this.sessionCoins += amount;
    this.save.coins += amount;
  }

  private pauseGame(): void {
    if (this.screen !== 'playing') return;
    this.screen = 'paused';
    if (this.p1) {
      this.p1.grenadePinPulled = false;
      this.p1.grenadeHoldTime = 0;
    }
    this.canvas.classList.remove('fps-locked');
    this.input.releasePointerLock();
    this.input.resetAll();
    this.hud.syncSettings(this.save);
    this.hud.showPaused();
  }

  private resumeGame(): void {
    if (this.screen !== 'paused' || this.ads.isInFlight) return;
    this.screen = 'playing';
    this.audio.setPaused(false);
    this.hud.hidePaused();
    this.canvas.classList.add('fps-locked');
    this.input.requestPointerLock();
    this.syncHud();
  }

  private returnToMenu(): void {
    this.ads.invalidateSession();
    this.audio.setPaused(false);
    this.screen = 'menu';
    this.deathSlowMoTimer = 0;
    this.waveClearTimer = 0;
    this.duelRoundTimer = 0;
    this.freezeTimeTimer = 0;
    this.roundLiveFlashTimer = 0;
    this.pendingDefeated = null;
    this.canvas.classList.remove('fps-locked');
    this.input.releasePointerLock();
    this.input.resetAll();
    this.setupDemoScene();
    this.hud.showMenu(this.save);
  }

  private equipSkin(skinId: string): void {
    const skin = SKINS.find((s) => s.id === skinId);
    if (!skin) return;
    if (!this.save.unlockedSkins.includes(skinId)) {
      this.save.unlockedSkins.push(skinId);
    }
    this.save.equippedSkin = skinId;
    this.applyPlayerSkin();
    this.audio.playUiClick();
    void this.persistSave();
    this.hud.syncMenuStats(this.save);
  }

  private makeAdHooks() {
    let wasPlaying = false;
    return {
      onBeforeAd: () => {
        wasPlaying = this.screen === 'playing';
        if (wasPlaying) this.screen = 'paused';
        this.audio.setPaused(true);
        this.canvas.classList.remove('fps-locked');
        this.input.releasePointerLock();
        this.input.resetAll();
      },
      onAfterAd: (stillSameSession: boolean) => {
        if (!document.hidden) {
          this.audio.setPaused(false);
        }
        if (stillSameSession && wasPlaying && this.screen === 'paused') {
          this.screen = 'playing';
          this.canvas.classList.add('fps-locked');
          this.input.requestPointerLock();
        }
        this.syncHud();
      },
    };
  }

  private async handleLaserAd(): Promise<void> {
    if (this.laserShotsLeft > 0 || this.screen !== 'playing' || !this.ads.supportsRewarded) return;
    const { granted } = await this.ads.runRewarded('laser_aim_3_shots', this.makeAdHooks());
    if (granted) {
      this.laserShotsLeft = 3;
      this.vfx.spawnFloatingText(0, 2.5, 4, 'OVERDRIVE LASER!', '3 EMPOWERED SHOTS', '#00e5ff', 1.1);
      this.syncHud();
    }
  }

  private async handleReviveAd(): Promise<void> {
    if (this.reviveUsed || this.mode !== 'endless' || this.screen !== 'gameover' || !this.ads.supportsRewarded) {
      return;
    }
    const { granted } = await this.ads.runRewarded('revive_with_shield', this.makeAdHooks());
    if (granted && this.screen === 'gameover') {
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
      const safeSpawn = pickPlayerSpawn(this.obstacles);
      this.p1.x = safeSpawn.x;
      this.p1.z = safeSpawn.z;
      this.p1.hp = Math.round(this.p1.maxHp * 0.7);
      this.p1.shieldHp = 2;
      this.p1.stamina = 1;
      this.p1.magAmmo = this.p1.magCapacity;
      this.p1.reloadTimer = 0;
      this.p1.leanProgress = 0;
      this.p1.overcharged = true;
      this.spears = [];
      this.grenades = [];
      this.screen = 'playing';
      this.hud.showPlaying(this.ads.supportsRewarded);
      this.canvas.classList.add('fps-locked');
      this.input.requestPointerLock();
      this.vfx.spawnFloatingText(
        safeSpawn.x + Math.sin(this.p1.lookYaw) * 6,
        2.5,
        safeSpawn.z + Math.cos(this.p1.lookYaw) * 6,
        'SYSTEM REBOOTED!',
        '+SHIELD & OVERCHARGE',
        '#00ff9c',
        1.2
      );
      this.syncHud();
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
      duelRound: this.duelRound,
      duelP1Wins: this.duelP1Wins,
      duelP2Wins: this.duelP2Wins,
      dodgeStreak: this.dodgeStreak,
      score: this.score,
      coins: this.save.coins,
      ammo: this.save.ammo,
      laserShotsLeft: this.laserShotsLeft,
      minigunTimer: this.p1?.minigunTimer ?? 0,
      enemyFreezeTimer: this.enemyFreezeTimer,
      audioEnabled: this.audio.isAudible,
      supportsRewardedAds: this.ads.supportsRewarded,
    });
  }

  destroy(): void {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.onResizeBound);
    this.ads.invalidateSession();
    this.input.dispose();
    this.hud.dispose();
    this.sdk.dispose();
  }
}

export { MatrixDuelEngine as MatrixSpearEngine };
