import type { ObstacleEntity, Vec2 } from './types';

// Wide open 360° CS2 3-Lane Tactical Arena (76m wide x 76m deep — A-Site | MID | B-Site!)
export const ARENA_HALF_W = 38;
export const ARENA_HALF_D = 38;
export const ARENA_WALK_HALF_W = 36.6;
export const ARENA_WALK_HALF_D = 36.6;

// Dedicated CS2 Team Spawn Zones (South CT/NEO Spawn vs North Hostile Spawn; free roaming everywhere!)
export const PLAYER_SPAWN_ZONE = { minX: -16, maxX: 16, minZ: -35.5, maxZ: -29.0 };
export const ENEMY_SPAWN_ZONE = { minX: -20, maxX: 20, minZ: 29.0, maxZ: 35.5 };

// Exact skeleton-calibrated CS2 cover heights (standing eye = 1.66m, crouched head top = 1.436m)
export const COVER_FULL_HEIGHT = 2.48;
export const COVER_HALF_HEIGHT = 1.46;

export interface ArenaMapDefinition {
  id: string;
  name: string;
  obstacles: ObstacleEntity[];
}

function makeCoverWall(
  id: number,
  kind: 'cover_full' | 'cover_half',
  x: number,
  z: number,
  width: number,
  depth: number,
  accent?: string
): ObstacleEntity {
  const height = kind === 'cover_full' ? COVER_FULL_HEIGHT : COVER_HALF_HEIGHT;
  return {
    id,
    kind,
    x,
    y: height * 0.5,
    z,
    baseX: x,
    baseY: height * 0.5,
    width,
    height,
    depth,
    hp: 99999,
    maxHp: 99999,
    indestructible: true,
    accent: accent ?? (kind === 'cover_full' ? '#00e5ff' : '#ffd166'),
    moveAmpX: 0,
    moveAmpY: 0,
    moveSpeed: 0,
    phase: 0,
    alive: true,
    flashTimer: 0,
  };
}

function makeBarrel(id: number, x: number, z: number): ObstacleEntity {
  return {
    id,
    kind: 'barrel',
    x,
    y: 0.65,
    z,
    baseX: x,
    baseY: 0.65,
    width: 0.95,
    height: 1.28,
    depth: 0.95,
    hp: 1,
    maxHp: 1,
    moveAmpX: 0,
    moveAmpY: 0,
    moveSpeed: 0,
    phase: 0,
    alive: true,
    flashTimer: 0,
  };
}

/**
 * Generates one of 3 pro-planned, wide 76m x 76m 3-lane CS2 tactical maps (A-Site | MID | B-Site):
 * - Features L-shaped corner bunkers, double-stack wall + crouch-box combos, spawn cover screens,
 *   and wide 8-10m flank corridors for knife rotations & backstabs.
 * - Varied wall thicknesses (0.78m crates, 1.0m walls, 1.45-1.5m heavy pillars) drive authentic CS2 wallbangs!
 */
