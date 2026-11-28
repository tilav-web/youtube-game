import { computeAimVector3D, computeFighterHitboxes3D, type FighterHitboxPair } from './fighter';
import { ARENA_HALF_D, ARENA_HALF_W } from './maps';
import type {
  FighterHitboxes3D,
  FighterState,
  GrenadeEntity,
  GrenadeThrowMode,
  HitZone,
  ObstacleEntity,
  PowerupEntity,
  SpearEntity,
  Vec3,
  WeaponType,
} from './types';
import { WEAPONS } from './weapons';

export const GRAVITY_3D = 0; // Straight-flying CS2/Matrix pistol bullets
export const DEFLECT_GRAVITY_3D = 14.0;
export const GRENADE_GRAVITY_3D = 18.5; // Authentic CS2 HE frag arc gravity
export const GRENADE_FUSE_SEC = 1.65;
export const GRENADE_BLAST_RADIUS = 7.8;
export const MIN_THROW_SPEED_3D = 92; // Snappier enemy shot floor across the wide 76m x 76m arena
export const MAX_THROW_SPEED_3D = 680; // Crisp supersonic muzzle velocity (~621 m/s Pistol, ~671 m/s AK-47!)
export const SPEAR_CLASH_RADIUS_3D = 0.16;

// Authentic CS2 weapon wall-penetration depth (meters of concrete/steel before bullet stops!)
export const WEAPON_PENETRATION_M: Record<WeaponType, number> = {
  rifle: 1.65, // AK-47 7.62mm rifle caliber: punches cleanly through crates & standard walls!
  neon: 1.25, // Pistol caliber: partial wallbang through 0.78–0.95m walls, blocked by thick 1.45m pillars & steep angles
  knife: 0, // Melee only
  grenade: 0, // Thrown explosive
  triple: 0.95, // Lighter spread pellets: grazes thin 0.78m crouch crates, stopped by concrete walls
  heavy: 2.15, // Magnum high-caliber: punches hard through crates & straight through heavy pillars
  emp: 1.18, // Tactical EMP round: moderate penetration
};

export function isSolidCover(obs: ObstacleEntity): boolean {
  return obs.kind === 'cover_full' || obs.kind === 'cover_half';
}

let nextSpearId = 1;
let nextGrenadeId = 1;

/**
 * Creates a CS2 HE Frag Grenade thrown overhand (LMB long), hybrid (LMB+RMB medium), or underhand (RMB short).
 */
export function createGrenade3D(params: {
  owner: 'p1' | 'p2';
  pos: Vec3;
  facingZ: 1 | -1;
  yaw: number;
  pitch: number;
  shortToss?: boolean;
  throwMode?: GrenadeThrowMode;
}): GrenadeEntity {
  const mode: GrenadeThrowMode = params.throwMode ?? (params.shortToss ? 'short' : 'long');
  const speed = mode === 'short' ? 13.0 : mode === 'medium' ? 20.2 : 27.5;
  const loftAdd = mode === 'short' ? 0.14 : mode === 'medium' ? 0.17 : 0.2;
  const loftPitch = Math.max(-0.35, Math.min(0.85, params.pitch + loftAdd));
  const dir = computeAimVector3D(params.facingZ, params.yaw, loftPitch);

  return {
    id: nextGrenadeId++,
    owner: params.owner,
    x: params.pos.x,
    y: params.pos.y,
    z: params.pos.z,
    vx: dir.x * speed,
    vy: dir.y * speed,
    vz: dir.z * speed,
    fuse: GRENADE_FUSE_SEC,
    maxFuse: GRENADE_FUSE_SEC,
    spin: 0,
    alive: true,
    trail: [{ x: params.pos.x, y: params.pos.y, z: params.pos.z }],
  };
}

/**
 * Predicts the exact 3D CS2 grenade trajectory (including first wall/floor ricochet)
 * while the player holds LMB/RMB with the pin pulled!
 */
export function simulateGrenadeTrajectory3D(
  params: {
    pos: Vec3;
    yaw: number;
    pitch: number;
    throwMode: GrenadeThrowMode;
  },
  obstacles: ObstacleEntity[],
  maxSteps = 44
): { points: Vec3[]; bouncePoint: Vec3 | null; endPoint: Vec3 } {
  const speed = params.throwMode === 'short' ? 13.0 : params.throwMode === 'medium' ? 20.2 : 27.5;
  const loftAdd = params.throwMode === 'short' ? 0.14 : params.throwMode === 'medium' ? 0.17 : 0.2;
  const loftPitch = Math.max(-0.35, Math.min(0.85, params.pitch + loftAdd));
  const dir = computeAimVector3D(1, params.yaw, loftPitch);

  const sim: GrenadeEntity = {
    id: 0,
    owner: 'p1',
    x: params.pos.x,
    y: params.pos.y,
    z: params.pos.z,
    vx: dir.x * speed,
    vy: dir.y * speed,
    vz: dir.z * speed,
    fuse: GRENADE_FUSE_SEC,
    maxFuse: GRENADE_FUSE_SEC,
    spin: 0,
    alive: true,
    trail: [],
  };

  const points: Vec3[] = [{ x: sim.x, y: sim.y, z: sim.z }];
  let bouncePoint: Vec3 | null = null;
  let postBounceSteps = 0;

  for (let i = 0; i < maxSteps && sim.alive; i++) {
    const res = stepGrenade3D(sim, 0.025, obstacles);
    points.push({ x: sim.x, y: sim.y, z: sim.z });
    if (res.bounced && !bouncePoint) {
      bouncePoint = { x: sim.x, y: sim.y, z: sim.z };
    }
    if (bouncePoint) {
      postBounceSteps++;
      if (postBounceSteps >= 12) break;
    }
  }

  return {
    points,
    bouncePoint,
    endPoint: points[points.length - 1] ?? params.pos,
  };
}

