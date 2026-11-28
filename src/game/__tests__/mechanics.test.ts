import { describe, expect, it } from 'vitest';
import {
  createDuelOpponent,
  createEnemiesForWave,
  DIFFICULTY_CONFIG,
  getDuelDistance,
  getWaveDistance,
  getWaveEnemyCount,
  solveBallisticShot3D,
  updateEnemyAI3D,
} from '../ai';
import { BRIDGE_HALF_WIDTH, Camera } from '../camera';
import {
  applyFireCooldowns,
  canFighterFire,
  computeHitDamage,
  MAX_SPEARS,
  performKnifeSlash,
  pruneSpears,
  stepCombatPhysics,
} from '../combat';
import {
  BRIDGE_WALK_HALF_X,
  computeFighterHitboxes3D,
  computeFighterSkeleton3D,
  createFighter,
  CS_CROUCH_SPEED,
  CS_KNIFE_SPEED,
  CS_MAX_SPEED,
  getArenaZoneLines,
  getPlayerEyeSpawnPoint3D,
  getSpearSpawnPoint3D,
  GRENADE_MAX_CARRY,
  grantGrenades,
  grantRifleAmmo,
  PISTOL_MAG_SIZE,
  PISTOL_RELOAD_TIME,
  RIFLE_MAG_SIZE,
  startPistolReload,
  startWeaponReload,
  triggerFighterJump,
  updateFighter,
  WEAPON_EQUIP_TIME,
} from '../fighter';
import {
  COVER_FULL_HEIGHT,
  COVER_HALF_HEIGHT,
  createArenaMap,
  ENEMY_SPAWN_ZONE,
  isPointClearOfObstacles,
  pickDistributedBotSpawns,
  pickPlayerSpawn,
  PLAYER_SPAWN_ZONE,
} from '../maps';
import {
  createGrenade3D,
  createSpear3D,
  deflectSpear3D,
  evaluateJumpNearMiss3D,
  evaluateMatrixNearMiss3D,
  GRENADE_FUSE_SEC,
  hasLineOfSight3D,
  pointToSegment3DDistSq,
  raycastCrosshairTarget3D,
  resolveSpearClash3D,
  simulateGrenadeTrajectory3D,
  stepGrenade3D,
  stepSpear3D,
  testSpearHitsFighter3D,
  testSpearHitsPowerup3D,
  testSpearObstacle3D,
} from '../physics';
import { AK47_SPRAY_PATTERN, computeCS2ShotRecoil, decayFighterRecoil } from '../recoil';
import type { ObstacleEntity, PowerupEntity } from '../types';
import { createDefaultSave, deserializeSave, serializeSave } from '../weapons';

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
    expect(upright.head.y - matrix.head.y).toBeGreaterThan(0.9);
    expect(matrix.head.z).toBeLessThan(upright.head.z - 0.65);
  });

  it('dodges high 3D head shots while leaving planted legs vulnerable', () => {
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
    const headShot = createSpear3D({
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
    expect(testSpearHitsFighter3D(headShot, fighter)).toBe('head');

    fighter.leanProgress = 1;
    expect(testSpearHitsFighter3D(headShot, fighter)).toBeNull();

    const lowShot = createSpear3D({
      owner: 'p2',
      weapon: 'neon',
      pos: { x: 0, y: 0.25, z: 0 },
      facingZ: -1,
      yaw: 0,
      pitch: 0,
      power: 0.7,
      overcharged: false,
    });
    expect(testSpearHitsFighter3D(lowShot, fighter)).toBe('legs');
  });

  it('triggers MATRIX DODGE near-miss bonus ONLY for active non-deflected bullets', () => {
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

    let dodged = false;
    for (let i = 0; i < 40; i++) {
      stepSpear3D(spear, 1 / 100, 0);
      expect(testSpearHitsFighter3D(spear, fighter)).toBeNull();
      if (evaluateMatrixNearMiss3D(spear, fighter)) dodged = true;
    }
    expect(dodged).toBe(true);

    // Regression test: a deflected bullet must NEVER award a fake MATRIX DODGE!
    const deflected = createSpear3D({
      owner: 'p2',
      weapon: 'neon',
      pos: { x: 0, y: uprightHb.headCenter.y - 0.05, z: 1.5 },
      facingZ: -1,
      yaw: 0,
      pitch: 0,
      power: 0.75,
      overcharged: false,
    });
    deflected.wouldHitUpright.p1 = true;
    deflected.minLeaningDist.p1 = 0.4;
    deflectSpear3D(deflected, 1);
    expect(evaluateMatrixNearMiss3D(deflected, fighter)).toBe(false);
    expect(evaluateJumpNearMiss3D(deflected, fighter)).toBe(false);
  });

  it('drains stamina using realDt (fair ~1.55s Bullet-Time instead of 7s slow-mo cheese) and regenerates after release', () => {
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
    // Simulate 1.2 real seconds while game time is slowed to 0.16x!
    for (let i = 0; i < 72; i++) {
      updateFighter(fighter, (1 / 60) * 0.16, undefined, 1 / 60);
    }
    expect(fighter.leanProgress).toBeGreaterThan(0.85);
    expect(fighter.stamina).toBeLessThan(0.3);

    fighter.dodgeInput = false;
    for (let i = 0; i < 120; i++) updateFighter(fighter, 1 / 60, undefined, 1 / 60);
    expect(fighter.leanProgress).toBe(0);
    expect(fighter.stamina).toBeGreaterThan(0.9);
  });
});

