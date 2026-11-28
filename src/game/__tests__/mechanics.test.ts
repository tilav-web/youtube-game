import { describe, expect, it } from 'vitest';
import { createEnemiesForWave, DIFFICULTY_CONFIG, getWaveDistance, getWaveEnemyCount, solveBallisticShot3D, updateEnemyAI3D } from '../ai';
import { BRIDGE_HALF_WIDTH, Camera } from '../camera';
import { createDefaultSave, deserializeSave, serializeSave } from '../weapons';
import {
  BRIDGE_WALK_HALF_X,
  computeFighterHitboxes3D,
  computeFighterSkeleton3D,
  createFighter,
  CS_CROUCH_SPEED,
  CS_MAX_SPEED,
  getArenaZoneLines,
  getSpearSpawnPoint3D,
  triggerFighterJump,
  updateFighter,
} from '../fighter';
import {
  createSpear3D,
  evaluateJumpNearMiss3D,
  evaluateMatrixNearMiss3D,
  resolveSpearClash3D,
  splitTripleSpear3D,
  stepSpear3D,
  testSpearHitsFighter3D,
} from '../physics';

describe('3D Matrix Backbend Dodge Mechanics', () => {
  it('keeps both feet anchored on deck while torso and head lean 82° backward along -Z', () => {
    const fighter = createFighter({
      id: 'p1',
      name: 'NEO',
      x: 0,
      z: 0,
      facingZ: 1,
      color: '#00ff9c',
      glow: 'rgba(0,255,156,0.55)',
    });

    const upright = computeFighterSkeleton3D(fighter, 0);
    const matrix = computeFighterSkeleton3D(fighter, 1);

    expect(matrix.backFoot).toEqual(upright.backFoot);
    expect(matrix.frontFoot).toEqual(upright.frontFoot);

    // Head drops dramatically (> 0.9m lower) and leans backward along -Z
    expect(upright.head.y - matrix.head.y).toBeGreaterThan(0.9);
    expect(matrix.head.z).toBeLessThan(upright.head.z - 0.65);
  });

  it('dodges high 3D head spears while leaving planted legs vulnerable', () => {
    const fighter = createFighter({
      id: 'p1',
      name: 'NEO',
      x: 0,
      z: 0,
      facingZ: 1,
      color: '#00ff9c',
      glow: 'rgba(0,255,156,0.55)',
    });

    const uprightHb = computeFighterHitboxes3D(fighter, 0);
    const headSpear = createSpear3D({
      owner: 'p2',
      weapon: 'neon',
      pos: { x: 0, y: uprightHb.headCenter.y, z: 0 },
      facingZ: -1,
      yaw: 0,
      pitch: 0,
      power: 0.7,
      overcharged: false,
    });

    fighter.leanProgress = 0;
    expect(testSpearHitsFighter3D(headSpear, fighter)).toBe('head');

    fighter.leanProgress = 1;
    expect(testSpearHitsFighter3D(headSpear, fighter)).toBeNull();

    const lowSpear = createSpear3D({
      owner: 'p2',
      weapon: 'neon',
      pos: { x: 0, y: 0.25, z: 0 },
      facingZ: -1,
      yaw: 0,
      pitch: 0,
      power: 0.7,
      overcharged: false,
    });
    expect(testSpearHitsFighter3D(lowSpear, fighter)).toBe('legs');
  });

  it('triggers MATRIX DODGE near-miss bonus when enemy 3D spear sails safely overhead', () => {
    const fighter = createFighter({
      id: 'p1',
      name: 'NEO',
      x: 0,
      z: 0,
      facingZ: 1,
      color: '#00ff9c',
      glow: 'rgba(0,255,156,0.55)',
    });
    fighter.leanProgress = 1;
    const uprightHb = computeFighterHitboxes3D(fighter, 0);

    const spear = createSpear3D({
      owner: 'p2',
      weapon: 'neon',
      pos: { x: 0, y: uprightHb.headCenter.y - 0.05, z: 4 },
      facingZ: -1,
      yaw: 0,
      pitch: 0,
      power: 0.75,
      overcharged: false,
    });
    spear.gravityScale = 0;

    let dodged = false;
    for (let i = 0; i < 40; i++) {
      stepSpear3D(spear, 1 / 100, 0);
      expect(testSpearHitsFighter3D(spear, fighter)).toBeNull();
      if (evaluateMatrixNearMiss3D(spear, fighter)) dodged = true;
    }
    expect(dodged).toBe(true);
  });

  it('drains stamina while holding Matrix Dodge and regenerates after release', () => {
    const fighter = createFighter({
      id: 'p1',
      name: 'NEO',
      x: 0,
      z: 0,
      facingZ: 1,
      color: '#00ff9c',
      glow: 'rgba(0,255,156,0.55)',
    });

    fighter.dodgeInput = true;
    for (let i = 0; i < 65; i++) updateFighter(fighter, 1 / 60);
    expect(fighter.leanProgress).toBeGreaterThan(0.9);
    expect(fighter.stamina).toBeLessThan(0.4);

    fighter.dodgeInput = false;
    for (let i = 0; i < 120; i++) updateFighter(fighter, 1 / 60);
    expect(fighter.leanProgress).toBe(0);
    expect(fighter.stamina).toBeGreaterThan(0.9);
  });
});