/**
 * Steps a 3D CS2 HE Grenade with gravity, floor bounce, rolling friction, and crisp ricochet
 * bouncing off solid cover walls (allowing authentic CS2 bank-shots around corners!).
 */
export function stepGrenade3D(
  g: GrenadeEntity,
  dt: number,
  obstacles: ObstacleEntity[]
): { bounced: boolean; exploded: boolean } {
  if (!g.alive) return { bounced: false, exploded: false };
  let bounced = false;

  g.fuse -= dt;
  g.vy -= GRENADE_GRAVITY_3D * dt;

  const prevX = g.x;
  const prevY = g.y;
  const prevZ = g.z;

  g.x += g.vx * dt;
  g.y += g.vy * dt;
  g.z += g.vz * dt;
  g.spin += Math.hypot(g.vx, g.vy, g.vz) * dt * 1.15;

  // Floor bounce & ground rolling friction
  const floorY = 0.16;
  if (g.y < floorY) {
    g.y = floorY;
    if (Math.abs(g.vy) > 1.8) {
      g.vy = -g.vy * 0.46;
      g.vx *= 0.76;
      g.vz *= 0.76;
      bounced = true;
    } else {
      g.vy = 0;
      const damp = Math.exp(-4.5 * dt);
      g.vx *= damp;
      g.vz *= damp;
    }
  }

  // Arena perimeter boundary bounce
  if (g.x < -ARENA_HALF_W + 0.3) {
    g.x = -ARENA_HALF_W + 0.3;
    g.vx = Math.abs(g.vx) * 0.55;
    bounced = true;
  } else if (g.x > ARENA_HALF_W - 0.3) {
    g.x = ARENA_HALF_W - 0.3;
    g.vx = -Math.abs(g.vx) * 0.55;
    bounced = true;
  }
  if (g.z < -ARENA_HALF_D + 0.3) {
    g.z = -ARENA_HALF_D + 0.3;
    g.vz = Math.abs(g.vz) * 0.55;
    bounced = true;
  } else if (g.z > ARENA_HALF_D - 0.3) {
    g.z = ARENA_HALF_D - 0.3;
    g.vz = -Math.abs(g.vz) * 0.55;
    bounced = true;
  }

  // Solid cover wall / crate 3D ricochet bounce!
  const r = 0.16;
  for (const obs of obstacles) {
    if (!obs.alive) continue;
    const minX = obs.x - obs.width * 0.5 - r;
    const maxX = obs.x + obs.width * 0.5 + r;
    const minY = obs.y - obs.height * 0.5 - r;
    const maxY = obs.y + obs.height * 0.5 + r;
    const minZ = obs.z - obs.depth * 0.5 - r;
    const maxZ = obs.z + obs.depth * 0.5 + r;

    if (g.x >= minX && g.x <= maxX && g.y >= minY && g.y <= maxY && g.z >= minZ && g.z <= maxZ) {
      // Determine which face we crossed from previous position
      if (prevY > maxY) {
        g.y = maxY;
        g.vy = Math.abs(g.vy) * 0.45;
        g.vx *= 0.8;
        g.vz *= 0.8;
      } else if (prevX < minX) {
        g.x = minX;
        g.vx = -Math.abs(g.vx) * 0.56;
        g.vz *= 0.84;
      } else if (prevX > maxX) {
        g.x = maxX;
        g.vx = Math.abs(g.vx) * 0.56;
        g.vz *= 0.84;
      } else if (prevZ < minZ) {
        g.z = minZ;
        g.vz = -Math.abs(g.vz) * 0.56;
        g.vx *= 0.84;
      } else {
        g.z = maxZ;
        g.vz = Math.abs(g.vz) * 0.56;
        g.vx *= 0.84;
      }
      bounced = true;
    }
  }

  g.trail.push({ x: g.x, y: g.y, z: g.z });
  if (g.trail.length > 14) g.trail.shift();

  if (g.fuse <= 0) {
    g.alive = false;
    return { bounced, exploded: true };
  }
  return { bounced, exploded: false };
}

