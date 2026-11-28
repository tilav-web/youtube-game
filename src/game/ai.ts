import { computeFighterSkeleton3D, createFighter, getSpearSpawnPoint3D, triggerFighterJump } from './fighter';
import { GRAVITY_3D, MAX_THROW_SPEED_3D, MIN_THROW_SPEED_3D } from './physics';
import type { Difficulty, FighterState, ObstacleEntity, SpearEntity, Vec3, WeaponType } from './types';
import { WEAPONS } from './weapons';

export interface DifficultyConfig {
  label: string;
  minDelay: number; // minimum base delay between shots (seconds)
  baseDelay: number; // wave 1 base delay (seconds)
  jitter: number; // random extra seconds added per shot
  squadStep: number; // extra cadence scale per additional alive bot
  botCooldown: number; // hard throwCooldown floor for AI bots
  bulletSpeedMult: number;
  accuracyDelta: number;
  hpMult: number;
}

export const DIFFICULTY_CONFIG: Record<Difficulty, DifficultyConfig> = {
  easy: {
    label: 'EASY',
    minDelay: 0.85,
    baseDelay: 1.05,
    jitter: 0.28,
    squadStep: 0.34,
    botCooldown: 0.62,
    bulletSpeedMult: 0.92,
    accuracyDelta: -0.1,
    hpMult: 0.85,
  },
  medium: {
    label: 'MEDIUM',
    minDelay: 0.55,
    baseDelay: 0.72,
    jitter: 0.22,
    squadStep: 0.28,
    botCooldown: 0.42,
    bulletSpeedMult: 1.05,
    accuracyDelta: 0.02,
    hpMult: 1.0,
  },
  hard: {
    label: 'HARD',
    minDelay: 0.32,
    baseDelay: 0.44,
    jitter: 0.16,
    squadStep: 0.2,
    botCooldown: 0.22,
    bulletSpeedMult: 1.24,
    accuracyDelta: 0.14,
    hpMult: 1.22,
  },
};

export interface AIShotSolution3D {
  yaw: number;
  pitch: number;
  power: number;
  weapon: WeaponType;
}

/**
 * Returns varied combat distance (in meters) per wave so fights dynamically shift
 * between close-quarters, mid-range, and long-range sniper duels!
 */
export function getWaveDistance(wave: number): number {
  if (wave % 5 === 0) return 40; // Boss looms prominently across the bridge
  const pattern = [24, 34, 46, 20, 40, 52, 28, 48];
  return pattern[(wave - 1) % pattern.length];
}

/**
 * Computes exact 3D ballistic launch (yaw, pitch, power) to hit `target` from `start`
 * under 3D gravity and lateral crosswind `windAccelX`.
 */
export function solveBallisticShot3D(params: {
  start: Vec3;
  target: Vec3;
  facingZ: 1 | -1;
  windAccelX: number;
  weapon: WeaponType;
  overcharged: boolean;
  flightTime?: number;
}): { yaw: number; pitch: number; power: number } {
  const cfg = WEAPONS[params.weapon];
  const g = GRAVITY_3D * cfg.gravityScale;
  const dist = Math.hypot(
    params.target.x - params.start.x,
    params.target.y - params.start.y,
    params.target.z - params.start.z
  );
  // Straight Matrix bullet speed (~22-30 m/s): fast & dramatic yet clearly dodgeable!
  const T = params.flightTime ?? Math.max(0.75, Math.min(1.65, dist / 24));

  const vx = (params.target.x - params.start.x - 0.5 * params.windAccelX * T * T) / T;
  const vy = (params.target.y - params.start.y + 0.5 * g * T * T) / T;
  const vz = (params.target.z - params.start.z) / T;

  const speed = Math.hypot(vx, vy, vz);
  const mult = cfg.speedMult * (params.overcharged ? 1.2 : 1.0);
  const normSpeed = speed / mult;
  const power = Math.max(
    0.2,
    Math.min(1, (normSpeed - MIN_THROW_SPEED_3D) / (MAX_THROW_SPEED_3D - MIN_THROW_SPEED_3D))
  );

  const forwardZ = vz * params.facingZ;
  const lateralX = vx * params.facingZ;
  const horiz = Math.max(1e-4, Math.hypot(lateralX, forwardZ));
  const yaw = Math.atan2(lateralX, Math.max(0.01, forwardZ));
  const pitch = Math.atan2(vy, horiz);

  return { yaw, pitch, power };
}