describe('3D Mid-Air Spear Clash & Parry Mechanics', () => {
  it('clashes two opposing high-speed 3D spears mid-air without tunneling', () => {
    const p1Spear = createSpear3D({
      owner: 'p1',
      weapon: 'neon',
      pos: { x: 0, y: 2.0, z: 12 },
      facingZ: 1,
      yaw: 0,
      pitch: 0,
      power: 0.7,
      overcharged: false,
    });
    const p2Spear = createSpear3D({
      owner: 'p2',
      weapon: 'neon',
      pos: { x: 0, y: 2.0, z: 18 },
      facingZ: -1,
      yaw: 0,
      pitch: 0,
      power: 0.7,
      overcharged: false,
    });
    p1Spear.gravityScale = 0;
    p2Spear.gravityScale = 0;

    let clashed = false;
    let winner: 'both' | 'a' | 'b' = 'both';
    for (let i = 0; i < 30; i++) {
      stepSpear3D(p1Spear, 1 / 100, 0);
      stepSpear3D(p2Spear, 1 / 100, 0);
      const outcome = resolveSpearClash3D(p1Spear, p2Spear);
      if (outcome.occurred) {
        clashed = true;
        winner = outcome.winner;
        break;
      }
    }

    expect(clashed).toBe(true);
    expect(winner).toBe('both');
    expect(p1Spear.deflected).toBe(true);
    expect(p2Spear.deflected).toBe(true);
  });

  it('lets an Overcharged Heavy spear perform a 3D Perfect Parry and keep flying', () => {
    const heavy = createSpear3D({
      owner: 'p1',
      weapon: 'heavy',
      pos: { x: 0, y: 2.0, z: 13.5 },
      facingZ: 1,
      yaw: 0,
      pitch: 0,
      power: 0.85,
      overcharged: true,
    });
    const enemy = createSpear3D({
      owner: 'p2',
      weapon: 'neon',
      pos: { x: 0, y: 2.0, z: 16.5 },
      facingZ: -1,
      yaw: 0,
      pitch: 0,
      power: 0.65,
      overcharged: false,
    });
    heavy.gravityScale = 0;
    enemy.gravityScale = 0;

    let outcome = resolveSpearClash3D(heavy, enemy);
    for (let i = 0; i < 20 && !outcome.occurred; i++) {
      stepSpear3D(heavy, 1 / 100, 0);
      stepSpear3D(enemy, 1 / 100, 0);
      outcome = resolveSpearClash3D(heavy, enemy);
    }

    expect(outcome.occurred).toBe(true);
    expect(outcome.winner).toBe('a');
    expect(heavy.active).toBe(true);
    expect(heavy.deflected).toBe(false);
    expect(enemy.deflected).toBe(true);
  });

  it('splits 3D Triple Split spear into 3 spread spears exactly once', () => {
    const triple = createSpear3D({
      owner: 'p1',
      weapon: 'triple',
      pos: { x: 0, y: 3.0, z: 10 },
      facingZ: 1,
      yaw: 0,
      pitch: 0.15,
      power: 0.75,
      overcharged: false,
    });
    const children = splitTripleSpear3D(triple);
    expect(children).toHaveLength(2);
    expect(triple.hasSplit).toBe(true);
    expect(splitTripleSpear3D(triple)).toHaveLength(0);
  });
});