export function createSpear3D(params: {
  owner: 'p1' | 'p2';
  weapon: WeaponType;
  pos: Vec3;
  facingZ: 1 | -1;
  yaw: number;
  pitch: number;
  power: number; // 0..1
  overcharged: boolean;
  colorOverride?: string;
}): SpearEntity {
  const cfg = WEAPONS[params.weapon];
  const p = Math.max(0.05, Math.min(1, params.power));
  const speed =
    (MIN_THROW_SPEED_3D + (MAX_THROW_SPEED_3D - MIN_THROW_SPEED_3D) * p) *
    cfg.speedMult *
    (params.overcharged ? 1.2 : 1.0);

  const dir = computeAimVector3D(params.facingZ, params.yaw, params.pitch);
  return {
    id: nextSpearId++,
    owner: params.owner,
    weapon: params.weapon,
    x: params.pos.x,
    y: params.pos.y,
    z: params.pos.z,
    prevX: params.pos.x,
    prevY: params.pos.y,
    prevZ: params.pos.z,
    vx: dir.x * speed,
    vy: dir.y * speed,
    vz: dir.z * speed,
    spinAngle: 0,
    spinVel: 0,
    length: cfg.length,
    damage: Math.round(cfg.damage * (params.overcharged ? 1.25 : 1.0)),
    gravityScale: cfg.gravityScale,
    clashPower: cfg.clashPower + (params.overcharged ? 2 : 0) + (p >= 0.85 ? 1 : 0),
    color: params.colorOverride ?? cfg.color,
    overcharged: params.overcharged,
    wallbanged: false,
    penetratedObstacleIds: [],
    active: true,
    deflected: false,
    stuck: false,
    age: 0,
    trail: [{ x: params.pos.x, y: params.pos.y, z: params.pos.z }],
    nearMissChecked: { p1: false, p2: false },
    wouldHitUpright: { p1: false, p2: false },
    minLeaningDist: { p1: Infinity, p2: Infinity },
    jumpDodgeChecked: { p1: false, p2: false },
    wouldHitStandingLow: { p1: false, p2: false },
  };
}

export function getSpearDirection3D(sp: SpearEntity): Vec3 {
  const mag = Math.hypot(sp.vx, sp.vy, sp.vz);
  if (mag < 1e-4) return { x: 0, y: 0, z: sp.owner === 'p1' ? 1 : -1 };
  return { x: sp.vx / mag, y: sp.vy / mag, z: sp.vz / mag };
}

export function getSpearSegment3D(sp: SpearEntity): { tail: Vec3; tip: Vec3 } {
  const d = getSpearDirection3D(sp);
  const back = sp.length * 0.55;
  const front = sp.length * 0.45;
  return {
    tail: { x: sp.x - d.x * back, y: sp.y - d.y * back, z: sp.z - d.z * back },
    tip: { x: sp.x + d.x * front, y: sp.y + d.y * front, z: sp.z + d.z * front },
  };
}

export function getSpearSweptSegment3D(sp: SpearEntity): { a: Vec3; b: Vec3 } {
  const d = getSpearDirection3D(sp);
  return {
    a: {
      x: sp.prevX - d.x * sp.length * 0.45,
      y: sp.prevY - d.y * sp.length * 0.45,
      z: sp.prevZ - d.z * sp.length * 0.45,
    },
    b: {
      x: sp.x + d.x * sp.length * 0.48,
      y: sp.y + d.y * sp.length * 0.48,
      z: sp.z + d.z * sp.length * 0.48,
    },
  };
}

export function pointToSegment3DDistSq(p: Vec3, a: Vec3, b: Vec3): number {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const abz = b.z - a.z;
  const lenSq = abx * abx + aby * aby + abz * abz;
  if (lenSq <= 1e-8) {
    const dx = p.x - a.x;
    const dy = p.y - a.y;
    const dz = p.z - a.z;
    return dx * dx + dy * dy + dz * dz;
  }
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby + (p.z - a.z) * abz) / lenSq));
  const cx = a.x + abx * t;
  const cy = a.y + aby * t;
  const cz = a.z + abz * t;
  const dx = p.x - cx;
  const dy = p.y - cy;
  const dz = p.z - cz;
  return dx * dx + dy * dy + dz * dz;
}

export function segmentToSegment3DDistSq(p1: Vec3, q1: Vec3, p2: Vec3, q2: Vec3): number {
  const d1x = q1.x - p1.x;
  const d1y = q1.y - p1.y;
  const d1z = q1.z - p1.z;
  const d2x = q2.x - p2.x;
  const d2y = q2.y - p2.y;
  const d2z = q2.z - p2.z;
  const rx = p1.x - p2.x;
  const ry = p1.y - p2.y;
  const rz = p1.z - p2.z;

  const a = d1x * d1x + d1y * d1y + d1z * d1z;
  const e = d2x * d2x + d2y * d2y + d2z * d2z;
  const f = d2x * rx + d2y * ry + d2z * rz;

  let s = 0;
  let t = 0;

  if (a <= 1e-8 && e <= 1e-8) {
    return rx * rx + ry * ry + rz * rz;
  }
  if (a <= 1e-8) {
    t = Math.max(0, Math.min(1, f / e));
  } else {
    const c = d1x * rx + d1y * ry + d1z * rz;
    if (e <= 1e-8) {
      s = Math.max(0, Math.min(1, -c / a));
    } else {
      const b = d1x * d2x + d1y * d2y + d1z * d2z;
      const denom = a * e - b * b;
      s = denom !== 0 ? Math.max(0, Math.min(1, (b * f - c * e) / denom)) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = Math.max(0, Math.min(1, -c / a));
      } else if (t > 1) {
        t = 1;
        s = Math.max(0, Math.min(1, (b - c) / a));
      }
    }
  }

  const c1x = p1.x + d1x * s;
  const c1y = p1.y + d1y * s;
  const c1z = p1.z + d1z * s;
  const c2x = p2.x + d2x * t;
  const c2y = p2.y + d2y * t;
  const c2z = p2.z + d2z * t;
  const dx = c1x - c2x;
  const dy = c1y - c2y;
  const dz = c1z - c2z;
  return dx * dx + dy * dy + dz * dz;
}