export function getWaveEnemyCount(wave: number): number {
  return Math.min(6, Math.max(1, wave));
}

const SQUAD_FORMATIONS: Record<number, { x: number; dz: number }[]> = {
  1: [{ x: 0, dz: 0 }],
  2: [
    { x: -2.9, dz: -1.4 },
    { x: 2.9, dz: 1.8 },
  ],
  3: [
    { x: -4.1, dz: 1.4 },
    { x: 0, dz: -2.0 },
    { x: 4.1, dz: 1.8 },
  ],
  4: [
    { x: -4.6, dz: -1.8 },
    { x: -1.6, dz: 2.4 },
    { x: 1.6, dz: -2.2 },
    { x: 4.6, dz: 2.0 },
  ],
  5: [
    { x: 0, dz: 1.6 }, // Center slot (Boss on wave 5/10/15...)
    { x: -4.8, dz: -2.4 },
    { x: 4.8, dz: -2.4 },
    { x: -2.6, dz: 3.6 },
    { x: 2.6, dz: 3.6 },
  ],
  6: [
    { x: -5.0, dz: -2.2 },
    { x: 0, dz: -2.6 },
    { x: 5.0, dz: -2.2 },
    { x: -3.6, dz: 2.6 },
    { x: 0, dz: 3.2 },
    { x: 3.6, dz: 2.6 },
  ],
};

const BOT_COLORS = ['#ff2e88', '#ff4d6d', '#ff6b4a', '#c77dff', '#f72585', '#ff595e'];

export function createEnemiesForWave(
  wave: number,
  zDist: number,
  difficulty: Difficulty = 'medium'
): FighterState[] {
  const diff = DIFFICULTY_CONFIG[difficulty];
  const count = getWaveEnemyCount(wave);
  const isBossWave = wave % 5 === 0;
  const formation = SQUAD_FORMATIONS[count] ?? SQUAD_FORMATIONS[6];
  const names = ['SENTINEL', 'STRIKER', 'AEGIS', 'INTERCEPTOR', 'VIPER', 'SPECTER'];
  const enemies: FighterState[] = [];

  for (let i = 0; i < count; i++) {
    const slot = formation[i % formation.length];
    const botZ = Math.max(12, zDist + slot.dz);

    if (isBossWave && i === 0) {
      const tier = Math.floor(wave / 5);
      const boss = createFighter({
        id: 'p2',
        name: `CYBER-TITAN MK-${tier}`,
        x: slot.x,
        groundY: 0,
        z: botZ,
        facingZ: -1,
        color: '#ff9f1c',
        glow: 'rgba(255, 159, 28, 0.58)',
        maxHp: Math.round((290 + tier * 65) * diff.hpMult),
        scale: 1.32,
        helmetHp: 2,
        shieldHp: 2,
        isBoss: true,
        aiAccuracy: Math.max(0.35, Math.min(0.95, 0.72 + tier * 0.05 + diff.accuracyDelta)),
        aiCanDodge: true,
        aiCanParry: true,
      });
      boss.aiThinkTimer = Math.max(0.55, diff.baseDelay * 0.65);
      boss.aiStrafeDir = 1;
      boss.aiStrafeTimer = 1.6;
      enemies.push(boss);
      continue;
    }

    const color = BOT_COLORS[(wave + i) % BOT_COLORS.length];
    const baseName = names[(wave - 1 + i) % names.length];
    const name = `${baseName}-${String(i + 1).padStart(2, '0')}`;
    const rawHp = count === 1 ? 160 : isBossWave ? 95 + Math.floor(wave / 5) * 18 : 96 + wave * 12;
    const hp = Math.round(rawHp * diff.hpMult);

    const bot = createFighter({
      id: 'p2',
      name,
      x: slot.x,
      groundY: 0,
      z: botZ,
      facingZ: -1,
      color,
      glow: 'rgba(255, 46, 136, 0.55)',
      maxHp: hp,
      scale: 1.0,
      helmetHp: wave >= 3 && i % 2 === 0 ? 1 : 0,
      shieldHp: wave >= 4 && (wave + i) % 3 === 0 ? 1 : 0,
      isBoss: false,
      aiAccuracy: Math.max(0.36, Math.min(0.96, 0.52 + wave * 0.045 + diff.accuracyDelta)),
      aiCanDodge: difficulty === 'hard' || wave >= 2,
      aiCanParry: difficulty === 'hard' ? wave >= 2 : wave >= 4 && i % 2 === 0,
    });
    // Stagger initial shot & strafe timers cleanly by difficulty!
    bot.aiThinkTimer = Math.max(0.32, diff.baseDelay * 0.55 + i * (diff.baseDelay * 0.42) + Math.random() * 0.22);
    bot.aiStrafeDir = i % 2 === 0 ? 1 : -1;
    bot.aiStrafeTimer = 0.9 + i * 0.45;
    enemies.push(bot);
  }

  return enemies;
}