export function createArenaMap(layoutIndex: number, startId: number, includeBarrels = true): ArenaMapDefinition {
  let id = startId;
  const idx = ((layoutIndex % 3) + 3) % 3;

  if (idx === 0) {
    // MAP 1: MIRAGE CYBER — Classic 3-lane CS2: A-Site L-Bunkers (West) | Mid Boxes (Center) | B-Site Stack (East)
    const obstacles: ObstacleEntity[] = [
      // Spawn protection screens (prevents instant spawn-to-spawn sniping; wide left/right exits!)
      makeCoverWall(id++, 'cover_full', 0.0, -22.5, 8.2, 1.1, '#00ff9c'),
      makeCoverWall(id++, 'cover_full', 0.0, 22.5, 8.2, 1.1, '#ff2e88'),

      // MID LANE: Paired heavy pillars (1.48m concrete) + joined crouch-peek crates (0.78m steel)
      makeCoverWall(id++, 'cover_full', -7.2, -3.5, 3.6, 1.48, '#00e5ff'),
      makeCoverWall(id++, 'cover_half', -3.7, -3.5, 3.4, 0.78, '#ffd166'),
      makeCoverWall(id++, 'cover_full', 7.2, 3.5, 3.6, 1.48, '#00e5ff'),
      makeCoverWall(id++, 'cover_half', 3.7, 3.5, 3.4, 0.78, '#ffd166'),

      // A-SITE (West Wing): 90° L-Shaped South Bunker + Mid A-Long Crouch Crate + North A-Corner
      makeCoverWall(id++, 'cover_full', -24.0, -12.5, 7.0, 1.0, '#00ff9c'),
      makeCoverWall(id++, 'cover_full', -20.5, -9.2, 1.0, 5.6, '#00e5ff'),
      makeCoverWall(id++, 'cover_half', -27.5, 1.5, 4.8, 0.8, '#ffd166'),
      makeCoverWall(id++, 'cover_full', -22.5, 14.0, 7.0, 1.0, '#ff2e88'),

      // B-SITE (East Wing): South B-Corner + Mid Double-Stack Crate + 90° L-Shaped North Bunker
      makeCoverWall(id++, 'cover_full', 22.5, -14.0, 7.0, 1.0, '#00ff9c'),
      makeCoverWall(id++, 'cover_full', 26.5, -1.0, 3.8, 1.42, '#00e5ff'),
      makeCoverWall(id++, 'cover_half', 22.6, -1.0, 4.0, 0.78, '#ffd166'),
      makeCoverWall(id++, 'cover_full', 24.0, 12.5, 7.0, 1.0, '#ff2e88'),
      makeCoverWall(id++, 'cover_full', 20.5, 9.2, 1.0, 5.6, '#00e5ff'),
    ];
    if (includeBarrels) {
      obstacles.push(makeBarrel(id++, -18.5, 12.2), makeBarrel(id++, 18.5, -12.2));
    }
    return { id: 'mirage', name: 'MIRAGE CYBER', obstacles };
  }

  if (idx === 1) {
    // MAP 2: DUST II NEON — Iconic Mid Double Doors + Mid X-Box + Long-A & B-Tunnels Flanks!
    const obstacles: ObstacleEntity[] = [
      // Iconic Mid Double-Doors (clean 5.0m sniper peek crack right down the center!)
      makeCoverWall(id++, 'cover_full', -6.3, -0.6, 7.6, 1.1, '#00e5ff'),
      makeCoverWall(id++, 'cover_full', 6.3, 0.6, 7.6, 1.1, '#00e5ff'),
      // Mid X-Box (North) & South Mid Head-Glitch Crate
      makeCoverWall(id++, 'cover_half', 0.0, 10.5, 4.4, 0.82, '#ffd166'),
      makeCoverWall(id++, 'cover_half', 0.0, -10.5, 4.4, 0.82, '#ffd166'),

      // A-LONG (West Wing): Long Doors Corner + Catwalk Divider + A-Site Goose Crate + A-Ramp Wall
      makeCoverWall(id++, 'cover_full', -25.5, -15.5, 7.8, 1.05, '#00ff9c'),
      makeCoverWall(id++, 'cover_full', -17.5, -3.5, 1.05, 7.2, '#00e5ff'),
      makeCoverWall(id++, 'cover_half', -27.0, 10.5, 5.2, 0.82, '#ffd166'),
      makeCoverWall(id++, 'cover_full', -18.5, 20.5, 7.2, 1.15, '#ff2e88'),

      // B-SITE (East Wing): South-East Wall + Mid Divider + B-Platform Crouch Box + B-Back Fortress
      makeCoverWall(id++, 'cover_full', 18.5, -20.5, 7.2, 1.15, '#00ff9c'),
      makeCoverWall(id++, 'cover_half', 27.0, -10.5, 5.2, 0.82, '#ffd166'),
      makeCoverWall(id++, 'cover_full', 17.5, 3.5, 1.05, 7.2, '#00e5ff'),
      makeCoverWall(id++, 'cover_full', 25.5, 15.5, 7.8, 1.05, '#ff2e88'),
    ];
    if (includeBarrels) {
      obstacles.push(makeBarrel(id++, -11.5, 1.5), makeBarrel(id++, 11.5, -1.5));
    }
    return { id: 'dust', name: 'DUST II NEON', obstacles };
  }

  // MAP 3: REDLINE PRO — Symmetrical 3-Row CS2 Tournament Aim Arena (pure corner-peek & spray duels!)
  const obstacles: ObstacleEntity[] = [
    // Center Mid Row: Heavy 1.5m Core Fortress + Twin Crouch Crates + Outer Wing Pillars
    makeCoverWall(id++, 'cover_full', 0.0, 0.0, 6.6, 1.5, '#00e5ff'),
    makeCoverWall(id++, 'cover_half', -12.0, 0.0, 4.8, 0.8, '#ffd166'),
    makeCoverWall(id++, 'cover_half', 12.0, 0.0, 4.8, 0.8, '#ffd166'),
    makeCoverWall(id++, 'cover_full', -26.5, 0.0, 4.6, 1.45, '#00e5ff'),
    makeCoverWall(id++, 'cover_full', 26.5, 0.0, 4.6, 1.45, '#00e5ff'),

    // South Tactical Row (Player forward cover positions)
    makeCoverWall(id++, 'cover_half', 0.0, -18.0, 5.2, 0.8, '#ffd166'),
    makeCoverWall(id++, 'cover_full', -18.5, -16.5, 6.6, 1.0, '#00ff9c'),
    makeCoverWall(id++, 'cover_full', -15.2, -13.5, 1.0, 5.0, '#00ff9c'),
    makeCoverWall(id++, 'cover_full', 18.5, -16.5, 6.6, 1.0, '#00ff9c'),
    makeCoverWall(id++, 'cover_full', 15.2, -13.5, 1.0, 5.0, '#00ff9c'),

    // North Tactical Row (Enemy forward cover positions)
    makeCoverWall(id++, 'cover_half', 0.0, 18.0, 5.2, 0.8, '#ffd166'),
    makeCoverWall(id++, 'cover_full', -18.5, 16.5, 6.6, 1.0, '#ff2e88'),
    makeCoverWall(id++, 'cover_full', -15.2, 13.5, 1.0, 5.0, '#ff2e88'),
    makeCoverWall(id++, 'cover_full', 18.5, 16.5, 6.6, 1.0, '#ff2e88'),
    makeCoverWall(id++, 'cover_full', 15.2, 13.5, 1.0, 5.0, '#ff2e88'),
  ];
  if (includeBarrels) {
    obstacles.push(makeBarrel(id++, -21.5, 14.5), makeBarrel(id++, 21.5, -14.5));
  }
  return { id: 'redline', name: 'REDLINE PRO', obstacles };
}