/**
 * Exact 3D segment vs AABB slab intersection returning both entry and unclamped exit `t`
 * so CS2 thickness-based wallbang penetration measures true geometric distance through the wall.
 */
export function segmentIntersectsAABB3DFull(
  a: Vec3,
  b: Vec3,
  min: Vec3,
  max: Vec3
): { hit: boolean; tEnter: number; tExit: number } {
  let rawTMin = -Infinity;
  let rawTMax = Infinity;

  const checkAxis = (start: number, end: number, boxMin: number, boxMax: number): boolean => {
    const d = end - start;
    if (Math.abs(d) < 1e-8) {
      return start >= boxMin && start <= boxMax;
    }
    let t1 = (boxMin - start) / d;
    let t2 = (boxMax - start) / d;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    rawTMin = Math.max(rawTMin, t1);
    rawTMax = Math.min(rawTMax, t2);
    return rawTMin <= rawTMax;
  };

  if (
    !checkAxis(a.x, b.x, min.x, max.x) ||
    !checkAxis(a.y, b.y, min.y, max.y) ||
    !checkAxis(a.z, b.z, min.z, max.z)
  ) {
    return { hit: false, tEnter: 1, tExit: 1 };
  }

  if (rawTMax < 0 || rawTMin > 1) {
    return { hit: false, tEnter: 1, tExit: 1 };
  }

  return {
    hit: true,
    tEnter: Math.max(0, rawTMin),
    tExit: rawTMax,
  };
}

/**
 * Exact 3D segment vs AABB slab intersection test (eliminates tunneling and inflated Z ghost walls).
 */
export function segmentIntersectsAABB3D(
  a: Vec3,
  b: Vec3,
  min: Vec3,
  max: Vec3
): { hit: boolean; t: number } {
  const res = segmentIntersectsAABB3DFull(a, b, min, max);
  return { hit: res.hit, t: res.tEnter };
}

/**
 * Checks whether a clear 3D Line-of-Sight exists between `from` and `to` without hitting solid cover.
 */
export function hasLineOfSight3D(
  from: Vec3,
  to: Vec3,
  obstacles: ObstacleEntity[],
  includeShields = false
): boolean {
  for (const obs of obstacles) {
    if (!obs.alive) continue;
    if (!isSolidCover(obs) && !(includeShields && obs.kind === 'shield')) continue;
    const min: Vec3 = {
      x: obs.x - obs.width * 0.5,
      y: obs.y - obs.height * 0.5,
      z: obs.z - obs.depth * 0.5,
    };
    const max: Vec3 = {
      x: obs.x + obs.width * 0.5,
      y: obs.y + obs.height * 0.5,
      z: obs.z + obs.depth * 0.5,
    };
    const res = segmentIntersectsAABB3DFull(from, to, min, max);
    if (res.hit && res.tEnter < 0.995) {
      return false;
    }
  }
  return true;
}

export function stepSpear3D(sp: SpearEntity, dt: number, windAccelX = 0): void {
  if (sp.stuck) {
    sp.age += dt;
    return;
  }

  sp.prevX = sp.x;
  sp.prevY = sp.y;
  sp.prevZ = sp.z;
  sp.age += dt;

  sp.vx += windAccelX * dt;
  const g = sp.deflected ? DEFLECT_GRAVITY_3D : GRAVITY_3D * sp.gravityScale;
  sp.vy -= g * dt;
  sp.x += sp.vx * dt;
  sp.y += sp.vy * dt;
  sp.z += sp.vz * dt;

  if (sp.deflected) {
    sp.spinAngle += sp.spinVel * dt;
  }

  sp.trail.push({ x: sp.x, y: sp.y, z: sp.z });
  if (sp.trail.length > 9) sp.trail.shift();

  if (sp.y <= 0.05 && Math.abs(sp.x) <= ARENA_HALF_W + 2 && Math.abs(sp.z) <= ARENA_HALF_D + 2) {
    sp.y = 0.05;
    sp.vx = 0;
    sp.vy = 0;
    sp.vz = 0;
    sp.active = false;
    sp.stuck = true;
    sp.age = 99;
  }
}