describe('3D Straight Pistol Bullets & Over-the-Shoulder Aiming', () => {
  it('flies completely straight without gravity drop and hits distant 46m target dead-center', () => {
    expect(getWaveDistance(3)).toBeGreaterThan(getWaveDistance(1));
    expect(getWaveDistance(4)).toBeLessThan(getWaveDistance(3));

    const start = { x: 0.4, y: 1.5, z: 46 };
    const target = { x: 0, y: 1.5, z: 0 };

    const sol = solveBallisticShot3D({
      start,
      target,
      facingZ: -1,
      windAccelX: 0,
      weapon: 'neon',
      overcharged: false,
      flightTime: 1.4,
    });

    const bullet = createSpear3D({
      owner: 'p2',
      weapon: 'neon',
      pos: start,
      facingZ: -1,
      yaw: sol.yaw,
      pitch: sol.pitch,
      power: sol.power,
      overcharged: false,
    });

    let minDist = Infinity;
    for (let i = 0; i < 180; i++) {
      stepSpear3D(bullet, 1 / 100, 0);
      const d = Math.hypot(bullet.x - target.x, bullet.y - target.y, bullet.z - target.z);
      if (d < minDist) minDist = d;
    }
    expect(minDist).toBeLessThan(0.25);
  });

  it('rotates CS2 First-Person camera via mouselook so fixed center crosshair hits distant 3D enemy dead-on', () => {
    const camSys = new Camera();
    camSys.resize(1280, 720, 1);
    const vp = { x: 0, y: 0, w: 1280, h: 720 };

    const p1 = createFighter({
      id: 'p1',
      name: 'NEO',
      x: 0,
      z: 0,
      facingZ: 1,
      color: '#00ff9c',
      glow: 'rgba(0,255,156,0.55)',
    });
    const targetPoint = { x: 1.35, y: 1.65, z: 34 };
    // Rotate CS2 FPS camera with mouse look directly toward targetPoint
    p1.lookYaw = Math.atan2(targetPoint.x - p1.x, targetPoint.z - p1.z);
    p1.lookPitch = Math.atan2(targetPoint.y - 1.66, Math.hypot(targetPoint.x - p1.x, targetPoint.z - p1.z));

    const camState = camSys.buildOverShoulder(p1, vp, 0);
    // Unproject FIXED DEAD-CENTER crosshair (0, 0) -> must land directly on targetPoint!
    const unprojected = camSys.unprojectCrosshairToTarget(0, 0, camState, vp, targetPoint.z);
    expect(Math.abs(unprojected.x - targetPoint.x)).toBeLessThan(0.08);
    expect(Math.abs(unprojected.y - targetPoint.y)).toBeLessThan(0.08);

    const spawn = getSpearSpawnPoint3D(p1);
    const { yaw, pitch } = camSys.aimAnglesFromSpawnToTarget(spawn, unprojected, p1.facingZ);
    const bullet = createSpear3D({
      owner: 'p1',
      weapon: 'neon',
      pos: spawn,
      facingZ: 1,
      yaw,
      pitch,
      power: 0.9,
      overcharged: false,
    });

    let minDist = Infinity;
    for (let i = 0; i < 120; i++) {
      stepSpear3D(bullet, 1 / 100, 0);
      const d = Math.hypot(bullet.x - targetPoint.x, bullet.y - targetPoint.y, bullet.z - targetPoint.z);
      if (d < minDist) minDist = d;
    }
    expect(minDist).toBeLessThan(0.25);
  });

  it('clips 3D bridge polygon cleanly against near plane across extreme CS2 mouselook angles without distortion', () => {
    const camSys = new Camera();
    camSys.resize(1280, 720, 1);
    const vp = { x: 0, y: 0, w: 1280, h: 720 };
    const p1 = createFighter({
      id: 'p1',
      name: 'NEO',
      x: 0,
      z: 0,
      facingZ: 1,
      color: '#00ff9c',
      glow: 'rgba(0,255,156,0.55)',
    });

    const bridgeQuad = [
      { x: -4.2, y: 0, z: -4 },
      { x: -4.2, y: 0, z: 66 },
      { x: 4.2, y: 0, z: 66 },
      { x: 4.2, y: 0, z: -4 },
    ];

    for (const yaw of [-0.55, -0.3, 0, 0.3, 0.55]) {
      for (const pitch of [-0.34, 0, 0.4]) {
        p1.lookYaw = yaw;
        p1.lookPitch = pitch;
        const cam = camSys.buildOverShoulder(p1, vp, 0);
        const poly = camSys.projectClippedPolygon(bridgeQuad, cam, vp, 0.6);
        expect(poly.length).toBeGreaterThanOrEqual(3);
        for (const pt of poly) {
          expect(Number.isFinite(pt.x)).toBe(true);
          expect(Number.isFinite(pt.y)).toBe(true);
          expect(pt.depth).toBeGreaterThanOrEqual(0.59);
        }
      }
    }
  });
});

