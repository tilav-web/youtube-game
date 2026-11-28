import { computeFighterSkeleton3D, createFighter, getSpearSpawnPoint3D, triggerFighterJump } from './fighter';
import { ARENA_WALK_HALF_D, ARENA_WALK_HALF_W } from './maps';
import { GRAVITY_3D, hasLineOfSight3D, isSolidCover, MAX_THROW_SPEED_3D, MIN_THROW_SPEED_3D } from './physics';
import type { Difficulty, FighterState, ObstacleEntity, SpearEntity, Vec3, WeaponType } from './types';
import { WEAPONS } from './weapons';

export interface DifficultyConfig {
  label: string;
  minDelay: number;
  baseDelay: number;
  jitter: number;
  squadStep: number;
  botCooldown: number;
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

export function getWaveDistance(wave: number): number {
  if (wave % 5 === 0) return 72;
  const pattern = [56, 64, 74, 52, 72, 80, 60, 76];
  return pattern[(wave - 1) % pattern.length];
}

export function getDuelDistance(round: number): number {
  const distances = [56, 68, 54];
  return distances[(round - 1) % distances.length];
}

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
  const T = params.flightTime ?? Math.max(0.45, Math.min(1.2, dist / 36));

  const vx = (params.target.x - params.start.x - 0.5 * params.windAccelX * T * T) / T;
  const vy = (params.target.y - params.start.y + 0.5 * g * T * T) / T;
  const vz = (params.target.z - params.start.z) / T;

  const speed = Math.hypot(vx, vy, vz);
  const mult = cfg.speedMult * (params.overcharged ? 1.2 : 1.0);
  const normSpeed = speed / mult;
  const power = Math.max(
    0.05,
    Math.min(1, (normSpeed - MIN_THROW_SPEED_3D) / (MAX_THROW_SPEED_3D - MIN_THROW_SPEED_3D))
  );