export interface ClashOutcome3D {
  occurred: boolean;
  point: Vec3;
  winner: 'both' | 'a' | 'b';
}

export function resolveSpearClash3D(a: SpearEntity, b: SpearEntity): ClashOutcome3D {
  if (!a.active || !b.active || a.deflected || b.deflected || a.owner === b.owner) {
    return { occurred: false, point: { x: 0, y: 0, z: 0 }, winner: 'both' };
  }

  const segA = getSpearSweptSegment3D(a);
  const segB = getSpearSweptSegment3D(b);
  const distSq = segmentToSegment3DDistSq(segA.a, segA.b, segB.a, segB.b);

  if (distSq > SPEAR_CLASH_RADIUS_3D * SPEAR_CLASH_RADIUS_3D) {
    return { occurred: false, point: { x: 0, y: 0, z: 0 }, winner: 'both' };
  }

  const point = { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5, z: (a.z + b.z) * 0.5 };

  if (a.clashPower > b.clashPower) {
    deflectSpear3D(b, 1);
    a.clashPower = Math.max(1, a.clashPower - 1);
    return { occurred: true, point, winner: 'a' };
  }
  if (b.clashPower > a.clashPower) {
    deflectSpear3D(a, -1);
    b.clashPower = Math.max(1, b.clashPower - 1);
    return { occurred: true, point, winner: 'b' };
  }

  deflectSpear3D(a, -1);
  deflectSpear3D(b, 1);
  return { occurred: true, point, winner: 'both' };
}

export function deflectSpear3D(sp: SpearEntity, side: 1 | -1): void {
  sp.active = false;
  sp.deflected = true;
  sp.vx = side * (4.5 + Math.random() * 3.5);
  sp.vy = 5.5 + Math.random() * 2.5;
  sp.vz = -sp.vz * 0.25;
  sp.spinVel = side * 12;
}

export function testSpearHitbox3D(sp: SpearEntity, hb: FighterHitboxes3D): HitZone | null {
  const seg = getSpearSweptSegment3D(sp);
  const bulletPad = 0.025;

  if (pointToSegment3DDistSq(hb.headCenter, seg.a, seg.b) <= (hb.headRadius + bulletPad) ** 2) {
    return 'head';
  }
  const armR2 = (hb.armRadius + bulletPad) ** 2;
  if (
    segmentToSegment3DDistSq(seg.a, seg.b, hb.torsoA, hb.torsoB) <= (hb.torsoRadius + bulletPad) ** 2 ||
    segmentToSegment3DDistSq(seg.a, seg.b, hb.leftShoulder, hb.rightShoulder) <= armR2
  ) {
    return 'torso';
  }
  const legR2 = (hb.limbRadius + bulletPad) ** 2;
  if (
    segmentToSegment3DDistSq(seg.a, seg.b, hb.legBackFoot, hb.legBackKnee) <= legR2 ||
    segmentToSegment3DDistSq(seg.a, seg.b, hb.legBackKnee, hb.hip) <= legR2 ||
    segmentToSegment3DDistSq(seg.a, seg.b, hb.legFrontFoot, hb.legFrontKnee) <= legR2 ||
    segmentToSegment3DDistSq(seg.a, seg.b, hb.legFrontKnee, hb.hip) <= legR2
  ) {
    return 'legs';
  }
  if (
    segmentToSegment3DDistSq(seg.a, seg.b, hb.leftShoulder, hb.leftElbow) <= armR2 ||
    segmentToSegment3DDistSq(seg.a, seg.b, hb.leftElbow, hb.offHand) <= armR2 ||
    segmentToSegment3DDistSq(seg.a, seg.b, hb.rightShoulder, hb.rightElbow) <= armR2 ||
    segmentToSegment3DDistSq(seg.a, seg.b, hb.rightElbow, hb.spearHand) <= armR2
  ) {
    return 'arms';
  }
  return null;
}

export function testSpearHitsFighter3D(
  sp: SpearEntity,
  fighter: FighterState,
  cachedLiveHb?: FighterHitboxes3D
): HitZone | null {
  if (!sp.active || sp.deflected || sp.stuck || !fighter.alive || sp.owner === fighter.id) return null;
  const hb = cachedLiveHb ?? computeFighterHitboxes3D(fighter);
  return testSpearHitbox3D(sp, hb);
}