describe('3D CS-Style Jump, Crouch, and Crouch-Jump Mechanics', () => {
  it('crouches with zero stamina drain and ducks high 3D headshots', () => {
    const fighter = createFighter({
      id: 'p1',
      name: 'NEO',
      x: 0,
      z: 0,
      facingZ: 1,
      color: '#00ff9c',
      glow: 'rgba(0,255,156,0.55)',
    });

    const uprightHb = computeFighterHitboxes3D(fighter, 0);
    const highSpear = createSpear3D({
      owner: 'p2',
      weapon: 'neon',
      pos: { x: 0, y: uprightHb.headCenter.y, z: 0 },
      facingZ: -1,
      yaw: 0,
      pitch: 0,
      power: 0.7,
      overcharged: false,
    });

    fighter.crouchInput = true;
    for (let i = 0; i < 30; i++) updateFighter(fighter, 1 / 60);

    expect(fighter.crouchProgress).toBeGreaterThan(0.95);
    expect(fighter.stamina).toBe(1);
    expect(testSpearHitsFighter3D(highSpear, fighter)).toBeNull();
  });

  it('jumps cleanly over low 3D leg spears and triggers JUMP DODGE', () => {
    const fighter = createFighter({
      id: 'p1',
      name: 'NEO',
      x: 0,
      z: 0,
      facingZ: 1,
      color: '#00ff9c',
      glow: 'rgba(0,255,156,0.55)',
    });

    expect(triggerFighterJump(fighter)).toBe(true);
    for (let i = 0; i < 32; i++) updateFighter(fighter, 1 / 100);
    expect(fighter.jumpY).toBeGreaterThan(1.1);

    const lowSpear = createSpear3D({
      owner: 'p2',
      weapon: 'neon',
      pos: { x: 0, y: 0.28, z: 4.5 },
      facingZ: -1,
      yaw: 0,
      pitch: 0,
      power: 0.75,
      overcharged: false,
    });
    lowSpear.gravityScale = 0;

    let jumpDodged = false;
    for (let i = 0; i < 35; i++) {
      stepSpear3D(lowSpear, 1 / 100, 0);
      expect(testSpearHitsFighter3D(lowSpear, fighter)).toBeNull();
      if (evaluateJumpNearMiss3D(lowSpear, fighter)) jumpDodged = true;
    }
    expect(jumpDodged).toBe(true);
  });

  it('tucks feet higher in mid-air during a 3D CS Crouch-Jump', () => {
    const fighter = createFighter({
      id: 'p1',
      name: 'NEO',
      x: 0,
      z: 0,
      facingZ: 1,
      color: '#00ff9c',
      glow: 'rgba(0,255,156,0.55)',
    });

    fighter.jumpY = 1.0;
    fighter.crouchProgress = 0;
    const normalAir = computeFighterSkeleton3D(fighter);

    fighter.crouchProgress = 1;
    const crouchJumpAir = computeFighterSkeleton3D(fighter);

    expect(crouchJumpAir.frontFoot.y - normalAir.frontFoot.y).toBeGreaterThan(0.35);
  });
});