  const forwardZ = vz * params.facingZ;
  const lateralX = vx * params.facingZ;
  const horiz = Math.max(1e-4, Math.hypot(lateralX, forwardZ));
  const yaw = Math.atan2(lateralX, forwardZ);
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
    { x: 0, dz: 1.6 },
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

export function createDuelOpponent(
  round: number,
  zDist: number,
  difficulty: Difficulty = 'medium',
  spawnPos?: { x: number; z: number },
  playerPos?: { x: number; z: number }
): FighterState {
  const diff = DIFFICULTY_CONFIG[difficulty];
  const titles = ['AGENT SMITH', 'PHANTOM ACE', 'APEX SENTINEL'];
  const colors = ['#ff2e88', '#c77dff', '#ff9f1c'];
  const idx = Math.min(titles.length - 1, Math.max(0, round - 1));
  const bx = spawnPos?.x ?? 0;
  const bz = spawnPos?.z ?? zDist;

  const rival = createFighter({
    id: 'p2',
    name: titles[idx],
    x: bx,
    groundY: 0,
    z: bz,
    facingZ: -1,
    color: colors[idx],
    glow: 'rgba(255, 46, 136, 0.58)',
    maxHp: Math.round((200 + idx * 35) * diff.hpMult),
    scale: round === 3 ? 1.08 : 1.0,
    helmetHp: 1,
    shieldHp: round >= 2 ? 1 : 0,
    isBoss: round === 3,
    aiAccuracy: Math.max(0.45, Math.min(0.95, 0.65 + idx * 0.08 + diff.accuracyDelta)),
    aiCanDodge: true,
    aiCanParry: round >= 2 || difficulty === 'hard',
  });
  if (playerPos) {
    rival.bodyYaw = Math.atan2(playerPos.x - bx, playerPos.z - bz);
  }
  rival.aiThinkTimer = Math.max(0.45, diff.baseDelay * 0.8);
  rival.aiStrafeDir = idx % 2 === 0 ? 1 : -1;
  rival.aiStrafeTimer = 0.9;
  return rival;
}

export function createEnemiesForWave(
  wave: number,
  zDist: number,
  difficulty: Difficulty = 'medium',
  spawns?: { x: number; z: number }[],
  playerPos?: { x: number; z: number }
): FighterState[] {
  const diff = DIFFICULTY_CONFIG[difficulty];
  const count = getWaveEnemyCount(wave);
  const isBossWave = wave % 5 === 0;
  const formation = SQUAD_FORMATIONS[count] ?? SQUAD_FORMATIONS[6];
  const names = ['SENTINEL', 'STRIKER', 'AEGIS', 'INTERCEPTOR', 'VIPER', 'SPECTER'];
  const enemies: FighterState[] = [];

  for (let i = 0; i < count; i++) {
    const slot = formation[i % formation.length];
    const custom = spawns && spawns[i];
    const botX = custom ? custom.x : slot.x;
    const botZ = custom ? custom.z : Math.max(12, zDist + slot.dz);

    if (isBossWave && i === 0) {
      const tier = Math.floor(wave / 5);
      const boss = createFighter({
        id: 'p2',
        name: `CYBER-TITAN MK-${tier}`,
        x: botX,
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
      if (playerPos) {
        boss.bodyYaw = Math.atan2(playerPos.x - botX, playerPos.z - botZ);
      }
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
      x: botX,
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
    if (playerPos) {
      bot.bodyYaw = Math.atan2(playerPos.x - botX, playerPos.z - botZ);
    }
    bot.aiThinkTimer = Math.max(0.32, diff.baseDelay * 0.55 + i * (diff.baseDelay * 0.42) + Math.random() * 0.22);
    bot.aiStrafeDir = i % 2 === 0 ? 1 : -1;
    bot.aiStrafeTimer = 0.9 + i * 0.45;
    enemies.push(bot);
  }

  return enemies;
}

export function createWaveObstacles3D(wave: number, enemyZ: number, startId: number): ObstacleEntity[] {
  const list: ObstacleEntity[] = [];
  let id = startId;

  if (wave === 1) return list;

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

function lerpAngle(current: number, target: number, alpha: number): number {
  let diff = target - current;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * alpha;
}

export function updateEnemyAI3D(params: {
  ai: FighterState;
  player: FighterState;
  spears: SpearEntity[];
  obstacles?: ObstacleEntity[];
  windAccelX: number;
  wave: number;
  dt: number;
  squadSize?: number;
  difficulty?: Difficulty;
}): AIShotSolution3D | null {
  const { ai, player, spears, obstacles = [], windAccelX, wave, dt, squadSize = 1, difficulty = 'medium' } = params;
  const diff = DIFFICULTY_CONFIG[difficulty];
  if (!ai.alive || !player.alive) {
    ai.dodgeInput = false;
    ai.crouchInput = false;
    ai.moveForward = 0;
    ai.moveRight = 0;
    return null;
  }

  const dxToP = player.x - ai.x;
  const dzToP = player.z - ai.z;
  const distToPlayer = Math.max(0.1, Math.hypot(dxToP, dzToP));
  const desiredYaw = Math.atan2(dxToP, dzToP);
  ai.bodyYaw = lerpAngle(ai.bodyYaw, desiredYaw, Math.min(1, dt * 11));

  // Evaluate live 3D Line-of-Sight against cover walls (respects player crouch & wall cover!)
  const spawn = getSpearSpawnPoint3D(ai);
  const playerLiveSk = computeFighterSkeleton3D(player);
  const visibleTargets: Vec3[] = [];
  if (hasLineOfSight3D(spawn, playerLiveSk.head, obstacles)) visibleTargets.push(playerLiveSk.head);
  if (hasLineOfSight3D(spawn, playerLiveSk.shoulderCenter, obstacles)) visibleTargets.push(playerLiveSk.shoulderCenter);
  if (hasLineOfSight3D(spawn, playerLiveSk.hip, obstacles)) visibleTargets.push(playerLiveSk.hip);
  const hasLOS = visibleTargets.length > 0;

  // 0. CS2 360° Tactical Cover-Peek & Flanking Movement
  if (ai.aiCoverTimer > 0) {
    ai.aiCoverTimer = Math.max(0, ai.aiCoverTimer - dt);
  }

  // Trigger brief tactical duck-behind-cover after taking damage if a solid wall is nearby
  if (ai.hitFlashTimer > 0.08 && ai.aiCoverState === 'exposed' && obstacles.length > 0 && Math.random() < 0.35) {
    let bestCover: ObstacleEntity | null = null;
    let bestD = 9.5;
    for (const obs of obstacles) {
      if (!obs.alive || !isSolidCover(obs)) continue;
      const d = Math.hypot(obs.x - ai.x, obs.z - ai.z);
      if (d < bestD) {
        bestD = d;
        bestCover = obs;
      }
    }
    if (bestCover) {
      // Compute shelter point just behind the cover wall relative to the player
      const awayX = (bestCover.x - player.x) / Math.max(1, Math.hypot(bestCover.x - player.x, bestCover.z - player.z));
      const awayZ = (bestCover.z - player.z) / Math.max(1, Math.hypot(bestCover.x - player.x, bestCover.z - player.z));
      ai.aiCoverState = 'hiding';
      ai.aiCoverTimer = 0.75 + Math.random() * 0.55; // Max ~1.3s hide — anti-stalemate!
      ai.aiTargetX = Math.max(-ARENA_WALK_HALF_W + 2, Math.min(ARENA_WALK_HALF_W - 2, bestCover.x + awayX * (bestCover.width * 0.5 + 1.3)));
      ai.aiTargetZ = Math.max(-ARENA_WALK_HALF_D + 2, Math.min(ARENA_WALK_HALF_D - 2, bestCover.z + awayZ * (bestCover.depth * 0.5 + 1.3)));
    }
  }

  if (ai.aiCoverState === 'hiding' && ai.aiCoverTimer <= 0) {
    ai.aiCoverState = 'peeking';
    ai.aiCoverTimer = 1.6;
    ai.aiTargetX = null;
    ai.aiTargetZ = null;
    ai.aiStrafeDir = Math.random() < 0.5 ? -1 : 1;
  } else if (ai.aiCoverState === 'peeking' && (hasLOS || ai.aiCoverTimer <= 0)) {
    ai.aiCoverState = 'exposed';
  }

  if (ai.leanProgress > 0.15) {
    ai.moveForward = 0;
    ai.moveRight = 0;
  } else if (ai.aiCoverState === 'hiding' && ai.aiTargetX !== null && ai.aiTargetZ !== null) {
    // Move directly toward shelter spot behind cover (projected onto bot's local fwd/right basis)
    const tx = ai.aiTargetX - ai.x;
    const tz = ai.aiTargetZ - ai.z;
    const td = Math.hypot(tx, tz);
    if (td > 0.65) {
      const sinB = Math.sin(ai.bodyYaw);
      const cosB = Math.cos(ai.bodyYaw);
      ai.moveForward = Math.max(-1, Math.min(1, (tx * sinB + tz * cosB) / td));
      ai.moveRight = Math.max(-1, Math.min(1, (tx * cosB - tz * sinB) / td));
    } else {
      ai.moveForward = 0;
      ai.moveRight = 0;
    }
  } else {
    ai.aiStrafeTimer -= dt;
    if (ai.aiStrafeTimer <= 0) {
      ai.aiStrafeTimer = (difficulty === 'hard' ? 0.65 : 1.0) + Math.random() * (difficulty === 'hard' ? 0.85 : 1.25);
      const nearEdge = Math.abs(ai.x) > ARENA_WALK_HALF_W - 4 || Math.abs(ai.z) > ARENA_WALK_HALF_D - 4;
      if (nearEdge) {
        ai.aiStrafeDir = ai.aiStrafeDir === 0 ? 1 : (-ai.aiStrafeDir as -1 | 1);
      } else if (!hasLOS) {
        // Actively strafe around blocking cover to establish peek angle!
        ai.aiStrafeDir = ai.aiStrafeDir === 0 ? (Math.random() < 0.5 ? -1 : 1) : ai.aiStrafeDir;
      } else {
        const pick = Math.random();
        ai.aiStrafeDir = pick < 0.4 ? -1 : pick < 0.8 ? 1 : 0;
      }
    }

    // If blocked laterally while strafing into a wall, flip strafe direction cleanly
    const sinB = Math.sin(ai.bodyYaw);
    const cosB = Math.cos(ai.bodyYaw);
    const probeX = ai.x + cosB * ai.aiStrafeDir * 1.3;
    const probeZ = ai.z - sinB * ai.aiStrafeDir * 1.3;
    for (const obs of obstacles) {
      if (!obs.alive) continue;
      if (Math.abs(probeX - obs.x) < obs.width * 0.5 + 0.7 && Math.abs(probeZ - obs.z) < obs.depth * 0.5 + 0.7) {
        ai.aiStrafeDir = ai.aiStrafeDir === 0 ? 1 : (-ai.aiStrafeDir as -1 | 1);
        break;
      }
    }

    const strafeScale = !hasLOS ? 1.0 : difficulty === 'hard' ? 0.95 : 0.82;
    ai.moveRight = ai.aiStrafeDir * (ai.isBoss ? 0.75 : strafeScale);
    // Keep ideal CS2 engagement spacing across the wide 76m x 76m 3-lane arena
    ai.moveForward = !hasLOS
      ? distToPlayer > 18
        ? 0.68
        : 0.2
      : distToPlayer > 46
        ? 0.72
        : distToPlayer < 14
          ? -0.45
          : 0;
  }

  // 1. Reactive 360° Matrix Dodge & CS Jump
  let incomingHighThreat: SpearEntity | null = null;
  let incomingLowThreat: SpearEntity | null = null;
  let incomingAnyThreat: SpearEntity | null = null;
  const aiSk = computeFighterSkeleton3D(ai, 0, { ignoreJump: true, ignoreCrouch: true });

  for (const sp of spears) {
    if (!sp.active || sp.deflected || sp.owner !== 'p1') continue;
    const toBotX = ai.x - sp.x;
    const toBotZ = ai.z - sp.z;
    const speedHorizSq = sp.vx * sp.vx + sp.vz * sp.vz;
    if (speedHorizSq < 9) continue;
    const dot = toBotX * sp.vx + toBotZ * sp.vz;
    if (dot <= 0) continue; // flying away from bot
    const dist = Math.hypot(toBotX, toBotZ);
    if (dist > 44) continue;

    const t = dot / speedHorizSq;
    const predX = sp.x + sp.vx * t + 0.5 * windAccelX * t * t;
    const predZ = sp.z + sp.vz * t;
    const predY = sp.y + sp.vy * t - 0.5 * GRAVITY_3D * sp.gravityScale * t * t;
    const missDist = Math.hypot(predX - ai.x, predZ - ai.z);
    if (missDist < 1.15) {
      if (!hasLineOfSight3D({ x: sp.x, y: sp.y, z: sp.z }, { x: ai.x, y: Math.max(0.5, predY), z: ai.z }, obstacles)) {
        continue; // Safe behind solid cover wall!
      }
      incomingAnyThreat = sp;
      if (predY >= aiSk.hip.y - 0.05 && predY <= aiSk.head.y + 0.45) {
        incomingHighThreat = sp;
        break;
      }
      if (predY >= 0 && predY < aiSk.hip.y - 0.05) {
        incomingLowThreat = sp;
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

  // 2. Reactive 3D Mid-Air Parry
  if (
    ai.aiCanParry &&
    incomingAnyThreat &&
    ai.throwCooldown <= 0 &&
    ai.leanProgress < 0.25 &&
    Math.random() < (ai.isBoss ? 0.5 : 0.28) * dt * 8
  ) {
    const leadT = 0.16;
    const intercept: Vec3 = {
      x: incomingAnyThreat.x + incomingAnyThreat.vx * leadT,
      y: Math.max(0.5, incomingAnyThreat.y + incomingAnyThreat.vy * leadT),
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

  // 3. Regular LOS-Aware Attack Cadence
  ai.aiThinkTimer -= dt;
  if (ai.aiThinkTimer > 0 || ai.throwCooldown > 0 || ai.leanProgress > 0.35) {
    return null;
  }

  // Don't waste shots blindly into solid walls when player is completely behind cover!
  if (!hasLOS) {
    ai.aiThinkTimer = 0.18;
    return null;
  }

  // Pick from actually visible player body parts (e.g. if player is head-glitching over cover_half, aim at head!)
  const roll = Math.random();
  let targetPt: Vec3;
  if (visibleTargets.length === 1) {
    targetPt = visibleTargets[0];
  } else if (roll < 0.42) {
    targetPt = visibleTargets[0]; // head or highest visible
  } else if (roll < 0.78) {
    targetPt = visibleTargets[Math.min(1, visibleTargets.length - 1)];
  } else {
    targetPt = visibleTargets[visibleTargets.length - 1];
  }

  let weapon: WeaponType = 'neon';
  if (ai.isBoss && Math.random() < 0.35) {
    weapon = Math.random() < 0.5 ? 'heavy' : 'triple';
  } else if (wave >= 4 && Math.random() < 0.16) {
    weapon = 'triple';
  }

  const enemySpeed = Math.min(200, (112 + wave * 6.0) * diff.bulletSpeedMult);
  const enemyDist = Math.hypot(targetPt.x - spawn.x, targetPt.y - spawn.y, targetPt.z - spawn.z);
  const base = solveBallisticShot3D({
    start: spawn,
    target: targetPt,
    facingZ: ai.facingZ,
    windAccelX,
    weapon,
    overcharged: ai.overcharged,
    flightTime: enemyDist / enemySpeed,
  });

  const spread = (1 - ai.aiAccuracy) * 0.04;
  const yaw = base.yaw + (Math.random() * 2 - 1) * spread;
  const pitch = base.pitch + (Math.random() * 2 - 1) * spread * 0.85;
  const power = Math.max(0.05, Math.min(0.65, base.power));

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
      : 0.24;
  } else {
    if (ai.isBoss && Math.random() < (difficulty === 'hard' ? 0.75 : 0.55)) {
      ai.aiBurstRemaining = difficulty === 'hard' ? 3 : 2;
    } else if (difficulty === 'hard' && Math.random() < 0.34) {
      ai.aiBurstRemaining = 1;
    }
    const squadScale = 1 + Math.max(0, squadSize - 1) * diff.squadStep;
    const waveDelay = Math.max(diff.minDelay, diff.baseDelay - (wave - 1) * 0.04);
    ai.aiThinkTimer = waveDelay * squadScale + Math.random() * diff.jitter;
  }

  return { yaw, pitch, power, weapon };
}