export function evaluateMatrixNearMiss3D(
  sp: SpearEntity,
  fighter: FighterState,
  cached?: FighterHitboxPair
): boolean {
  if (!sp.active || sp.deflected || sp.stuck || !fighter.alive || sp.owner === fighter.id || sp.nearMissChecked[fighter.id]) {
    return false;
  }

  const seg = getSpearSweptSegment3D(sp);
  if (fighter.leanProgress >= 0.42 || Math.abs(fighter.sideLean) >= 0.35) {
    const uprightHb =
      cached?.upright ??
      computeFighterHitboxes3D(fighter, 0, {
        ignoreJump: true,
        ignoreCrouch: true,
        sideLeanOverride: 0,
      });
    const hitUpright = testSpearHitbox3D(sp, uprightHb);
    if (hitUpright === 'head' || hitUpright === 'torso') {
      sp.wouldHitUpright[fighter.id] = true;
    }
    const liveHb = cached?.live ?? computeFighterHitboxes3D(fighter);
    const dHead = Math.sqrt(pointToSegment3DDistSq(liveHb.headCenter, seg.a, seg.b));
    const dTorso = Math.sqrt(segmentToSegment3DDistSq(seg.a, seg.b, liveHb.torsoA, liveHb.torsoB));
    sp.minLeaningDist[fighter.id] = Math.min(sp.minLeaningDist[fighter.id], dHead, dTorso);
  }

  const horizSpeed = Math.hypot(sp.vx, sp.vz);
  const passedDot = (sp.x - fighter.x) * sp.vx + (sp.z - fighter.z) * sp.vz;
  const passed = horizSpeed > 0.1 && passedDot > 0.9 * fighter.scale * horizSpeed;

  if (passed && sp.wouldHitUpright[fighter.id]) {
    sp.nearMissChecked[fighter.id] = true;
    if (sp.minLeaningDist[fighter.id] < 1.8 * fighter.scale) {
      return true;
    }
  }
  return false;
}

export function evaluateJumpNearMiss3D(
  sp: SpearEntity,
  fighter: FighterState,
  cachedUprightHb?: FighterHitboxes3D
): boolean {
  if (!sp.active || sp.deflected || sp.stuck || !fighter.alive || sp.owner === fighter.id || sp.jumpDodgeChecked[fighter.id]) {
    return false;
  }

  if (fighter.jumpY > 0.32) {
    const standingHb =
      cachedUprightHb ?? computeFighterHitboxes3D(fighter, 0, { ignoreJump: true, ignoreCrouch: true });
    const hit = testSpearHitbox3D(sp, standingHb);
    if (hit === 'legs' || hit === 'torso') {
      sp.wouldHitStandingLow[fighter.id] = true;
    }
  }

  const horizSpeed = Math.hypot(sp.vx, sp.vz);
  const passedDot = (sp.x - fighter.x) * sp.vx + (sp.z - fighter.z) * sp.vz;
  const passed = horizSpeed > 0.1 && passedDot > 0.9 * fighter.scale * horizSpeed;

  if (passed && sp.wouldHitStandingLow[fighter.id]) {
    sp.jumpDodgeChecked[fighter.id] = true;
    return true;
  }
  return false;
}

export type ObstacleHitResultKind =
  | 'none'
  | 'shield_block'
  | 'shield_break'
  | 'barrel_explode'
  | 'cover_block'
  | 'cover_wallbang';

export interface ObstacleSweepProbe {
  hit: boolean;
  tEnter: number;
  tExit: number;
  hitPoint: Vec3;
  exitPoint: Vec3;
  thickness: number;
}

/**
 * Pure non-mutating swept AABB probe for ordering bullet hits against cover walls, obstacles, and fighters.
 */
export function probeSpearObstacle3D(sp: SpearEntity, obs: ObstacleEntity): ObstacleSweepProbe {
  const zero: Vec3 = { x: sp.x, y: sp.y, z: sp.z };
  if (!sp.active || sp.deflected || !obs.alive) {
    return { hit: false, tEnter: 1, tExit: 1, hitPoint: zero, exitPoint: zero, thickness: 0 };
  }
  if (sp.penetratedObstacleIds.includes(obs.id)) {
    return { hit: false, tEnter: 1, tExit: 1, hitPoint: zero, exitPoint: zero, thickness: 0 };
  }

  const seg = getSpearSweptSegment3D(sp);
  const pad = isSolidCover(obs) ? 0.025 : 0.07;

  const min: Vec3 = {
    x: obs.x - obs.width * 0.5 - pad,
    y: obs.y - obs.height * 0.5 - pad,
    z: obs.z - obs.depth * 0.5 - pad,
  };
  const max: Vec3 = {
    x: obs.x + obs.width * 0.5 + pad,
    y: obs.y + obs.height * 0.5 + pad,
    z: obs.z + obs.depth * 0.5 + pad,
  };

  const res = segmentIntersectsAABB3DFull(seg.a, seg.b, min, max);
  if (!res.hit) {
    return { hit: false, tEnter: 1, tExit: 1, hitPoint: zero, exitPoint: zero, thickness: 0 };
  }

  const dx = seg.b.x - seg.a.x;
  const dy = seg.b.y - seg.a.y;
  const dz = seg.b.z - seg.a.z;
  const segLen = Math.hypot(dx, dy, dz);
  const hitPoint: Vec3 = {
    x: seg.a.x + dx * res.tEnter,
    y: seg.a.y + dy * res.tEnter,
    z: seg.a.z + dz * res.tEnter,
  };
  const exitPoint: Vec3 = {
    x: seg.a.x + dx * res.tExit,
    y: seg.a.y + dy * res.tExit,
    z: seg.a.z + dz * res.tExit,
  };
  const thickness = Math.max(0.05, (res.tExit - res.tEnter) * segLen);
  return { hit: true, tEnter: res.tEnter, tExit: res.tExit, hitPoint, exitPoint, thickness };
}

