import { computeAimVector3D, computeFighterHitboxes3D } from './fighter';
import type { FighterHitboxes3D, FighterState, HitZone, ObstacleEntity, SpearEntity, Vec3, WeaponType } from './types';
import { WEAPONS } from './weapons';

export const GRAVITY_3D = 0; // Straight-flying Matrix pistol bullets (no gravity drop!)
export const DEFLECT_GRAVITY_3D = 14.0; // Deflected bullet debris falls naturally
export const MIN_THROW_SPEED_3D = 26; // m/s (enemy bullets travel smoothly so dodging feels awesome!)
export const MAX_THROW_SPEED_3D = 44; // m/s (crisp straight player pistol round)
export const SPEAR_CLASH_RADIUS_3D = 0.16; // tight, realistic 3D bullet-vs-bullet clash radius (bullets pass cleanly unless aimed directly!)

let nextSpearId = 1;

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
  const p = Math.max(0.18, Math.min(1, params.power));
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
    active: true,
    deflected: false,
    stuck: false,
    hasSplit: false,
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
    a: { x: sp.prevX - d.x * sp.length * 0.45, y: sp.prevY - d.y * sp.length * 0.45, z: sp.prevZ - d.z * sp.length * 0.45 },
    b: { x: sp.x + d.x * sp.length * 0.48, y: sp.y + d.y * sp.length * 0.48, z: sp.z + d.z * sp.length * 0.48 },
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

/**
 * Exact minimum squared distance between two 3D line segments (p1-q1) and (p2-q2).
 */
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