/**
 * Checks whether a 2D floor point (x, z) is at least `clearance` meters away from all living obstacles.
 */
export function isPointClearOfObstacles(x: number, z: number, obstacles: ObstacleEntity[], clearance = 2.0): boolean {
  if (Math.abs(x) > ARENA_WALK_HALF_W - 1.2 || Math.abs(z) > ARENA_WALK_HALF_D - 1.2) return false;
  for (const obs of obstacles) {
    if (!obs.alive) continue;
    const hw = obs.width * 0.5 + clearance;
    const hd = obs.depth * 0.5 + clearance;
    if (Math.abs(x - obs.x) < hw && Math.abs(z - obs.z) < hd) {
      return false;
    }
  }
  return true;
}

// Dedicated CS2 Player Spawn Anchors (South Spawn Zone: clean exits to A-Long, Mid, and B-Site!)
const PLAYER_SPAWN_ANCHORS: ReadonlyArray<Vec2> = [
  { x: 0, y: -32.2 },
  { x: -9.5, y: -32.0 },
  { x: 9.5, y: -32.0 },
  { x: -14.5, y: -31.2 },
  { x: 14.5, y: -31.2 },
];

// Dedicated CS2 Enemy Spawn Anchors (North Spawn Zone: wide spread across far spawn!)
const ENEMY_SPAWN_ANCHORS: ReadonlyArray<Vec2> = [
  { x: 0, y: 32.5 },
  { x: -11.5, y: 32.2 },
  { x: 11.5, y: 32.2 },
  { x: -18.5, y: 31.2 },
  { x: 18.5, y: 31.2 },
  { x: -6.0, y: 33.8 },
  { x: 6.0, y: 33.8 },
  { x: -16.5, y: 29.8 },
  { x: 16.5, y: 29.8 },
];