/**
 * Resolves a confirmed bullet-vs-obstacle collision, including CS2 thickness-based pistol wallbangs!
 */
export function resolveSpearObstacleHit3D(
  sp: SpearEntity,
  obs: ObstacleEntity,
  probe: ObstacleSweepProbe
): ObstacleHitResultKind {
  if (!probe.hit) return 'none';

  if (obs.kind === 'barrel') {
    obs.alive = false;
    sp.active = false;
    sp.x = probe.hitPoint.x;
    sp.y = probe.hitPoint.y;
    sp.z = probe.hitPoint.z;
    return 'barrel_explode';
  }

  if (isSolidCover(obs)) {
    obs.flashTimer = 0.08;
    const penPower = WEAPON_PENETRATION_M[sp.weapon] + (sp.overcharged ? 0.35 : 0);
    // Allow at most 1 wallbang penetration per pistol bullet; heavy walls or steep angles stop the round cold!
    if (!sp.wallbanged && probe.thickness < penPower) {
      const retain = Math.max(0.18, Math.min(0.68, 1 - probe.thickness / penPower));
      sp.damage = Math.max(4, Math.round(sp.damage * retain));
      sp.wallbanged = true;
      sp.penetratedObstacleIds.push(obs.id);
      sp.overcharged = false;
      sp.clashPower = Math.max(1, sp.clashPower - 1);
      return 'cover_wallbang';
    }
    sp.active = false;
    sp.stuck = false;
    sp.age = 99;
    sp.x = probe.hitPoint.x;
    sp.y = probe.hitPoint.y;
    sp.z = probe.hitPoint.z;
    sp.vx = 0;
    sp.vy = 0;
    sp.vz = 0;
    return 'cover_block';
  }

  obs.flashTimer = 0.18;
  obs.hp -= sp.weapon === 'heavy' || sp.overcharged ? 2 : 1;
  if (obs.hp <= 0) {
    obs.alive = false;
    if (sp.weapon !== 'heavy' && !sp.overcharged) {
      deflectSpear3D(sp, sp.vx >= 0 ? -1 : 1);
    }
    return 'shield_break';
  }
  deflectSpear3D(sp, sp.vx >= 0 ? -1 : 1);
  return 'shield_block';
}

export function testSpearObstacle3D(sp: SpearEntity, obs: ObstacleEntity): ObstacleHitResultKind {
  const probe = probeSpearObstacle3D(sp, obs);
  return resolveSpearObstacleHit3D(sp, obs, probe);
}

export function testSpearHitsPowerup3D(sp: SpearEntity, pu: PowerupEntity): boolean {
  if (!sp.active || sp.deflected || sp.stuck || !pu.alive || sp.owner !== 'p1') return false;
  const seg = getSpearSweptSegment3D(sp);
  const hitR = pu.radius + 0.12;
  return pointToSegment3DDistSq({ x: pu.x, y: pu.y, z: pu.z }, seg.a, seg.b) <= hitR * hitR;
}

export interface WorldRaycastResult {
  point: Vec3;
  kind: 'bullet' | 'obstacle' | 'enemy' | 'powerup' | 'none';
  distance: number;
}

/**
 * Raycasts from the camera crosshair ray against incoming enemy bullets (for accurate close-range parries),
 * floating powerup drops, living 3D obstacles, and enemies.
 */