describe('CS2 WASD Movement, Counter-Strafe, Crouch-Walk & Bounds', () => {
  it('moves camera-relatively with WASD and normalizes diagonal speed cleanly', () => {
    const f = createFighter({
      id: 'p1',
      name: 'NEO',
      x: 0,
      z: 0,
      facingZ: 1,
      color: '#00ff9c',
      glow: 'rgba(0,255,156,0.55)',
    });

    // Diagonal W + D should move forward (+Z) and right (+X), never exceeding CS_MAX_SPEED
    f.moveForward = 1;
    f.moveRight = 1;
    for (let i = 0; i < 60; i++) updateFighter(f, 1 / 100);

    const speed = Math.hypot(f.vx, f.vz);
    expect(speed).toBeGreaterThan(CS_MAX_SPEED * 0.75);
    expect(speed).toBeLessThanOrEqual(CS_MAX_SPEED + 0.05);
    expect(f.x).toBeGreaterThan(0.8);
    expect(f.z).toBeGreaterThan(0.8);

    // Turning camera right (+lookYaw) causes W to move along the new camera forward vector!
    f.x = 0;
    f.z = 0;
    f.vx = 0;
    f.vz = 0;
    f.lookYaw = 0.5;
    f.moveForward = 1;
    f.moveRight = 0;
    for (let i = 0; i < 40; i++) updateFighter(f, 1 / 100);
    expect(f.x).toBeGreaterThan(0.3);
    expect(f.z).toBeGreaterThan(0.6);
  });

  it('stops snappily via CS2 ground friction when releasing movement keys', () => {
    const f = createFighter({
      id: 'p1',
      name: 'NEO',
      x: 0,
      z: 0,
      facingZ: 1,
      color: '#00ff9c',
      glow: 'rgba(0,255,156,0.55)',
    });

    f.moveRight = 1;
    for (let i = 0; i < 50; i++) updateFighter(f, 1 / 100);
    expect(f.vx).toBeGreaterThan(3.0);

    // Release keys -> crisp CS2 friction stops sliding within ~0.35s
    f.moveRight = 0;
    for (let i = 0; i < 35; i++) updateFighter(f, 1 / 100);
    expect(Math.hypot(f.vx, f.vz)).toBeLessThan(0.2);
  });

  it('caps speed during CS2 Crouch-Walk and locks feet cleanly during Matrix Backbend', () => {
    const f = createFighter({
      id: 'p1',
      name: 'NEO',
      x: 0,
      z: 0,
      facingZ: 1,
      color: '#00ff9c',
      glow: 'rgba(0,255,156,0.55)',
    });

    // CS2 Crouch-Walk
    f.crouchInput = true;
    f.moveRight = 1;
    for (let i = 0; i < 80; i++) updateFighter(f, 1 / 100);
    expect(Math.hypot(f.vx, f.vz)).toBeGreaterThan(1.4);
    expect(Math.hypot(f.vx, f.vz)).toBeLessThanOrEqual(CS_CROUCH_SPEED + 0.05);

    // Engage Matrix Backbend -> feet lock firmly in place!
    f.crouchInput = false;
    f.dodgeInput = true;
    f.moveRight = 1;
    for (let i = 0; i < 40; i++) updateFighter(f, 1 / 100);
    expect(Math.hypot(f.vx, f.vz)).toBeLessThan(0.05);
    expect(f.leanProgress).toBeGreaterThan(0.9);
  });

  it('clamps fighter cleanly inside bridge guardrails and arena depth bounds', () => {
    const f = createFighter({
      id: 'p1',
      name: 'NEO',
      x: 3.0,
      z: 0,
      facingZ: 1,
      color: '#00ff9c',
      glow: 'rgba(0,255,156,0.55)',
    });

    const bounds = { minX: -BRIDGE_WALK_HALF_X, maxX: BRIDGE_WALK_HALF_X, minZ: -2, maxZ: 10 };
    f.moveRight = 1;
    f.moveForward = 1;
    for (let i = 0; i < 300; i++) updateFighter(f, 1 / 100, bounds);

    expect(f.x).toBeLessThanOrEqual(BRIDGE_WALK_HALF_X);
    expect(f.z).toBeLessThanOrEqual(10);
  });
});