/**
 * Spawns the player cleanly inside the CS2 South Player Spawn Zone every round/wave.
 */
export function pickPlayerSpawn(obstacles: ObstacleEntity[], rng: () => number = Math.random): { x: number; z: number } {
  const valid = PLAYER_SPAWN_ANCHORS.filter((pt) => isPointClearOfObstacles(pt.x, pt.y, obstacles, 2.0));
  if (valid.length === 0) return { x: 0, z: -32.2 };
  const chosen = valid[Math.floor(rng() * valid.length)];
  return { x: chosen.x, z: chosen.y };
}

/**
 * Spawns bots cleanly spread across the CS2 North Enemy Spawn Zone (~48–56m across the arena!).
 * Once the round begins, bots roam, flank, and peek freely across the entire 56m x 64m arena!
 */
export function pickDistributedBotSpawns(
  count: number,
  playerPos: { x: number; z: number },
  obstacles: ObstacleEntity[],
  rng: () => number = Math.random
): { x: number; z: number }[] {
  const pool = ENEMY_SPAWN_ANCHORS.filter((pt) => isPointClearOfObstacles(pt.x, pt.y, obstacles, 1.9)).map((pt) => ({
    x: pt.x,
    z: pt.y,
    distToPlayer: Math.hypot(pt.x - playerPos.x, pt.y - playerPos.z),
  }));

  const picked: { x: number; z: number }[] = [];
  const usedIndices = new Set<number>();

  for (let k = 0; k < count && usedIndices.size < pool.length; k++) {
    let bestIdx = -1;
    let bestScore = -Infinity;

    for (let i = 0; i < pool.length; i++) {
      if (usedIndices.has(i)) continue;
      const c = pool[i];

      if (picked.length === 0) {
        const score = c.distToPlayer * 0.25 + rng() * 14;
        if (score > bestScore) {
          bestScore = score;
          bestIdx = i;
        }
        continue;
      }

      let minBotDist = Infinity;
      for (const p of picked) {
        const d = Math.hypot(c.x - p.x, c.z - p.z);
        if (d < minBotDist) minBotDist = d;
      }
      if (minBotDist < 4.2) continue;

      const score = minBotDist * 1.4 + rng() * 5;
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }

    if (bestIdx === -1) {
      for (let i = 0; i < pool.length; i++) {
        if (!usedIndices.has(i)) {
          bestIdx = i;
          break;
        }
      }
    }
    if (bestIdx !== -1) {
      usedIndices.add(bestIdx);
      picked.push({ x: pool[bestIdx].x, z: pool[bestIdx].z });
    }
  }

  return picked;
}

/**
 * Picks an open contested Mid / A-Site / B-Site location for floating AK-47 Ammo & Supply Crates!
 */
export function pickPowerupSpawn(
  playerPos: { x: number; z: number },
  obstacles: ObstacleEntity[],
  rng: () => number = Math.random
): { x: number; z: number } {
  for (let tries = 0; tries < 28; tries++) {
    const x = (rng() * 2 - 1) * 28;
    const z = (rng() * 2 - 1) * 18;
    const d = Math.hypot(x - playerPos.x, z - playerPos.z);
    if (d >= 18 && d <= 52 && isPointClearOfObstacles(x, z, obstacles, 2.6)) {
      return { x, z };
    }
  }
  return { x: 0, z: playerPos.z > 0 ? -10 : 10 };
}