describe('3D Mid-Air Clash, Swept Obstacles & Combat Integrity', () => {
  it('clashes two opposing high-speed 3D bullets mid-air without tunneling', () => {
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

  it('lets an Overcharged Heavy bullet perform a 3D Perfect Parry and keep flying', () => {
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

  it('tests obstacles with swept 3D AABB without inflated ghost Z walls', () => {
    const shield: ObstacleEntity = {
      id: 1,
      kind: 'shield',
      x: 0,
      y: 1.5,
      z: 10,
      baseX: 0,
      baseY: 1.5,
      width: 2.0,
      height: 1.5,
      depth: 0.4,
      hp: 2,
      maxHp: 2,
      moveAmpX: 0,
      moveAmpY: 0,
      moveSpeed: 0,
      phase: 0,
      alive: true,
      flashTimer: 0,
    };

    // Bullet 1.0m in front of the shield (z=9.0, prevZ=9.0 -> tip at ~9.52) must NOT trigger a ghost hit
    const farBullet = createSpear3D({
      owner: 'p1',
      weapon: 'neon',
      pos: { x: 0, y: 1.5, z: 8.8 },
      facingZ: 1,
      yaw: 0,
      pitch: 0,
      power: 0.9,
      overcharged: false,
    });
    expect(testSpearObstacle3D(farBullet, shield)).toBe('none');

    // High-speed swept bullet crossing z=10 in a single step must ALWAYS collide cleanly
    const fastBullet = createSpear3D({
      owner: 'p1',
      weapon: 'heavy',
      pos: { x: 0, y: 1.5, z: 9.5 },
      facingZ: 1,
      yaw: 0,
      pitch: 0,
      power: 1.0,
      overcharged: true,
    });
    stepSpear3D(fastBullet, 0.02, 0); // travels > 1.1m across the 0.4m shield!
    expect(testSpearObstacle3D(fastBullet, shield)).toBe('shield_break');
    expect(shield.alive).toBe(false);
  });

  it('evicts deflected/stuck debris before active bullets when pruning MAX_SPEARS', () => {
    const spears = [];
    for (let i = 0; i < MAX_SPEARS; i++) {
      spears.push(
        createSpear3D({
          owner: 'p2',
          weapon: 'neon',
          pos: { x: 0, y: 1.5, z: 10 + i * 0.1 },
          facingZ: -1,
          yaw: 0,
          pitch: 0,
          power: 0.7,
          overcharged: false,
        })
      );
    }
    // Mark index 10 & 11 as deflected debris, then push 2 new live bullets
    deflectSpear3D(spears[10], 1);
    deflectSpear3D(spears[11], -1);
    const oldestActiveId = spears[0].id;
    spears.push(
      createSpear3D({ owner: 'p1', weapon: 'neon', pos: { x: 0, y: 1.5, z: 2 }, facingZ: 1, yaw: 0, pitch: 0, power: 0.9, overcharged: false }),
      createSpear3D({ owner: 'p1', weapon: 'neon', pos: { x: 0, y: 1.5, z: 3 }, facingZ: 1, yaw: 0, pitch: 0, power: 0.9, overcharged: false })
    );

    pruneSpears(spears, 40);
    expect(spears.length).toBe(MAX_SPEARS);
    expect(spears.some((s) => s.id === oldestActiveId)).toBe(true);
    expect(spears.some((s) => s.deflected)).toBe(false);
  });

  it('prevents Matrix-tap fire-rate exploit via realFireCooldown floor', () => {
    const p1 = createFighter({
      id: 'p1',
      name: 'NEO',
      x: 0,
      z: 0,
      facingZ: 1,
      color: '#00ff9c',
      glow: 'rgba(0,255,156,0.55)',
    });

    // Fire during Matrix slow-mo, then immediately release Shift (timeScale = 1.0)
    applyFireCooldowns(p1, 'neon', true, 0.42);
    expect(canFighterFire(p1)).toBe(false);

    // After 0.10 real seconds, game throwCooldown (0.065s) has already expired,
    // but realFireCooldown (0.24s) MUST still block rapid-fire cheese!
    for (let i = 0; i < 10; i++) updateFighter(p1, 0.01, undefined, 0.01);
    expect(p1.throwCooldown).toBe(0);
    expect(canFighterFire(p1)).toBe(false);

    // After another 0.16 real seconds (total 0.26s > 0.24s), player can fire again
    for (let i = 0; i < 16; i++) updateFighter(p1, 0.01, undefined, 0.01);
    expect(canFighterFire(p1)).toBe(true);
  });
});

describe('3D Aiming, Raycast Parity & Near-Plane Clipping', () => {
  it('flies straight without gravity drop and hits distant 46m target dead-center', () => {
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
      const d = Math.sqrt(
        pointToSegment3DDistSq(
          target,
          { x: bullet.prevX, y: bullet.prevY, z: bullet.prevZ },
          { x: bullet.x, y: bullet.y, z: bullet.z }
        )
      );
      if (d < minDist) minDist = d;
    }
    expect(minDist).toBeLessThan(0.1);
  });

  it('raycasts crosshair onto incoming bullets and obstacles accurately (zero close-range parallax)', () => {
    const incoming = createSpear3D({
      owner: 'p2',
      weapon: 'neon',
      pos: { x: 0, y: 1.66, z: 8 },
      facingZ: -1,
      yaw: 0,
      pitch: 0,
      power: 0.7,
      overcharged: false,
    });
    const enemy = createEnemiesForWave(1, 34, 'medium')[0];

    const hit = raycastCrosshairTarget3D({
      origin: { x: 0, y: 1.66, z: 0.12 },
      dir: { x: 0, y: 0, z: 1 },
      maxDist: 60,
      enemies: [enemy],
      obstacles: [],
      spears: [incoming],
      defaultZ: 34,
    });

    expect(hit.kind).toBe('bullet');
    expect(hit.point.z).toBeCloseTo(8, 2);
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
    p1.lookYaw = Math.atan2(targetPoint.x - p1.x, targetPoint.z - p1.z);
    p1.lookPitch = Math.atan2(targetPoint.y - 1.66, Math.hypot(targetPoint.x - p1.x, targetPoint.z - p1.z));

    const camState = camSys.buildOverShoulder(p1, vp, 0);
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
      const d = Math.sqrt(
        pointToSegment3DDistSq(
          targetPoint,
          { x: bullet.prevX, y: bullet.prevY, z: bullet.prevZ },
          { x: bullet.x, y: bullet.y, z: bullet.z }
        )
      );
      if (d < minDist) minDist = d;
    }
    expect(minDist).toBeLessThan(0.1);
  });

  it('clips 3D bridge polygon cleanly against near plane across extreme mouselook angles', () => {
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
      { x: -BRIDGE_HALF_WIDTH, y: 0, z: -4 },
      { x: -BRIDGE_HALF_WIDTH, y: 0, z: 66 },
      { x: BRIDGE_HALF_WIDTH, y: 0, z: 66 },
      { x: BRIDGE_HALF_WIDTH, y: 0, z: -4 },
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

describe('CS2 Movement, Jump/Crouch, Ragdoll Bounds & Save Validation', () => {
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

  it('jumps cleanly over low 3D leg shots and triggers JUMP DODGE', () => {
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

    let jumpDodged = false;
    for (let i = 0; i < 35; i++) {
      stepSpear3D(lowSpear, 1 / 100, 0);
      expect(testSpearHitsFighter3D(lowSpear, fighter)).toBeNull();
      if (evaluateJumpNearMiss3D(lowSpear, fighter)) jumpDodged = true;
    }
    expect(jumpDodged).toBe(true);
  });

  it('moves camera-relatively, caps crouch speed, and clamps dead fighter Z inside bridge bounds', () => {
    const f = createFighter({
      id: 'p1',
      name: 'NEO',
      x: 0,
      z: 0,
      facingZ: 1,
      color: '#00ff9c',
      glow: 'rgba(0,255,156,0.55)',
    });

    f.moveForward = 1;
    f.moveRight = 1;
    for (let i = 0; i < 60; i++) updateFighter(f, 1 / 100);
    expect(Math.hypot(f.vx, f.vz)).toBeLessThanOrEqual(CS_MAX_SPEED + 0.05);

    f.crouchInput = true;
    f.moveForward = 0;
    f.moveRight = 1;
    for (let i = 0; i < 80; i++) updateFighter(f, 1 / 100);
    expect(Math.hypot(f.vx, f.vz)).toBeLessThanOrEqual(CS_CROUCH_SPEED + 0.05);

    // Dead knockback Z clamping regression test
    f.alive = false;
    f.deathHitZone = 'torso';
    f.z = -1.5;
    f.vz = -12;
    const bounds = { minX: -BRIDGE_WALK_HALF_X, maxX: BRIDGE_WALK_HALF_X, minZ: -2.0, maxZ: 8.0 };
    for (let i = 0; i < 120; i++) updateFighter(f, 1 / 100, bounds);
    expect(f.z).toBeGreaterThanOrEqual(bounds.minZ - 1.5);
  });

  it('sanitizes malformed SaveData (NaN, Infinity, floats, unowned equippedSkin)', () => {
    const malformed = JSON.stringify({
      bestScore: -50,
      bestWave: 0,
      coins: Number.POSITIVE_INFINITY,
      ammo: { triple: 3.9, heavy: -4, emp: null },
      unlockedSkins: ['matrix', 'hacked_skin'],
      equippedSkin: 'phantom', // NOT unlocked!
      difficulty: 'ultra',
      mouseSensitivity: 99,
      masterVolume: -5,
    });

    const restored = deserializeSave(malformed);
    expect(restored.bestScore).toBe(0);
    expect(restored.bestWave).toBe(1);
    expect(restored.coins).toBe(createDefaultSave().coins);
    expect(restored.ammo.triple).toBe(3);
    expect(restored.ammo.heavy).toBe(0);
    expect(restored.unlockedSkins).toEqual(['matrix']);
    expect(restored.equippedSkin).toBe('matrix');
    expect(restored.difficulty).toBe('medium');
    expect(restored.mouseSensitivity).toBe(2.5);
    expect(restored.masterVolume).toBe(0);

    const valid = createDefaultSave();
    valid.difficulty = 'hard';
    valid.mouseSensitivity = 1.45;
    valid.masterVolume = 0.6;
    const roundtrip = deserializeSave(serializeSave(valid));
    expect(roundtrip.difficulty).toBe('hard');
    expect(roundtrip.mouseSensitivity).toBe(1.45);
    expect(roundtrip.masterVolume).toBe(0.6);
  });
});

describe('Squad Waves, 1v1 Arena Duel AI & Zone Boundaries', () => {
  it('scales squad counts cleanly from 1v1 up to 1v6 and spawns valid 1v1 Arena Duel opponents', () => {
    expect(getWaveEnemyCount(1)).toBe(1);
    expect(getWaveEnemyCount(6)).toBe(6);
    expect(getWaveEnemyCount(9)).toBe(6);

    const { p1MaxZ, p2MinZ } = getArenaZoneLines(24);
    expect(p2MinZ - p1MaxZ).toBeGreaterThanOrEqual(7.8);

    const r1 = createDuelOpponent(1, 26, 'medium');
    const r3 = createDuelOpponent(3, 22, 'hard');
    expect(r1.aiCanDodge).toBe(true);
    expect(r3.isBoss).toBe(true);
    expect(r3.maxHp).toBeGreaterThan(r1.maxHp);

    expect(DIFFICULTY_CONFIG.easy.baseDelay).toBeGreaterThan(DIFFICULTY_CONFIG.hard.baseDelay);

    const p1 = createFighter({
      id: 'p1',
      name: 'NEO',
      x: 0,
      z: 0,
      facingZ: 1,
      color: '#00ff9c',
      glow: 'rgba(0,255,156,0.55)',
    });
    r1.aiThinkTimer = 0.01;
    const shot = updateEnemyAI3D({ ai: r1, player: p1, spears: [], windAccelX: 0, wave: 3, dt: 0.02, difficulty: 'medium' });
    expect(shot).not.toBeNull();
  });

  it('lets player bullets shoot down enemy-zone supply drops (ignoring bot shots) and activates 10s Minigun rapid fire', () => {
    const crate: PowerupEntity = {
      id: 1,
      kind: 'minigun',
      x: 0,
      y: 2.4,
      z: 18,
      baseX: 0,
      baseY: 2.4,
      radius: 0.65,
      driftAmpX: 1.5,
      driftSpeed: 1,
      phase: 0,
      life: 14,
      maxLife: 14,
      alive: true,
    };

    // Enemy bullet passing right through crate must NOT trigger/steal it
    const botBullet = createSpear3D({
      owner: 'p2',
      weapon: 'neon',
      pos: { x: 0, y: 2.4, z: 18 },
      facingZ: -1,
      yaw: 0,
      pitch: 0,
      power: 0.7,
      overcharged: false,
    });
    expect(testSpearHitsPowerup3D(botBullet, crate)).toBe(false);

    // Player crosshair ray locks directly onto floating supply crate
    const rayHit = raycastCrosshairTarget3D({
      origin: { x: 0, y: 2.4, z: 0 },
      dir: { x: 0, y: 0, z: 1 },
      maxDist: 50,
      enemies: [],
      obstacles: [],
      spears: [],
      powerups: [crate],
      defaultZ: 26,
    });
    expect(rayHit.kind).toBe('powerup');

    // Player bullet hits the floating crate cleanly
    const p1Bullet = createSpear3D({
      owner: 'p1',
      weapon: 'neon',
      pos: { x: 0, y: 2.4, z: 17.6 },
      facingZ: 1,
      yaw: 0,
      pitch: 0,
      power: 0.9,
      overcharged: false,
    });
    stepSpear3D(p1Bullet, 0.02, 0);
    expect(testSpearHitsPowerup3D(p1Bullet, crate)).toBe(true);

    // 10s Minigun overdrive drops fire cooldown to ~0.075s and decays on realDt
    const p1 = createFighter({
      id: 'p1',
      name: 'NEO',
      x: 0,
      z: 0,
      facingZ: 1,
      color: '#00ff9c',
      glow: 'rgba(0,255,156,0.55)',
    });
    p1.minigunTimer = 10.0;
    applyFireCooldowns(p1, 'neon', false, 0.42);
    expect(p1.throwCooldown).toBeLessThanOrEqual(0.08);
    expect(p1.realFireCooldown).toBeLessThanOrEqual(0.08);

    // After 0.08s player can already fire next rapid round
    for (let i = 0; i < 8; i++) updateFighter(p1, 0.01, undefined, 0.01);
    expect(canFighterFire(p1)).toBe(true);
    expect(p1.minigunTimer).toBeLessThan(10.0);
  });

  it('follows authentic CS2 AK-47 T-shape spray pattern on continuous fire, tightens on crouch, and resets cleanly', () => {
    const p1 = createFighter({
      id: 'p1',
      name: 'NEO',
      x: 0,
      z: 0,
      facingZ: 1,
      color: '#00ff9c',
      glow: 'rgba(0,255,156,0.55)',
    });
    const zeroRng = () => 0.5; // deterministic zero random spread

    // Shot 1 (1-tap): pinpoint 0 offset!
    const s1 = computeCS2ShotRecoil(p1, 'neon', false, zeroRng);
    expect(s1.bulletYawOffset).toBe(0);
    expect(s1.bulletPitchOffset).toBe(0);

    // Continuous spray climbs UP (shots 2..8), sweeps LEFT (shots 9..12), then sweeps RIGHT (shots 15..20)
    const patternShots: { yaw: number; pitch: number }[] = [];
    for (let i = 0; i < AK47_SPRAY_PATTERN.length; i++) {
      p1.sprayIndex = i;
      const res = computeCS2ShotRecoil(p1, 'neon', false, zeroRng);
      patternShots.push({ yaw: res.bulletYawOffset, pitch: res.bulletPitchOffset });
    }
    expect(patternShots[6].pitch).toBeGreaterThan(patternShots[2].pitch); // Vertical climb
    expect(patternShots[11].yaw).toBeLessThan(-0.045); // Left wing of T
    expect(patternShots[19].yaw).toBeGreaterThan(0.045); // Right wing of T

    // Crouch-spraying tightens recoil amplitude vs standing
    p1.sprayIndex = 11;
    const standing = computeCS2ShotRecoil(p1, 'neon', false, zeroRng);
    p1.crouchProgress = 1;
    const crouched = computeCS2ShotRecoil(p1, 'neon', false, zeroRng);
    expect(Math.abs(crouched.bulletYawOffset)).toBeLessThan(Math.abs(standing.bulletYawOffset));
    expect(crouched.bulletPitchOffset).toBeLessThan(standing.bulletPitchOffset);

    // Releasing fire smoothly recovers camera viewpunch and resets sprayIndex back to 0
    p1.sprayIndex = 12;
    p1.sprayDecayTimer = 0.25;
    p1.recoilPitch = 0.04;
    p1.recoilYaw = -0.025;
    for (let i = 0; i < 90; i++) decayFighterRecoil(p1, 0.01);
    expect(p1.sprayIndex).toBe(0);
    expect(p1.recoilPitch).toBe(0);
    expect(p1.recoilYaw).toBe(0);
  });

  it('enforces 2x wider zone separation, longer arena range, 2x faster velocity, and lethal CS2-style headshot damage', () => {
    // Wave & duel distances >= 52m with 2x wider neutral zone gap (>= 35m between green & pink lines)
    for (let w = 1; w <= 10; w++) {
      const dist = getWaveDistance(w);
      expect(dist).toBeGreaterThanOrEqual(52);
      const { p1MaxZ, p2MinZ } = getArenaZoneLines(dist);
      expect(p2MinZ - p1MaxZ).toBeGreaterThanOrEqual(35);
    }
    for (let r = 1; r <= 3; r++) {
      const dist = getDuelDistance(r);
      expect(dist).toBeGreaterThanOrEqual(54);
      const { p1MaxZ, p2MinZ } = getArenaZoneLines(dist);
      expect(p2MinZ - p1MaxZ).toBeGreaterThanOrEqual(36);
    }

    // Player pulse round at standard power 0.9 travels > 600 m/s (~621 m/s Pistol, ~671 m/s AK-47!)
    const fastRound = createSpear3D({
      owner: 'p1',
      weapon: 'neon',
      pos: { x: 0, y: 1.6, z: 0 },
      facingZ: 1,
      yaw: 0,
      pitch: 0,
      power: 0.9,
      overcharged: false,
    });
    expect(Math.hypot(fastRound.vx, fastRound.vy, fastRound.vz)).toBeGreaterThan(600);

    // Lethal headshot damage on bots (unhelmeted > 3x body, helmet crack still beats body!)
    const body = computeHitDamage({
      baseDamage: 22,
      zone: 'torso',
      weapon: 'neon',
      targetId: 'p2',
      targetHelmetHp: 0,
      targetLeanProgress: 0,
    });
    const helmetCrack = computeHitDamage({
      baseDamage: 22,
      zone: 'head',
      weapon: 'neon',
      targetId: 'p2',
      targetHelmetHp: 1,
      targetLeanProgress: 0,
    });
    const headshot = computeHitDamage({
      baseDamage: 22,
      zone: 'head',
      weapon: 'neon',
      targetId: 'p2',
      targetHelmetHp: 0,
      targetLeanProgress: 0,
    });
    expect(helmetCrack.crackedHelmet).toBe(true);
    expect(helmetCrack.damage).toBeGreaterThan(body.damage);
    expect(headshot.isLethalHeadshot).toBe(true);
    expect(headshot.damage).toBeGreaterThanOrEqual(body.damage * 3);
  });
});

describe('Wide 360° CS2 Arena, Auto-Spawn, Cover Peek & Thickness Wallbang', () => {
  it('scatters 6 bots far apart (>= 28m) across multiple sectors on all 3 CS2 maps without wall overlaps', () => {
    for (let mapIdx = 0; mapIdx < 3; mapIdx++) {
      const map = createArenaMap(mapIdx, 1, true);
      expect(map.obstacles.length).toBeGreaterThanOrEqual(8);

      const p1Spawn = pickPlayerSpawn(map.obstacles, () => 0.25);
      expect(isPointClearOfObstacles(p1Spawn.x, p1Spawn.z, map.obstacles, 1.5)).toBe(true);

      const botSpawns = pickDistributedBotSpawns(6, p1Spawn, map.obstacles, () => 0.4);
      expect(botSpawns.length).toBe(6);
      for (const b of botSpawns) {
        expect(isPointClearOfObstacles(b.x, b.z, map.obstacles, 1.5)).toBe(true);
        expect(Math.hypot(b.x - p1Spawn.x, b.z - p1Spawn.z)).toBeGreaterThanOrEqual(27.5);
      }
    }
  });

  it('supports full 360° shooting (East +X, West -X, Behind -Z) without yaw clamp', () => {
    const camSys = new Camera();
    const spawn = { x: 0, y: 1.62, z: 0 };
    const targets = [
      { x: 25, y: 1.62, z: 0 }, // +90° East
      { x: -25, y: 1.62, z: 0 }, // -90° West
      { x: 0, y: 1.62, z: -25 }, // 180° Behind
    ];

    for (const target of targets) {
      const { yaw, pitch } = camSys.aimAnglesFromSpawnToTarget(spawn, target, 1);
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
      for (let i = 0; i < 40; i++) {
        stepSpear3D(bullet, 1 / 100, 0);
        const d = Math.sqrt(
          pointToSegment3DDistSq(
            target,
            { x: bullet.prevX, y: bullet.prevY, z: bullet.prevZ },
            { x: bullet.x, y: bullet.y, z: bullet.z }
          )
        );
        if (d < minDist) minDist = d;
      }
      expect(minDist).toBeLessThan(0.15);
    }
  });

  it('protects crouched head 100% behind 1.46m cover_half while standing eye-spawn clears over top cleanly', () => {
    const p1 = createFighter({
      id: 'p1',
      name: 'NEO',
      x: 0,
      z: 0,
      facingZ: 1,
      color: '#00ff9c',
      glow: 'rgba(0,255,156,0.55)',
    });

    // Standing eye-origin clears 1.46m half-cover cleanly
    const standEye = getPlayerEyeSpawnPoint3D(p1);
    expect(standEye.y).toBeGreaterThan(COVER_HALF_HEIGHT + 0.1);

    // Crouching puts head hitbox top completely below 1.46m cover_half!
    p1.crouchProgress = 1;
    const crouchHb = computeFighterHitboxes3D(p1);
    expect(crouchHb.headCenter.y + crouchHb.headRadius).toBeLessThan(COVER_HALF_HEIGHT);
  });

  it('applies CS2 thickness-based wallbang attenuation (thin crate wallbangs, thick concrete stops pistol, Magnum punches through)', () => {
    const thinCrate: ObstacleEntity = {
      id: 50,
      kind: 'cover_half',
      x: 0,
      y: COVER_HALF_HEIGHT * 0.5,
      z: 10,
      baseX: 0,
      baseY: COVER_HALF_HEIGHT * 0.5,
      width: 3.6,
      height: COVER_HALF_HEIGHT,
      depth: 0.78,
      hp: 99999,
      maxHp: 99999,
      indestructible: true,
      moveAmpX: 0,
      moveAmpY: 0,
      moveSpeed: 0,
      phase: 0,
      alive: true,
      flashTimer: 0,
    };
    const thickPillar: ObstacleEntity = {
      ...thinCrate,
      id: 51,
      kind: 'cover_full',
      y: COVER_FULL_HEIGHT * 0.5,
      height: COVER_FULL_HEIGHT,
      depth: 1.45,
    };

    // Pulse Pistol (1.25m pen) wallbangs straight through 0.78m crate with reduced residual damage
    const pistolCrate = createSpear3D({
      owner: 'p1',
      weapon: 'neon',
      pos: { x: 0, y: 0.9, z: 8.5 },
      facingZ: 1,
      yaw: 0,
      pitch: 0,
      power: 0.9,
      overcharged: false,
    });
    const origDmg = pistolCrate.damage;
    stepSpear3D(pistolCrate, 0.01, 0);
    expect(testSpearObstacle3D(pistolCrate, thinCrate)).toBe('cover_wallbang');
    expect(pistolCrate.active).toBe(true);
    expect(pistolCrate.wallbanged).toBe(true);
    expect(pistolCrate.damage).toBeLessThan(origDmg);
    expect(pistolCrate.damage).toBeGreaterThan(0);

    // Same Pulse Pistol is 100% STOPPED by 1.45m heavy concrete pillar!
    const pistolPillar = createSpear3D({
      owner: 'p1',
      weapon: 'neon',
      pos: { x: 0, y: 1.4, z: 8.5 },
      facingZ: 1,
      yaw: 0,
      pitch: 0,
      power: 0.9,
      overcharged: false,
    });
    stepSpear3D(pistolPillar, 0.01, 0);
    expect(testSpearObstacle3D(pistolPillar, thickPillar)).toBe('cover_block');
    expect(pistolPillar.active).toBe(false);

    // Heavy Magnum (2.15m pen) punches through 1.45m heavy concrete pillar with reduced damage!
    const magnumPillar = createSpear3D({
      owner: 'p1',
      weapon: 'heavy',
      pos: { x: 0, y: 1.4, z: 8.5 },
      facingZ: 1,
      yaw: 0,
      pitch: 0,
      power: 0.9,
      overcharged: false,
    });
    const magOrig = magnumPillar.damage;
    stepSpear3D(magnumPillar, 0.01, 0);
    expect(testSpearObstacle3D(magnumPillar, thickPillar)).toBe('cover_wallbang');
    expect(magnumPillar.active).toBe(true);
    expect(magnumPillar.damage).toBeLessThan(magOrig);
    expect(magnumPillar.damage).toBeGreaterThan(0);
  });

  it('orders swept combat hits by exact distance t (wall behind fighter never steals hit) and blocks AI LOS behind cover', () => {
    const p1 = createFighter({
      id: 'p1',
      name: 'NEO',
      x: 0,
      z: 0,
      facingZ: 1,
      color: '#00ff9c',
      glow: 'rgba(0,255,156,0.55)',
    });
    const bot = createFighter({
      id: 'p2',
      name: 'SENTINEL',
      x: 0,
      z: 20,
      facingZ: -1,
      color: '#ff2e88',
      glow: 'rgba(255,46,136,0.55)',
    });
    const thickWallBehindBot: ObstacleEntity = {
      id: 60,
      kind: 'cover_full',
      x: 0,
      y: COVER_FULL_HEIGHT * 0.5,
      z: 22.0, // 2m BEHIND bot (within one 4.76m swept tick!)
      baseX: 0,
      baseY: COVER_FULL_HEIGHT * 0.5,
      width: 4.0,
      height: COVER_FULL_HEIGHT,
      depth: 1.5,
      hp: 99999,
      maxHp: 99999,
      indestructible: true,
      moveAmpX: 0,
      moveAmpY: 0,
      moveSpeed: 0,
      phase: 0,
      alive: true,
      flashTimer: 0,
    };

    const bullet = createSpear3D({
      owner: 'p1',
      weapon: 'neon',
      pos: { x: 0, y: 1.4, z: 18.8 },
      facingZ: 1,
      yaw: 0,
      pitch: 0,
      power: 0.9,
      overcharged: false,
    });

    let fighterHit = false;
    stepCombatPhysics({
      dt: 0.01,
      arenaDistance: 32,
      p1,
      enemies: [bot],
      spears: [bullet],
      obstacles: [thickWallBehindBot],
      cb: {
        onClash: () => {},
        onObstacleShieldBlock: () => {},
        onObstacleShieldBreak: () => {},
        onBarrelExplode: () => {},
        onFighterHit: (s) => {
          fighterHit = true;
          s.active = false;
        },
        onMatrixDodge: () => {},
        onJumpDodge: () => {},
      },
    });
    expect(fighterHit).toBe(true);

    // Now move thick wall IN FRONT of bot (between p1 and bot): LOS is blocked so AI does not fire blindly into concrete!
    thickWallBehindBot.z = 10;
    expect(hasLineOfSight3D({ x: 0, y: 1.5, z: 0 }, { x: 0, y: 1.5, z: 20 }, [thickWallBehindBot])).toBe(false);
    bot.aiThinkTimer = 0;
    const blindShot = updateEnemyAI3D({
      ai: bot,
      player: p1,
      spears: [],
      obstacles: [thickWallBehindBot],
      windAccelX: 0,
      wave: 2,
      dt: 0.02,
      difficulty: 'medium',
    });
    expect(blindShot).toBeNull();
  });

  it('enforces a 12-round default pistol magazine with infinite reserve and real-time reload', () => {
    const p1 = createFighter({
      id: 'p1',
      name: 'NEO',
      x: 0,
      z: 0,
      facingZ: 1,
      color: '#00ff9c',
      glow: 'rgba(0,255,156,0.55)',
    });

    expect(p1.magCapacity).toBe(12);
    expect(p1.magAmmo).toBe(PISTOL_MAG_SIZE);
    expect(startPistolReload(p1)).toBe(false); // already full!

    // Fire 12 rounds -> empty magazine blocks firing until reload completes
    p1.magAmmo = 0;
    expect(canFighterFire(p1)).toBe(false);

    expect(startPistolReload(p1)).toBe(true);
    expect(p1.reloadTimer).toBeCloseTo(PISTOL_RELOAD_TIME, 3);
    expect(canFighterFire(p1)).toBe(false);

    // Reload ticks on realDt even under 0.16x Matrix Bullet-Time!
    let completed = false;
    const steps = Math.ceil(PISTOL_RELOAD_TIME / 0.02) + 2;
    for (let i = 0; i < steps; i++) {
      const res = updateFighter(p1, 0.02 * 0.16, undefined, 0.02);
      if (res.reloaded) completed = true;
    }
    expect(completed).toBe(true);
    expect(p1.magAmmo).toBe(12);
    expect(p1.reloadTimer).toBe(0);
    expect(canFighterFire(p1)).toBe(true);
  });

  it('spawns player & bots in dedicated CS2 Team Spawn Zones and supports [1] AK-47 Drop Ammo + [3] CS2 Knife LMB/RMB Backstab', () => {
    const map = createArenaMap(0, 1, true);
    const p1Spawn = pickPlayerSpawn(map.obstacles, () => 0.1);
    expect(p1Spawn.z).toBeGreaterThanOrEqual(PLAYER_SPAWN_ZONE.minZ);
    expect(p1Spawn.z).toBeLessThanOrEqual(PLAYER_SPAWN_ZONE.maxZ);

    const botSpawns = pickDistributedBotSpawns(6, p1Spawn, map.obstacles, () => 0.2);
    expect(botSpawns.length).toBe(6);
    for (const b of botSpawns) {
      expect(b.z).toBeGreaterThanOrEqual(ENEMY_SPAWN_ZONE.minZ);
      expect(b.z).toBeLessThanOrEqual(ENEMY_SPAWN_ZONE.maxZ);
    }

    // Slot 1 AK-47 starts completely empty (0/0), cannot fire until Supply Drop grants +30 rounds!
    const p1 = createFighter({
      id: 'p1',
      name: 'NEO',
      x: 0,
      z: 0,
      facingZ: 1,
      color: '#00ff9c',
      glow: 'rgba(0,255,156,0.55)',
    });
    expect(p1.rifleMag).toBe(0);
    expect(p1.rifleReserve).toBe(0);
    p1.selectedWeapon = 'rifle';
    expect(canFighterFire(p1)).toBe(false);

    // Shooting a Supply Drop loads 30 rounds straight into AK-47 mag; second drop adds +30 reserve!
    const drop1 = grantRifleAmmo(p1, RIFLE_MAG_SIZE);
    expect(drop1.loadedNow).toBe(30);
    expect(p1.rifleMag).toBe(30);
    expect(canFighterFire(p1)).toBe(true);

    grantRifleAmmo(p1, 30);
    expect(p1.rifleReserve).toBe(30);
    p1.rifleMag = 10;
    expect(startWeaponReload(p1)).toBe(true);
    for (let i = 0; i < 95; i++) updateFighter(p1, 0.02, undefined, 0.02);
    expect(p1.rifleMag).toBe(30);
    expect(p1.rifleReserve).toBe(10);

    // Slot 3 CS2 Knife grants +22% run speed & distinguishes LMB Slash (50) vs RMB Heavy Stab (95 / 260 Backstab!)
    p1.selectedWeapon = 'knife';
    p1.moveForward = 1;
    for (let i = 0; i < 60; i++) updateFighter(p1, 1 / 100);
    expect(Math.hypot(p1.vx, p1.vz)).toBeGreaterThan(CS_MAX_SPEED + 0.5);
    expect(Math.hypot(p1.vx, p1.vz)).toBeLessThanOrEqual(CS_KNIFE_SPEED + 0.05);

    const bot = createFighter({
      id: 'p2',
      name: 'SENTINEL',
      x: p1.x,
      z: p1.z + 2.1,
      facingZ: -1,
      color: '#ff2e88',
      glow: 'rgba(255,46,136,0.55)',
    });
    // Facing each other (front attack)
    bot.bodyYaw = Math.PI;
    const frontSlash = performKnifeSlash({ attacker: p1, enemies: [bot], obstacles: [], powerups: [], mode: 'slash' });
    const frontStab = performKnifeSlash({ attacker: p1, enemies: [bot], obstacles: [], powerups: [], mode: 'stab' });
    expect(frontSlash.hitEnemy).toBe(bot);
    expect(frontSlash.backstab).toBe(false);
    expect(frontSlash.damage).toBe(50);
    expect(frontStab.damage).toBe(95);

    // Enemy turned away (backstab!) -> RMB deals instant-kill 260 damage!
    bot.bodyYaw = 0;
    const backStab = performKnifeSlash({ attacker: p1, enemies: [bot], obstacles: [], powerups: [], mode: 'stab' });
    expect(backStab.backstab).toBe(true);
    expect(backStab.damage).toBe(260);

    // CS2 weapon deploy / Karambit spin animation ticks cleanly on realDt and unlocks fire smoothly
    p1.equipDuration = WEAPON_EQUIP_TIME.knife;
    p1.equipTimer = WEAPON_EQUIP_TIME.knife;
    expect(canFighterFire(p1)).toBe(false);
    for (let i = 0; i < 20; i++) updateFighter(p1, 0.02 * 0.16, undefined, 0.02);
    expect(p1.equipTimer).toBeLessThan(0.14);
    expect(canFighterFire(p1)).toBe(true);
  });

  it('supports Slot [4] HE Frag Grenades earned from drops, LMB long vs RMB short toss, 3D wall/floor ricochets & fuse detonation', () => {
    const p1 = createFighter({
      id: 'p1',
      name: 'NEO',
      x: 0,
      z: 0,
      facingZ: 1,
      color: '#00ff9c',
      glow: 'rgba(0,255,156,0.55)',
    });

    // Starts with 0 grenades: cannot throw on Slot 4 until shooting an HE GRENADE +2 drop
    expect(p1.grenadeCount).toBe(0);
    p1.selectedWeapon = 'grenade';
    expect(canFighterFire(p1)).toBe(false);

    // Claiming two drops grants +2 then caps cleanly at GRENADE_MAX_CARRY (3)
    expect(grantGrenades(p1, 2)).toBe(2);
    expect(p1.grenadeCount).toBe(2);
    expect(canFighterFire(p1)).toBe(true);
    expect(grantGrenades(p1, 2)).toBe(GRENADE_MAX_CARRY - 2);
    expect(p1.grenadeCount).toBe(GRENADE_MAX_CARRY);

    // LMB long overhand > LMB+RMB medium > RMB short underhand toss!
    const longG = createGrenade3D({
      owner: 'p1',
      pos: { x: 0, y: 1.6, z: 0 },
      facingZ: 1,
      yaw: 0,
      pitch: 0,
      throwMode: 'long',
    });
    const medG = createGrenade3D({
      owner: 'p1',
      pos: { x: 0, y: 1.6, z: 0 },
      facingZ: 1,
      yaw: 0,
      pitch: 0,
      throwMode: 'medium',
    });
    const shortG = createGrenade3D({
      owner: 'p1',
      pos: { x: 0, y: 1.6, z: 0 },
      facingZ: 1,
      yaw: 0,
      pitch: 0,
      throwMode: 'short',
    });
    const vLong = Math.hypot(longG.vx, longG.vy, longG.vz);
    const vMed = Math.hypot(medG.vx, medG.vy, medG.vz);
    const vShort = Math.hypot(shortG.vx, shortG.vy, shortG.vz);
    expect(vLong).toBeGreaterThan(vMed);
    expect(vMed).toBeGreaterThan(vShort);
    expect(vLong).toBeGreaterThan(vShort * 1.8);

    // Pin-pull hold timer ticks smoothly on realDt while holding before release
    p1.grenadePinPulled = true;
    for (let i = 0; i < 12; i++) updateFighter(p1, 0.02 * 0.16, undefined, 0.02);
    expect(p1.grenadeHoldTime).toBeGreaterThan(0.22);
    p1.grenadePinPulled = false;
    updateFighter(p1, 0.01, undefined, 0.01);
    expect(p1.grenadeHoldTime).toBe(0);

    // Throws directly into a solid concrete cover wall -> bounces backward (-vz) and detonates at 1.65s fuse!
    const wall: ObstacleEntity = {
      id: 90,
      kind: 'cover_full',
      x: 0,
      y: COVER_FULL_HEIGHT * 0.5,
      z: 4.0,
      baseX: 0,
      baseY: COVER_FULL_HEIGHT * 0.5,
      width: 5.0,
      height: COVER_FULL_HEIGHT,
      depth: 1.0,
      hp: 99999,
      maxHp: 99999,
      indestructible: true,
      moveAmpX: 0,
      moveAmpY: 0,
      moveSpeed: 0,
      phase: 0,
      alive: true,
      flashTimer: 0,
    };

    // Live 3D trajectory preview predicts the exact wall ricochet point before mouse release!
    const preview = simulateGrenadeTrajectory3D(
      { pos: { x: 0, y: 1.6, z: 0 }, yaw: 0, pitch: 0, throwMode: 'long' },
      [wall]
    );
    expect(preview.points.length).toBeGreaterThan(8);
    expect(preview.bouncePoint).not.toBeNull();
    expect(preview.bouncePoint!.z).toBeLessThan(wall.z);

    let bouncedOffWall = false;
    let exploded = false;
    const totalSteps = Math.ceil(GRENADE_FUSE_SEC / 0.01) + 5;
    for (let i = 0; i < totalSteps; i++) {
      const res = stepGrenade3D(longG, 0.01, [wall]);
      if (res.bounced && longG.vz < 0) bouncedOffWall = true;
      if (res.exploded) {
        exploded = true;
        break;
      }
    }
    expect(bouncedOffWall).toBe(true);
    expect(exploded).toBe(true);
    expect(longG.alive).toBe(false);
  });
});