describe('Multi-Bot Squad Waves (1v1 -> 1v2 -> 1v3...) & Wide Arena Zone Lines', () => {
  it('scales bots from 1v1 to 1v2, 1v3, 1v4, 1v5 Boss Squad, and caps at 1v6 with spaced formations', () => {
    expect(getWaveEnemyCount(1)).toBe(1);
    expect(getWaveEnemyCount(2)).toBe(2);
    expect(getWaveEnemyCount(3)).toBe(3);
    expect(getWaveEnemyCount(4)).toBe(4);
    expect(getWaveEnemyCount(5)).toBe(5);
    expect(getWaveEnemyCount(6)).toBe(6);
    expect(getWaveEnemyCount(9)).toBe(6);

    for (const wave of [1, 2, 3, 4, 5, 6]) {
      const dist = getWaveDistance(wave);
      const bots = createEnemiesForWave(wave, dist);
      expect(bots.length).toBe(wave);

      // Every bot starts strictly inside the wide arena guardrails and separated from teammates
      for (let i = 0; i < bots.length; i++) {
        expect(Math.abs(bots[i].x)).toBeLessThanOrEqual(BRIDGE_WALK_HALF_X);
        for (let j = i + 1; j < bots.length; j++) {
          const sep = Math.hypot(bots[i].x - bots[j].x, bots[i].z - bots[j].z);
          expect(sep).toBeGreaterThan(2.0);
        }
      }

      if (wave === 5) {
        expect(bots.filter((b) => b.isBoss).length).toBe(1);
      }
    }
  });

  it('enforces a widened arena and a clear middle separation gap between Player and Bot zone lines', () => {
    expect(BRIDGE_HALF_WIDTH).toBeGreaterThanOrEqual(7.0);
    expect(BRIDGE_WALK_HALF_X).toBeGreaterThanOrEqual(6.0);

    for (const dist of [20, 24, 34, 40, 52]) {
      const { p1MaxZ, p2MinZ } = getArenaZoneLines(dist);
      expect(p1MaxZ).toBeGreaterThanOrEqual(4);
      expect(p2MinZ - p1MaxZ).toBeGreaterThanOrEqual(7.8);
      expect(p2MinZ).toBeLessThan(dist);
    }

    // Player walking forward stops strictly at the Player boundary line (p1MaxZ)
    const { p1MaxZ } = getArenaZoneLines(24);
    const p1 = createFighter({
      id: 'p1',
      name: 'NEO',
      x: 0,
      z: 0,
      facingZ: 1,
      color: '#00ff9c',
      glow: 'rgba(0,255,156,0.55)',
    });
    p1.moveForward = 1;
    const p1Bounds = { minX: -BRIDGE_WALK_HALF_X, maxX: BRIDGE_WALK_HALF_X, minZ: -2, maxZ: p1MaxZ };
    for (let i = 0; i < 400; i++) updateFighter(p1, 1 / 100, p1Bounds);
    expect(p1.z).toBeCloseTo(p1MaxZ, 2);
  });

  it('scales bot fire cadence across EASY, MEDIUM, and HARD difficulties and persists difficulty', () => {
    expect(DIFFICULTY_CONFIG.easy.baseDelay).toBeGreaterThan(DIFFICULTY_CONFIG.medium.baseDelay);
    expect(DIFFICULTY_CONFIG.medium.baseDelay).toBeGreaterThan(DIFFICULTY_CONFIG.hard.baseDelay);

    const p1 = createFighter({
      id: 'p1',
      name: 'NEO',
      x: 0,
      z: 0,
      facingZ: 1,
      color: '#00ff9c',
      glow: 'rgba(0,255,156,0.55)',
    });

    const medBot = createEnemiesForWave(1, 24, 'medium')[0];
    medBot.aiThinkTimer = 0.01;
    const medShot = updateEnemyAI3D({
      ai: medBot,
      player: p1,
      spears: [],
      windAccelX: 0,
      wave: 1,
      dt: 0.02,
      squadSize: 1,
      difficulty: 'medium',
    });
    expect(medShot).not.toBeNull();
    // Medium 1v1 bot fires briskly (< 1.05s)
    expect(medBot.aiThinkTimer).toBeGreaterThanOrEqual(0.5);
    expect(medBot.aiThinkTimer).toBeLessThanOrEqual(1.05);

    const hardBot = createEnemiesForWave(1, 24, 'hard')[0];
    expect(hardBot.aiCanDodge).toBe(true);
    hardBot.aiThinkTimer = 0.01;
    const hardShot = updateEnemyAI3D({
      ai: hardBot,
      player: p1,
      spears: [],
      windAccelX: 0,
      wave: 1,
      dt: 0.02,
      squadSize: 1,
      difficulty: 'hard',
    });
    expect(hardShot).not.toBeNull();
    expect(hardBot.aiThinkTimer).toBeLessThanOrEqual(0.65);

    const save = createDefaultSave();
    save.difficulty = 'hard';
    const restored = deserializeSave(serializeSave(save));
    expect(restored.difficulty).toBe('hard');
  });

  it('launches a defeated fighter backward with zone-specific Torso belly-blast and Headshot salto flip', () => {
    // 1. Torso belly-blast: stomach pushed backward, crashes flat onto deck
    const p1 = createFighter({
      id: 'p1',
      name: 'NEO',
      x: 0,
      z: 2,
      facingZ: 1,
      color: '#00ff9c',
      glow: 'rgba(0,255,156,0.55)',
    });
    p1.alive = false;
    p1.deathHitZone = 'torso';
    p1.jumpY = 0.08;
    p1.jumpVy = 4.0;
    p1.vz = -8.4;

    for (let i = 0; i < 90; i++) {
      updateFighter(p1, 1 / 100, { minX: -BRIDGE_WALK_HALF_X, maxX: BRIDGE_WALK_HALF_X, minZ: -12, maxZ: 10 });
    }
    expect(p1.z).toBeLessThan(-1.5);
    expect(p1.jumpY).toBe(0);
    expect(computeFighterSkeleton3D(p1).head.y).toBeLessThan(0.5);

    // 2. Headshot backflip salto: flips upside-down mid-air (feet rise ABOVE head!) before crashing flat!
    const headVictim = createFighter({
      id: 'p1',
      name: 'NEO',
      x: 0,
      z: 2,
      facingZ: 1,
      color: '#00ff9c',
      glow: 'rgba(0,255,156,0.55)',
    });
    headVictim.alive = false;
    headVictim.deathHitZone = 'head';
    headVictim.jumpY = 0.08;
    headVictim.jumpVy = 6.1;
    headVictim.vz = -6.5;

    let sawUpsideDownSalto = false;
    for (let i = 0; i < 95; i++) {
      updateFighter(headVictim, 1 / 100, { minX: -BRIDGE_WALK_HALF_X, maxX: BRIDGE_WALK_HALF_X, minZ: -12, maxZ: 10 });
      const sk = computeFighterSkeleton3D(headVictim);
      if (sk.frontFoot.y > sk.head.y + 0.35) {
        sawUpsideDownSalto = true;
      }
    }
    expect(sawUpsideDownSalto).toBe(true);
    expect(headVictim.jumpY).toBe(0);
    expect(computeFighterSkeleton3D(headVictim).head.y).toBeLessThan(0.5);
  });

  it('twists shoulders & dodges center-line bullets sideways on Shift+D/A with tight anatomical hitboxes', () => {
    const f = createFighter({
      id: 'p1',
      name: 'NEO',
      x: 0,
      z: 0,
      facingZ: 1,
      color: '#00ff9c',
      glow: 'rgba(0,255,156,0.55)',
    });

    // Wide miss (0.28m beside head) must NOT hit the exact body-only hitbox!
    const wideBullet = createSpear3D({
      owner: 'p2',
      weapon: 'neon',
      pos: { x: 0.28, y: 1.7, z: 0 },
      facingZ: -1,
      yaw: 0,
      pitch: 0,
      power: 0.8,
      overcharged: false,
    });
    expect(testSpearHitsFighter3D(wideBullet, f)).toBeNull();

    // Direct shot onto the fighter's outstretched arm DOES register as an 'arms' hit!
    const skStanding = computeFighterSkeleton3D(f);
    const armBullet = createSpear3D({
      owner: 'p2',
      weapon: 'neon',
      pos: { x: skStanding.offHand.x, y: skStanding.offHand.y, z: skStanding.offHand.z },
      facingZ: -1,
      yaw: 0,
      pitch: 0,
      power: 0.8,
      overcharged: false,
    });
    expect(testSpearHitsFighter3D(armBullet, f)).toBe('arms');

    // Hold Shift + D -> feet stay planted, torso & head lean right (+X) and shoulders twist narrow!
    f.dodgeInput = true;
    f.moveRight = 1;
    for (let i = 0; i < 45; i++) updateFighter(f, 1 / 100);
    expect(f.sideLean).toBeGreaterThan(0.85);
    const sk = computeFighterSkeleton3D(f);
    expect(sk.head.x).toBeGreaterThan(0.5);
    expect(sk.shoulderCenter.x).toBeGreaterThan(0.4);
    expect(Math.abs(sk.leftShoulder.z - sk.rightShoulder.z)).toBeGreaterThan(0.35);

    // Center-chest bullet sailing along x=0 now misses the twisted body cleanly & triggers MATRIX DODGE!
    const centerBullet = createSpear3D({
      owner: 'p2',
      weapon: 'neon',
      pos: { x: 0, y: 1.35, z: 4 },
      facingZ: -1,
      yaw: 0,
      pitch: 0,
      power: 0.75,
      overcharged: false,
    });
    centerBullet.gravityScale = 0;

    let dodged = false;
    for (let i = 0; i < 40; i++) {
      stepSpear3D(centerBullet, 1 / 100, 0);
      expect(testSpearHitsFighter3D(centerBullet, f)).toBeNull();
      if (evaluateMatrixNearMiss3D(centerBullet, f)) dodged = true;
    }
    expect(dodged).toBe(true);
  });

  it('lets opposing bullets pass cleanly when offset 0.35m apart instead of clashing prematurely', () => {
    const p1Bullet = createSpear3D({
      owner: 'p1',
      weapon: 'neon',
      pos: { x: 0, y: 1.5, z: 10 },
      facingZ: 1,
      yaw: 0,
      pitch: 0,
      power: 0.9,
      overcharged: false,
    });
    const p2Bullet = createSpear3D({
      owner: 'p2',
      weapon: 'neon',
      pos: { x: 0.35, y: 1.5, z: 14 },
      facingZ: -1,
      yaw: 0,
      pitch: 0,
      power: 0.8,
      overcharged: false,
    });

    let clashed = false;
    for (let i = 0; i < 30; i++) {
      stepSpear3D(p1Bullet, 1 / 100, 0);
      stepSpear3D(p2Bullet, 1 / 100, 0);
      if (resolveSpearClash3D(p1Bullet, p2Bullet).occurred) {
        clashed = true;
        break;
      }
    }
    expect(clashed).toBe(false);
    expect(p1Bullet.active).toBe(true);
    expect(p2Bullet.active).toBe(true);
  });
});