export function createEnemyForWave(wave: number, zDist: number, difficulty: Difficulty = 'medium'): FighterState {
  return createEnemiesForWave(wave, zDist, difficulty)[0];
}

export function createWaveObstacles3D(wave: number, enemyZ: number, startId: number): ObstacleEntity[] {
  const list: ObstacleEntity[] = [];
  let id = startId;

  if (wave === 1) return list;

  // Hovering moving cyber-shield mid-bridge from wave 2+
  if (wave >= 2) {
    list.push({
      id: id++,
      kind: 'shield',
      x: 0,
      y: 1.55,
      z: enemyZ * 0.52,
      baseX: 0,
      baseY: 1.55,
      width: 2.1,
      height: 1.65,
      depth: 0.4,
      hp: wave % 5 === 0 ? 4 : 2,
      maxHp: wave % 5 === 0 ? 4 : 2,
      moveAmpX: wave >= 3 ? 3.8 : 2.4,
      moveAmpY: 0,
      moveSpeed: 1.2 + Math.min(1.0, wave * 0.1),
      phase: 0,
      alive: true,
      flashTimer: 0,
    });
  }

  // Explosive cyber-barrel near enemy on odd waves (3, 5, 7...)
  if (wave >= 3 && wave % 2 === 1) {
    list.push({
      id: id++,
      kind: 'barrel',
      x: -1.45,
      y: 0.65,
      z: enemyZ - 2.4,
      baseX: -1.45,
      baseY: 0.65,
      width: 0.9,
      height: 1.25,
      depth: 0.9,
      hp: 1,
      maxHp: 1,
      moveAmpX: 0,
      moveAmpY: 0,
      moveSpeed: 0,
      phase: 0,
      alive: true,
      flashTimer: 0,
    });
  }

  return list;
}