export function stepSpear3D(sp: SpearEntity, dt: number, windAccelX: number): void {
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

  // Floor hit -> vanish into deck sparks
  if (sp.y <= 0.05 && Math.abs(sp.x) <= 8.0) {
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

  // 1. Exact drawn head sphere
  if (pointToSegment3DDistSq(hb.headCenter, seg.a, seg.b) <= (hb.headRadius + bulletPad) ** 2) {
    return 'head';
  }
  // 2. Exact spine & shoulder torso capsules (narrows naturally on Shift+A/D shoulder twist!)
  const armR2 = (hb.armRadius + bulletPad) ** 2;
  if (
    segmentToSegment3DDistSq(seg.a, seg.b, hb.torsoA, hb.torsoB) <= (hb.torsoRadius + bulletPad) ** 2 ||
    segmentToSegment3DDistSq(seg.a, seg.b, hb.leftShoulder, hb.rightShoulder) <= armR2
  ) {
    return 'torso';
  }
  // 3. Exact articulated legs (foot -> knee -> hip on both legs)
  const legR2 = (hb.limbRadius + bulletPad) ** 2;
  if (
    segmentToSegment3DDistSq(seg.a, seg.b, hb.legBackFoot, hb.legBackKnee) <= legR2 ||
    segmentToSegment3DDistSq(seg.a, seg.b, hb.legBackKnee, hb.hip) <= legR2 ||
    segmentToSegment3DDistSq(seg.a, seg.b, hb.legFrontFoot, hb.legFrontKnee) <= legR2 ||
    segmentToSegment3DDistSq(seg.a, seg.b, hb.legFrontKnee, hb.hip) <= legR2
  ) {
    return 'legs';
  }
  // 4. Exact articulated arms (shoulder -> elbow -> hand on both arms)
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

export function testSpearHitsFighter3D(sp: SpearEntity, fighter: FighterState): HitZone | null {
  if (!sp.active || sp.deflected || !fighter.alive || sp.owner === fighter.id) return null;
  const hb = computeFighterHitboxes3D(fighter);
  return testSpearHitbox3D(sp, hb);
}

export function evaluateMatrixNearMiss3D(sp: SpearEntity, fighter: FighterState): boolean {
  if (!fighter.alive || sp.owner === fighter.id || sp.nearMissChecked[fighter.id]) return false;

  const seg = getSpearSweptSegment3D(sp);
  if (fighter.leanProgress >= 0.42 || Math.abs(fighter.sideLean) >= 0.35) {
    const uprightHb = computeFighterHitboxes3D(fighter, 0, {
      ignoreJump: true,
      ignoreCrouch: true,
      sideLeanOverride: 0,
    });
    const hitUpright = testSpearHitbox3D(sp, uprightHb);
    if (hitUpright === 'head' || hitUpright === 'torso') {
      sp.wouldHitUpright[fighter.id] = true;
    }
    const liveHb = computeFighterHitboxes3D(fighter);
    const dHead = Math.sqrt(pointToSegment3DDistSq(liveHb.headCenter, seg.a, seg.b));
    const dTorso = Math.sqrt(segmentToSegment3DDistSq(seg.a, seg.b, liveHb.torsoA, liveHb.torsoB));
    sp.minLeaningDist[fighter.id] = Math.min(sp.minLeaningDist[fighter.id], dHead, dTorso);
  }

  const passed =
    (sp.vz > 0 && sp.z > fighter.z + 0.9 * fighter.scale) ||
    (sp.vz < 0 && sp.z < fighter.z - 0.9 * fighter.scale);

  if (passed && sp.wouldHitUpright[fighter.id]) {
    sp.nearMissChecked[fighter.id] = true;
    if (sp.minLeaningDist[fighter.id] < 1.8 * fighter.scale) {
      return true;
    }
  }
  return false;
}

export function evaluateJumpNearMiss3D(sp: SpearEntity, fighter: FighterState): boolean {
  if (!fighter.alive || sp.owner === fighter.id || sp.jumpDodgeChecked[fighter.id]) return false;

  if (fighter.jumpY > 0.32) {
    const standingHb = computeFighterHitboxes3D(fighter, 0, { ignoreJump: true, ignoreCrouch: true });
    const hit = testSpearHitbox3D(sp, standingHb);
    if (hit === 'legs' || hit === 'torso') {
      sp.wouldHitStandingLow[fighter.id] = true;
    }
  }

  const passed =
    (sp.vz > 0 && sp.z > fighter.z + 0.9 * fighter.scale) ||
    (sp.vz < 0 && sp.z < fighter.z - 0.9 * fighter.scale);

  if (passed && sp.wouldHitStandingLow[fighter.id]) {
    sp.jumpDodgeChecked[fighter.id] = true;
    return true;
  }
  return false;
}

export function splitTripleSpear3D(sp: SpearEntity): SpearEntity[] {
  if (sp.weapon !== 'triple' || sp.hasSplit || !sp.active) return [];
  sp.hasSplit = true;

  const speed = Math.hypot(sp.vx, sp.vy, sp.vz);
  const baseYaw = Math.atan2(sp.vx, sp.vz);
  const basePitch = Math.asin(Math.max(-0.98, Math.min(0.98, sp.vy / Math.max(1e-4, speed))));
  const offsets = [-0.075, 0.075];

  return offsets.map((dyaw) => {
    const y = baseYaw + dyaw;
    const cosP = Math.cos(basePitch);
    return {
      ...sp,
      id: nextSpearId++,
      vx: Math.sin(y) * cosP * speed,
      vy: Math.sin(basePitch) * speed,
      vz: Math.cos(y) * cosP * speed,
      hasSplit: true,
      trail: [{ x: sp.x, y: sp.y, z: sp.z }],
      nearMissChecked: { p1: false, p2: false },
      wouldHitUpright: { p1: false, p2: false },
      minLeaningDist: { p1: Infinity, p2: Infinity },
      jumpDodgeChecked: { p1: false, p2: false },
      wouldHitStandingLow: { p1: false, p2: false },
    };
  });
}

export function testSpearObstacle3D(
  sp: SpearEntity,
  obs: ObstacleEntity
): 'none' | 'ricochet' | 'shield_block' | 'shield_break' | 'barrel_explode' {
  if (!sp.active || !obs.alive) return 'none';
  const tip = getSpearSegment3D(sp).tip;

  const inX = Math.abs(tip.x - obs.x) <= obs.width * 0.5 + 0.12;
  const inY = Math.abs(tip.y - obs.y) <= obs.height * 0.5 + 0.12;
  const inZ = Math.abs(tip.z - obs.z) <= obs.depth * 0.5 + 0.55;
  if (!inX || !inY || !inZ) return 'none';

  if (obs.kind === 'barrel') {
    obs.alive = false;
    sp.active = false;
    return 'barrel_explode';
  }

  if (obs.kind === 'ricochet') {
    sp.vz = -sp.vz * 0.85;
    sp.vy = Math.abs(sp.vy) * 0.6 + 2.5;
    obs.flashTimer = 0.2;
    return 'ricochet';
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