export function raycastCrosshairTarget3D(params: {
  origin: Vec3;
  dir: Vec3;
  maxDist: number;
  enemies: FighterState[];
  obstacles: ObstacleEntity[];
  spears: SpearEntity[];
  powerups?: PowerupEntity[];
  defaultZ: number;
}): WorldRaycastResult {
  const { origin, dir, maxDist, enemies, obstacles, spears, powerups = [], defaultZ } = params;
  const end: Vec3 = {
    x: origin.x + dir.x * maxDist,
    y: origin.y + dir.y * maxDist,
    z: origin.z + dir.z * maxDist,
  };

  let bestDist = maxDist;
  let bestKind: WorldRaycastResult['kind'] = 'none';
  let bestPoint: Vec3 | null = null;

  // 1. Incoming enemy bullets along crosshair ray (eliminates close-range parry parallax!)
  for (const sp of spears) {
    if (!sp.active || sp.deflected || sp.owner === 'p1') continue;
    const toX = sp.x - origin.x;
    const toY = sp.y - origin.y;
    const toZ = sp.z - origin.z;
    const proj = toX * dir.x + toY * dir.y + toZ * dir.z;
    if (proj <= 1.2 || proj >= bestDist) continue;
    const cx = origin.x + dir.x * proj;
    const cy = origin.y + dir.y * proj;
    const cz = origin.z + dir.z * proj;
    const perpDistSq = (sp.x - cx) ** 2 + (sp.y - cy) ** 2 + (sp.z - cz) ** 2;
    if (perpDistSq <= 0.34 * 0.34) {
      bestDist = proj;
      bestKind = 'bullet';
      bestPoint = { x: sp.x, y: sp.y, z: sp.z };
    }
  }

  // 1b. Floating supply powerup crates in enemy zone
  for (const pu of powerups) {
    if (!pu.alive) continue;
    const toX = pu.x - origin.x;
    const toY = pu.y - origin.y;
    const toZ = pu.z - origin.z;
    const proj = toX * dir.x + toY * dir.y + toZ * dir.z;
    if (proj <= 1.5 || proj >= bestDist) continue;
    const cx = origin.x + dir.x * proj;
    const cy = origin.y + dir.y * proj;
    const cz = origin.z + dir.z * proj;
    const hitR = pu.radius + 0.14;
    const perpDistSq = (pu.x - cx) ** 2 + (pu.y - cy) ** 2 + (pu.z - cz) ** 2;
    if (perpDistSq <= hitR * hitR) {
      bestDist = proj;
      bestKind = 'powerup';
      bestPoint = { x: pu.x, y: pu.y, z: pu.z };
    }
  }

  // 2. Living 3D obstacles (shields & explosive barrels)
  for (const obs of obstacles) {
    if (!obs.alive) continue;
    const min: Vec3 = {
      x: obs.x - obs.width * 0.5,
      y: obs.y - obs.height * 0.5,
      z: obs.z - obs.depth * 0.5,
    };
    const max: Vec3 = {
      x: obs.x + obs.width * 0.5,
      y: obs.y + obs.height * 0.5,
      z: obs.z + obs.depth * 0.5,
    };
    const res = segmentIntersectsAABB3D(origin, end, min, max);
    if (res.hit) {
      const d = res.t * maxDist;
      if (d > 0.5 && d < bestDist) {
        bestDist = d;
        bestKind = 'obstacle';
        bestPoint = {
          x: origin.x + dir.x * d,
          y: origin.y + dir.y * d,
          z: origin.z + dir.z * d,
        };
      }
    }
  }

  // 3. Living enemies (bounding box around fighter silhouette)
  for (const e of enemies) {
    if (!e.alive) continue;
    const s = e.scale;
    const min: Vec3 = {
      x: e.x - 0.55 * s,
      y: e.groundY + e.jumpY,
      z: e.z - 0.55 * s,
    };
    const max: Vec3 = {
      x: e.x + 0.55 * s,
      y: e.groundY + e.jumpY + 2.05 * s,
      z: e.z + 0.55 * s,
    };
    const res = segmentIntersectsAABB3D(origin, end, min, max);
    if (res.hit) {
      const d = res.t * maxDist;
      if (d > 0.5 && d < bestDist) {
        bestDist = d;
        bestKind = 'enemy';
        bestPoint = {
          x: origin.x + dir.x * d,
          y: origin.y + dir.y * d,
          z: origin.z + dir.z * d,
        };
      }
    }
  }

  if (bestPoint) {
    return { point: bestPoint, kind: bestKind, distance: bestDist };
  }

  // Fallback: 360° ray projection (hits arena floor if aiming downward, otherwise projects forward along aim ray)
  let fallbackDist = Math.min(maxDist, 55);
  if (dir.y < -0.02) {
    const floorT = (0.08 - origin.y) / dir.y;
    if (floorT > 1 && floorT < fallbackDist) fallbackDist = floorT;
  } else if (dir.z > 0.35 && defaultZ > origin.z + 2) {
    fallbackDist = Math.max(4, Math.min(maxDist, (defaultZ - origin.z) / dir.z));
  }
  return {
    point: {
      x: origin.x + dir.x * fallbackDist,
      y: Math.max(0.08, origin.y + dir.y * fallbackDist),
      z: origin.z + dir.z * fallbackDist,
    },
    kind: 'none',
    distance: fallbackDist,
  };
}

export function predictTrajectoryPoints3D(
  start: Vec3,
  facingZ: 1 | -1,
  yaw: number,
  pitch: number,
  power: number,
  weapon: WeaponType,
  overcharged: boolean,
  windAccelX: number,
  steps: number,
  stepDt = 0.055
): Vec3[] {
  const cfg = WEAPONS[weapon];
  const p = Math.max(0.18, Math.min(1, power));
  const speed =
    (MIN_THROW_SPEED_3D + (MAX_THROW_SPEED_3D - MIN_THROW_SPEED_3D) * p) *
    cfg.speedMult *
    (overcharged ? 1.2 : 1.0);

  const dir = computeAimVector3D(facingZ, yaw, pitch);
  let x = start.x;
  let y = start.y;
  let z = start.z;
  let vx = dir.x * speed;
  let vy = dir.y * speed;
  const vz = dir.z * speed;

  const pts: Vec3[] = [];
  for (let i = 0; i < steps; i++) {
    vx += windAccelX * stepDt;
    vy -= GRAVITY_3D * cfg.gravityScale * stepDt;
    x += vx * stepDt;
    y += vy * stepDt;
    z += vz * stepDt;
    if (y < 0.04) break;
    pts.push({ x, y, z });
  }
  return pts;
}