export function updateEnemyAI3D(params: {
  ai: FighterState;
  player: FighterState;
  spears: SpearEntity[];
  windAccelX: number;
  wave: number;
  dt: number;
  squadSize?: number;
  difficulty?: Difficulty;
}): AIShotSolution3D | null {
  const { ai, player, spears, windAccelX, wave, dt, squadSize = 1, difficulty = 'medium' } = params;
  const diff = DIFFICULTY_CONFIG[difficulty];
  if (!ai.alive || !player.alive) {
    ai.dodgeInput = false;
    ai.crouchInput = false;
    ai.moveForward = 0;
    ai.moveRight = 0;
    return null;
  }

  // 0. Tactical lateral strafing (from Wave 1 on HARD, Wave 2+ on Easy/Medium!)
  if (wave >= 2 || difficulty === 'hard') {
    ai.aiStrafeTimer -= dt;
    if (ai.aiStrafeTimer <= 0) {
      ai.aiStrafeTimer = (difficulty === 'hard' ? 0.65 : 1.0) + Math.random() * (difficulty === 'hard' ? 0.85 : 1.3);
      if (Math.abs(ai.x) > 5.0) {
        ai.aiStrafeDir = ai.x > 0 ? 1 : -1; // move back toward arena center (facingZ = -1)
      } else {
        const pick = Math.random();
        ai.aiStrafeDir = pick < 0.38 ? -1 : pick < 0.76 ? 1 : 0;
      }
    }
    const strafeScale = difficulty === 'hard' ? 1.0 : 0.85;
    ai.moveRight = ai.leanProgress > 0.15 ? 0 : ai.aiStrafeDir * (ai.isBoss ? 0.75 : strafeScale);
    ai.moveForward = 0;
  } else {
    ai.moveRight = 0;
    ai.moveForward = 0;
  }

  // 1. Reactive Matrix Dodge (high/chest shots) & CS Jump (low leg shots!)
  let incomingHighThreat: SpearEntity | null = null;
  let incomingLowThreat: SpearEntity | null = null;
  let incomingAnyThreat: SpearEntity | null = null;
  const aiSk = computeFighterSkeleton3D(ai, 0, { ignoreJump: true, ignoreCrouch: true });

  for (const sp of spears) {
    if (!sp.active || sp.deflected || sp.owner !== 'p1' || sp.vz <= 3) continue;
    const dz = ai.z - sp.z;
    if (dz > -0.5 && dz < 14) {
      incomingAnyThreat = sp;
      const t = dz / Math.max(5, sp.vz);
      const predX = sp.x + sp.vx * t + 0.5 * windAccelX * t * t;
      const predY = sp.y + sp.vy * t - 0.5 * GRAVITY_3D * sp.gravityScale * t * t;
      if (Math.abs(predX - ai.x) < 1.15) {
        if (predY >= aiSk.hip.y - 0.05 && predY <= aiSk.head.y + 0.45) {
          incomingHighThreat = sp;
          break;
        }
        if (predY >= 0 && predY < aiSk.hip.y - 0.05) {
          incomingLowThreat = sp;
        }
      }
    }
  }

  if (ai.aiCanDodge && incomingHighThreat && ai.stamina > 0.25 && ai.dodgeDisabledTimer <= 0) {
    ai.dodgeInput = true;
    ai.crouchInput = false;
  } else if (ai.aiCanDodge && incomingHighThreat && ai.stamina <= 0.25) {
    ai.dodgeInput = false;
    ai.crouchInput = true;
  } else {
    ai.dodgeInput = false;
    ai.crouchInput = false;
  }

  if (wave >= 3 && ai.aiCanDodge && incomingLowThreat && ai.jumpY <= 0.02 && Math.random() < 0.45 * dt * 10) {
    triggerFighterJump(ai);
  }

  // 2. Reactive 3D Mid-Air Parry on wave 4+
  if (
    ai.aiCanParry &&
    incomingAnyThreat &&
    ai.throwCooldown <= 0 &&
    ai.leanProgress < 0.25 &&
    Math.random() < (ai.isBoss ? 0.5 : 0.28) * dt * 8
  ) {
    const spawn = getSpearSpawnPoint3D(ai);
    const leadT = 0.28;
    const intercept: Vec3 = {
      x: incomingAnyThreat.x + incomingAnyThreat.vx * leadT,
      y: Math.max(0.5, incomingAnyThreat.y + incomingAnyThreat.vy * leadT - 0.5 * GRAVITY_3D * leadT * leadT),
      z: incomingAnyThreat.z + incomingAnyThreat.vz * leadT,
    };
    const sol = solveBallisticShot3D({
      start: spawn,
      target: intercept,
      facingZ: ai.facingZ,
      windAccelX,
      weapon: 'neon',
      overcharged: ai.overcharged,
      flightTime: leadT,
    });
    ai.aimYaw = sol.yaw;
    ai.aimPitch = sol.pitch;
    ai.aimPower = sol.power;
    return { ...sol, weapon: 'neon' };
  }

  // 3. Regular attack cadence
  ai.aiThinkTimer -= dt;
  if (ai.aiThinkTimer > 0 || ai.throwCooldown > 0 || ai.leanProgress > 0.35) {
    return null;
  }

  const spawn = getSpearSpawnPoint3D(ai);
  const targetSk = computeFighterSkeleton3D(player, 0, { ignoreJump: true, ignoreCrouch: true });

  const roll = Math.random();
  let targetY = targetSk.shoulderCenter.y;
  if (roll < 0.44) {
    targetY = targetSk.head.y; // Headshot bullet -> Matrix Dodge / CS Crouch!
  } else if (roll > 0.68) {
    targetY = 0.34; // Low leg bullet -> CS Jump / Crouch-Jump or Bullet Clash!
  }

  let weapon: WeaponType = 'neon';
  if (ai.isBoss && Math.random() < 0.35) {
    weapon = Math.random() < 0.5 ? 'heavy' : 'triple';
  } else if (wave >= 4 && Math.random() < 0.16) {
    weapon = 'triple';
  }

  // Enemy bullet speed scales smoothly with wave & difficulty (always readable for Matrix/Jump dodging!)
  const enemySpeed = Math.min(38, (21 + wave * 1.4) * diff.bulletSpeedMult);
  const enemyDist = Math.hypot(player.x - spawn.x, targetY - spawn.y, player.z - spawn.z);
  const base = solveBallisticShot3D({
    start: spawn,
    target: { x: player.x, y: targetY, z: player.z },
    facingZ: ai.facingZ,
    windAccelX,
    weapon,
    overcharged: ai.overcharged,
    flightTime: enemyDist / enemySpeed,
  });

  const spread = (1 - ai.aiAccuracy) * 0.04;
  const yaw = base.yaw + (Math.random() * 2 - 1) * spread;
  const pitch = base.pitch + (Math.random() * 2 - 1) * spread * 0.85;
  const power = Math.max(0.2, Math.min(0.85, base.power));

  ai.aimYaw = yaw;
  ai.aimPitch = pitch;
  ai.aimPower = power;

  if (ai.aiBurstRemaining > 0) {
    ai.aiBurstRemaining -= 1;
    ai.aiThinkTimer = ai.isBoss
      ? difficulty === 'hard'
        ? 0.28
        : difficulty === 'easy'
          ? 0.55
          : 0.42
      : 0.24; // Crisp Agent-Smith double-tap on HARD!
  } else {
    if (ai.isBoss && Math.random() < (difficulty === 'hard' ? 0.75 : 0.55)) {
      ai.aiBurstRemaining = difficulty === 'hard' ? 3 : 2; // Iconic Matrix Boss volley!
    } else if (difficulty === 'hard' && Math.random() < 0.34) {
      ai.aiBurstRemaining = 1; // Tactical 2-round rapid burst on HARD!
    }
    // Snappy difficulty cadence: EASY ~0.9-1.3s, MEDIUM ~0.55-0.95s, HARD ~0.32-0.6s!
    const squadScale = 1 + Math.max(0, squadSize - 1) * diff.squadStep;
    const waveDelay = Math.max(diff.minDelay, diff.baseDelay - (wave - 1) * 0.04);
    ai.aiThinkTimer = waveDelay * squadScale + Math.random() * diff.jitter;
  }

  return { yaw, pitch, power, weapon };
}
