import type { FighterHitboxes3D, FighterId, FighterSkeleton3D, FighterState, ObstacleEntity, Vec3 } from './types';

export const MATRIX_MAX_LEAN_RAD = (82 * Math.PI) / 180;
export const STAMINA_DRAIN_PER_SEC = 1 / 1.15;
export const STAMINA_REGEN_PER_SEC = 0.62;
export const STAMINA_REGEN_DELAY = 0.3;

// CS2 Jump physics in meters (peak ~1.3m)
export const JUMP_VELOCITY_3D = 7.6;
export const JUMP_GRAVITY_3D = 22.0;
export const JUMP_BUFFER_WINDOW = 0.12;

// CS2 Ground & Air Movement physics (crisp counter-strafing, no ice-skating!)
export const CS_MAX_SPEED = 5.4; // m/s standing run
export const CS_CROUCH_SPEED = 2.3; // m/s CS2 crouch-walk
export const CS_GROUND_ACCEL = 74.0; // m/s^2 authentic CS2 snappy acceleration (reaches full 5.4 m/s!)
export const CS_GROUND_FRICTION = 10.5; // 1/s crisp stop on release / counter-strafe
export const CS_AIR_ACCEL = 9.0; // m/s^2 CS2 air-strafe control
export const BRIDGE_WALK_HALF_X = 6.4; // meters inside wide arena guardrails

/**
 * Returns the two floor boundary Z-lines separating Player territory and Bot territory
 * with a clearly visible neutral middle gap:  Player |   gap   | Bots
 */
export function getArenaZoneLines(arenaDistance: number): { p1MaxZ: number; p2MinZ: number } {
  const midZ = arenaDistance * 0.5;
  // 1.5x wider neutral separation gap between Player (green line) and Bots (pink line)
  const halfGap = Math.max(3.9, Math.min(6.3, arenaDistance * 0.21));
  const p1MaxZ = Math.max(4, midZ - halfGap);
  const p2MinZ = Math.min(arenaDistance - 4, midZ + halfGap);
  return { p1MaxZ, p2MinZ };
}

export interface FighterMoveBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  obstacles?: ObstacleEntity[];
}

export function createFighter(params: {
  id: FighterId;
  name: string;
  x?: number;
  groundY?: number;
  z: number;
  facingZ: 1 | -1;
  color: string;
  glow: string;
  maxHp?: number;
  scale?: number;
  helmetHp?: number;
  shieldHp?: number;
  isBoss?: boolean;
  aiAccuracy?: number;
  aiCanDodge?: boolean;
  aiCanParry?: boolean;
}): FighterState {
  const maxHp = params.maxHp ?? 240;
  return {
    id: params.id,
    name: params.name,
    x: params.x ?? 0,
    groundY: params.groundY ?? 0,
    z: params.z,
    facingZ: params.facingZ,
    scale: params.scale ?? 1,
    color: params.color,
    glow: params.glow,
    hp: maxHp,
    maxHp,
    helmetHp: params.helmetHp ?? 0,
    shieldHp: params.shieldHp ?? 0,
    isBoss: params.isBoss ?? false,

    dodgeInput: false,
    leanProgress: 0,
    sideLean: 0,
    stamina: 1,
    staminaRecoveryDelay: 0,
    dodgeDisabledTimer: 0,

    jumpY: 0,
    jumpVy: 0,
    jumpBufferTimer: 0,
    landingDip: 0,
    recoilKick: 0,
    muzzleFlashTimer: 0,
    crouchInput: false,
    crouchProgress: 0,

    throwCooldown: 0,
    overcharged: false,
    charging: false,
    lookYaw: 0,
    lookPitch: -0.02,
    aimYaw: 0,
    aimPitch: 0,
    aimPower: 0.9,
    crosshairNormX: 0,
    crosshairNormY: 0,
    selectedWeapon: 'neon',
    hitFlashTimer: 0,
    deathTimer: 0,
    deathHitZone: null,
    alive: true,

    moveForward: 0,
    moveRight: 0,
    vx: 0,
    vz: 0,
    walkCycle: 0,
    speedRatio: 0,
    animTime: 0,

    aiThinkTimer: 1.1,
    aiAccuracy: params.aiAccuracy ?? 0.58,
    aiCanDodge: params.aiCanDodge ?? false,
    aiCanParry: params.aiCanParry ?? false,
    aiBurstRemaining: 0,
    aiStrafeDir: 0,
    aiStrafeTimer: 1.4,
  };
}

export function triggerFighterJump(fighter: FighterState): boolean {
  if (!fighter.alive) return false;
  if (fighter.jumpY <= 0.02 && fighter.jumpVy <= 0) {
    fighter.jumpY = 0;
    fighter.jumpVy = JUMP_VELOCITY_3D * (fighter.isBoss ? 0.88 : 1.0);
    fighter.jumpBufferTimer = 0;
    return true;
  }
  fighter.jumpBufferTimer = JUMP_BUFFER_WINDOW;
  return false;
}

export function clampFighterPosition(fighter: FighterState, bounds: FighterMoveBounds): void {
  if (fighter.x < bounds.minX) {
    fighter.x = bounds.minX;
    if (fighter.vx < 0) fighter.vx = 0;
  } else if (fighter.x > bounds.maxX) {
    fighter.x = bounds.maxX;
    if (fighter.vx > 0) fighter.vx = 0;
  }

  if (fighter.z < bounds.minZ) {
    fighter.z = bounds.minZ;
    if (fighter.vz < 0) fighter.vz = 0;
  } else if (fighter.z > bounds.maxZ) {
    fighter.z = bounds.maxZ;
    if (fighter.vz > 0) fighter.vz = 0;
  }

  // Smooth collision separation against living 3D obstacles (shields / barrels)
  if (bounds.obstacles) {
    const pad = 0.45 * fighter.scale;
    for (const obs of bounds.obstacles) {
      if (!obs.alive) continue;
      const halfW = obs.width * 0.5 + pad;
      const halfD = obs.depth * 0.5 + pad;
      const dx = fighter.x - obs.x;
      const dz = fighter.z - obs.z;
      if (Math.abs(dx) < halfW && Math.abs(dz) < halfD) {
        const overlapX = halfW - Math.abs(dx);
        const overlapZ = halfD - Math.abs(dz);
        if (overlapX < overlapZ) {
          fighter.x += dx >= 0 ? overlapX : -overlapX;
          fighter.vx = 0;
        } else {
          fighter.z += dz >= 0 ? overlapZ : -overlapZ;
          fighter.vz = 0;
        }
      }
    }
  }
}

export function updateFighter(
  fighter: FighterState,
  dt: number,
  bounds?: FighterMoveBounds
): { jumped: boolean; stepped: boolean } {
  let jumped = false;
  let stepped = false;

  fighter.animTime += dt;
  if (fighter.hitFlashTimer > 0) fighter.hitFlashTimer = Math.max(0, fighter.hitFlashTimer - dt);
  if (fighter.throwCooldown > 0) fighter.throwCooldown = Math.max(0, fighter.throwCooldown - dt);
  if (fighter.dodgeDisabledTimer > 0) fighter.dodgeDisabledTimer = Math.max(0, fighter.dodgeDisabledTimer - dt);
  if (fighter.jumpBufferTimer > 0) fighter.jumpBufferTimer = Math.max(0, fighter.jumpBufferTimer - dt);
  if (fighter.muzzleFlashTimer > 0) fighter.muzzleFlashTimer = Math.max(0, fighter.muzzleFlashTimer - dt);
  if (fighter.recoilKick > 0) fighter.recoilKick = Math.max(0, fighter.recoilKick - dt * 8.5);
  if (fighter.landingDip > 0.001) fighter.landingDip *= Math.exp(-14 * dt);
  else fighter.landingDip = 0;

  // CS2 Jump vertical physics (y > 0 is UP!)
  if (fighter.jumpY > 0 || fighter.jumpVy > 0) {
    fighter.jumpVy -= JUMP_GRAVITY_3D * dt;
    fighter.jumpY += fighter.jumpVy * dt;
    if (fighter.jumpY <= 0) {
      fighter.jumpY = 0;
      fighter.jumpVy = 0;
      fighter.landingDip = 0.16;
      if (fighter.alive && fighter.jumpBufferTimer > 0) {
        jumped = triggerFighterJump(fighter);
      }
    }
  }

  if (!fighter.alive) {
    fighter.deathTimer += dt;
    const airborne = fighter.jumpY > 0.02;
    if (!airborne) {
      // Slide to a stop on the deck after crashing down from the knockback arc
      const slideDamp = Math.exp(-5.5 * dt);
      fighter.vx *= slideDamp;
      fighter.vz *= slideDamp;
    }
    fighter.x += fighter.vx * dt;
    fighter.z += fighter.vz * dt;
    if (bounds) {
      fighter.x = Math.max(bounds.minX, Math.min(bounds.maxX, fighter.x));
    }
    fighter.speedRatio = 0;
    fighter.leanProgress = Math.min(1.26, fighter.leanProgress + dt * 2.4);
    fighter.crouchProgress = Math.max(0, fighter.crouchProgress - dt * 5);
    return { jumped, stepped };
  }

  const isAirborne = fighter.jumpY > 0.04;

  // CS2 Crouch (free — zero stamina cost; tucks legs upward when airborne!)
  if (fighter.crouchInput) {
    fighter.crouchProgress = Math.min(1, fighter.crouchProgress + dt * 12);
  } else {
    fighter.crouchProgress = Math.max(0, fighter.crouchProgress - dt * 11);
  }

  // Matrix Backbend & Shift+A/D Side Shoulder-Twist Dodge!
  const canLean = !isAirborne && fighter.dodgeInput && fighter.stamina > 0.02 && fighter.dodgeDisabledTimer <= 0;
  if (canLean) {
    const leanRate = 3.6 + fighter.leanProgress * 2.4;
    fighter.leanProgress = Math.min(1, fighter.leanProgress + dt * leanRate);
    // Shift + A / D twists shoulders & leans torso/head sideways while feet stay anchored!
    const targetSide = Math.max(-1, Math.min(1, fighter.moveRight));
    fighter.sideLean += (targetSide - fighter.sideLean) * Math.min(1, dt * 11.5);
    fighter.stamina = Math.max(0, fighter.stamina - STAMINA_DRAIN_PER_SEC * dt);
    fighter.staminaRecoveryDelay = STAMINA_REGEN_DELAY;
  } else {
    fighter.leanProgress = Math.max(0, fighter.leanProgress - dt * 11.5);
    fighter.sideLean += (0 - fighter.sideLean) * Math.min(1, dt * 13.5);
    if (Math.abs(fighter.sideLean) < 0.005) fighter.sideLean = 0;
    if (fighter.staminaRecoveryDelay > 0) {
      fighter.staminaRecoveryDelay = Math.max(0, fighter.staminaRecoveryDelay - dt);
    } else {
      fighter.stamina = Math.min(1, fighter.stamina + STAMINA_REGEN_PER_SEC * dt);
    }
  }

  // ==================== CS2 WASD HORIZONTAL MOVEMENT ====================
  const matrixLocked = !isAirborne && (fighter.dodgeInput || fighter.leanProgress > 0.14);

  // Camera-relative movement basis from (lookYaw, facingZ)
  const sinY = Math.sin(fighter.lookYaw);
  const cosY = Math.cos(fighter.lookYaw);
  const fwdX = sinY * fighter.facingZ;
  const fwdZ = cosY * fighter.facingZ;
  const rightX = cosY * fighter.facingZ;
  const rightZ = -sinY * fighter.facingZ;

  let wishX = matrixLocked ? 0 : fighter.moveForward * fwdX + fighter.moveRight * rightX;
  let wishZ = matrixLocked ? 0 : fighter.moveForward * fwdZ + fighter.moveRight * rightZ;
  const wishLen = Math.hypot(wishX, wishZ);
  if (wishLen > 1e-4) {
    wishX /= wishLen;
    wishZ /= wishLen;
  }

  const maxSpeed = matrixLocked
    ? 0
    : fighter.crouchProgress > 0.35
      ? CS_CROUCH_SPEED * (fighter.isBoss ? 0.8 : 1)
      : CS_MAX_SPEED * (fighter.isBoss ? 0.72 : 1);

  if (!isAirborne) {
    // Crisp CS2 ground friction (snappy stop & instant counter-strafing!)
    const friction = matrixLocked ? 28.0 : CS_GROUND_FRICTION;
    const damp = Math.exp(-friction * dt);
    fighter.vx *= damp;
    fighter.vz *= damp;

    if (wishLen > 0 && maxSpeed > 0) {
      fighter.vx += wishX * CS_GROUND_ACCEL * dt;
      fighter.vz += wishZ * CS_GROUND_ACCEL * dt;
    }

    const spd = Math.hypot(fighter.vx, fighter.vz);
    if (spd > maxSpeed && maxSpeed > 0) {
      const s = maxSpeed / spd;
      fighter.vx *= s;
      fighter.vz *= s;
    } else if (spd < 0.04 && wishLen === 0) {
      fighter.vx = 0;
      fighter.vz = 0;
    }
  } else {
    // CS2 Air-Strafe: momentum carries smoothly with subtle directional adjustment
    if (wishLen > 0) {
      fighter.vx += wishX * CS_AIR_ACCEL * dt;
      fighter.vz += wishZ * CS_AIR_ACCEL * dt;
      const spd = Math.hypot(fighter.vx, fighter.vz);
      const airCap = CS_MAX_SPEED * 1.05;
      if (spd > airCap) {
        const s = airCap / spd;
        fighter.vx *= s;
        fighter.vz *= s;
      }
    }
  }

  fighter.x += fighter.vx * dt;
  fighter.z += fighter.vz * dt;

  if (bounds) {
    clampFighterPosition(fighter, bounds);
  }

  // Walk cycle & footstep cadence
  const horizSpeed = Math.hypot(fighter.vx, fighter.vz);
  fighter.speedRatio = Math.min(1, horizSpeed / CS_MAX_SPEED);

  if (!isAirborne && horizSpeed > 0.35) {
    const prevStepIdx = Math.floor(fighter.walkCycle / Math.PI);
    const freq = fighter.crouchProgress > 0.4 ? 2.6 : 2.15;
    fighter.walkCycle += horizSpeed * freq * dt;
    if (Math.floor(fighter.walkCycle / Math.PI) !== prevStepIdx) {
      stepped = true;
    }
  }

  return { jumped, stepped };
}

/**
 * Computes full 3D articulated skeleton in world meters (y = UP, z = depth):
 * - Grounded Walking: natural rhythmic 3D leg stride synced to walkCycle!
 * - Grounded Matrix Backbend: feet lock cleanly on deck, torso & head bend 82° backward along -facingZ!
 * - Grounded CS2 Crouch / Crouch-Walk: lowers head ~0.58m with zero stamina drain!
 * - Airborne CS2 Jump + Crouch-Jump: lifts feet off deck, and holding crouch tucks legs +0.42m higher!
 */
export function computeFighterSkeleton3D(
  fighter: FighterState,
  leanOverride?: number,
  options?: { ignoreJump?: boolean; ignoreCrouch?: boolean; sideLeanOverride?: number }
): FighterSkeleton3D {
  const s = fighter.scale;
  const fz = fighter.facingZ;
  const lean = Math.max(0, Math.min(1.15, leanOverride ?? fighter.leanProgress));
  const sideLean = Math.max(-1, Math.min(1, options?.sideLeanOverride ?? fighter.sideLean));
  const crouch = options?.ignoreCrouch ? 0 : Math.max(0, Math.min(1, fighter.crouchProgress));
  const jumpY = options?.ignoreJump ? 0 : fighter.jumpY;
  const isAirborne = jumpY > 0.04;

  const groundedCrouch = isAirborne ? 0 : crouch * Math.max(0, 1 - lean * 1.15);
  const airTuck = isAirborne ? crouch : 0;

  const baseY = fighter.groundY + jumpY;
  const footLift = airTuck * 0.42 * s;

  // Zone-Specific Dramatic Slow-Mo Death Animations (Headshot Salto, Torso Belly-Blast, Leg Sweep!)
  if (!fighter.alive) {
    const zone = fighter.deathHitZone ?? 'torso';
    const floorY = fighter.groundY + 0.08 * s;

    // Helper: rotate a local body-relative point (lx, ly, lz) around pivot by backward pitch angle `theta`
    const rotateAroundPivot = (
      pivot: Vec3,
      lx: number,
      ly: number,
      lz: number,
      theta: number
    ): Vec3 => {
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);
      const ry = ly * cosT + lz * sinT;
      const rz = -ly * sinT + lz * cosT;
      return {
        x: pivot.x + fz * lx,
        y: Math.max(floorY, pivot.y + ry),
        z: pivot.z + fz * rz,
      };
    };

    if (zone === 'head') {
      // HEADSHOT BACKFLIP SALTO: head whips violently backward, full 360°+ backflip mid-air, lands flat on back!
      const saltoT = Math.min(1, fighter.deathTimer / 0.58);
      // Smooth ease-out through a full 450° (2.5 * PI) backward flip -> upside-down mid-air, flat on back on landing!
      const eased = 1 - Math.pow(1 - saltoT, 1.65);
      const theta = eased * Math.PI * 2.5;
      const pivotY = baseY + (0.86 - eased * 0.72) * s;
      const pivot: Vec3 = { x: fighter.x, y: Math.max(floorY + 0.06 * s, pivotY), z: fighter.z };
      const headWhip = theta + Math.sin(saltoT * Math.PI) * 0.48; // Head snaps back ahead of torso!
      const armSplay = 0.25 + Math.sin(saltoT * Math.PI) * 0.28;

      const hip = rotateAroundPivot(pivot, 0, 0, 0, theta);
      const shoulderCenter = rotateAroundPivot(pivot, 0, 0.62 * s, 0, theta);
      const leftShoulder = rotateAroundPivot(pivot, -0.24 * s, 0.62 * s, 0, theta);
      const rightShoulder = rotateAroundPivot(pivot, 0.24 * s, 0.62 * s, 0, theta);
      const head = rotateAroundPivot(pivot, 0, 0.88 * s, -0.06 * s, headWhip);
      const backKnee = rotateAroundPivot(pivot, -0.2 * s, -0.44 * s, 0.14 * s, theta);
      const frontKnee = rotateAroundPivot(pivot, 0.2 * s, -0.42 * s, 0.22 * s, theta);
      const backFoot = rotateAroundPivot(pivot, -0.24 * s, -0.84 * s, 0.04 * s, theta);
      const frontFoot = rotateAroundPivot(pivot, 0.24 * s, -0.82 * s, 0.18 * s, theta);
      const leftElbow = rotateAroundPivot(pivot, -(0.46 + armSplay) * s, 0.52 * s, 0.14 * s, theta);
      const offHand = rotateAroundPivot(pivot, -(0.68 + armSplay) * s, 0.36 * s, 0.28 * s, theta);
      const rightElbow = rotateAroundPivot(pivot, (0.46 + armSplay) * s, 0.56 * s, -0.1 * s, theta);
      const spearHand = rotateAroundPivot(pivot, (0.68 + armSplay) * s, 0.42 * s, -0.22 * s, theta);

      return {
        backFoot,
        frontFoot,
        backKnee,
        frontKnee,
        hip,
        shoulderCenter,
        leftShoulder,
        rightShoulder,
        leftElbow,
        rightElbow,
        head,
        offHand,
        spearHand,
        headRadius: 0.21 * s,
      };
    }

    if (zone === 'legs') {
      // LEG SWEEP: legs violently swept high upward in front while body drops back onto deck!
      const t = Math.min(1, fighter.deathTimer / 0.52);
      const ease = 1 - (1 - t) * (1 - t);
      const theta = ease * Math.PI * 0.58; // drops backward onto back
      const kickUp = Math.sin(t * Math.PI) * 0.72; // legs kick super high mid-air!
      const pivot: Vec3 = {
        x: fighter.x,
        y: Math.max(floorY + 0.06 * s, baseY + (0.78 - ease * 0.62) * s),
        z: fighter.z,
      };

      const hip = rotateAroundPivot(pivot, 0, 0, 0, theta);
      const shoulderCenter = rotateAroundPivot(pivot, 0, 0.62 * s, 0, theta);
      const leftShoulder = rotateAroundPivot(pivot, -0.24 * s, 0.62 * s, 0, theta);
      const rightShoulder = rotateAroundPivot(pivot, 0.24 * s, 0.62 * s, 0, theta);
      const head = rotateAroundPivot(pivot, 0, 0.87 * s, 0.08 * s, theta);
      const legTheta = theta + kickUp;
      const backKnee = rotateAroundPivot(pivot, -0.22 * s, -0.42 * s, 0.18 * s, legTheta);
      const frontKnee = rotateAroundPivot(pivot, 0.24 * s, -0.4 * s, 0.28 * s, legTheta + 0.2);
      const backFoot = rotateAroundPivot(pivot, -0.28 * s, -0.86 * s, 0.14 * s, legTheta + 0.15);
      const frontFoot = rotateAroundPivot(pivot, 0.3 * s, -0.84 * s, 0.26 * s, legTheta + 0.35);
      const leftElbow = rotateAroundPivot(pivot, -0.46 * s, 0.76 * s, 0.28 * s, theta);
      const offHand = rotateAroundPivot(pivot, -0.62 * s, 0.96 * s, 0.45 * s, theta);
      const rightElbow = rotateAroundPivot(pivot, 0.46 * s, 0.72 * s, 0.22 * s, theta);
      const spearHand = rotateAroundPivot(pivot, 0.64 * s, 0.9 * s, 0.38 * s, theta);

      return {
        backFoot,
        frontFoot,
        backKnee,
        frontKnee,
        hip,
        shoulderCenter,
        leftShoulder,
        rightShoulder,
        leftElbow,
        rightElbow,
        head,
        offHand,
        spearHand,
        headRadius: 0.21 * s,
      };
    }

    // TORSO / BELLY BLAST: punched backward by the stomach — gut leads furthest back while head, arms & legs trail forward in a C-arc, then slams flat!
    const t = Math.min(1, fighter.deathTimer / 0.56);
    const airArc = Math.sin(Math.min(1, t * 1.15) * Math.PI); // peaks mid-flight, flattens on landing!
    const landFlat = Math.max(0, (t - 0.45) / 0.55); // 0 in air -> 1 flat on deck
    const bellyPush = (0.34 * airArc + 0.12) * s; // stomach blasted furthest along -facingZ!

    const hip: Vec3 = {
      x: fighter.x,
      y: Math.max(floorY + 0.06 * s, baseY + (0.86 - landFlat * 0.72) * s),
      z: fighter.z - fz * bellyPush,
    };
    const shoulderCenter: Vec3 = {
      x: fighter.x,
      y: Math.max(floorY + 0.06 * s, hip.y + (0.52 * (1 - landFlat) - 0.04 * landFlat) * s),
      z: hip.z + fz * (0.38 * airArc - 0.6 * landFlat) * s,
    };
    const leftShoulder: Vec3 = {
      x: shoulderCenter.x - fz * 0.25 * s,
      y: shoulderCenter.y,
      z: shoulderCenter.z,
    };
    const rightShoulder: Vec3 = {
      x: shoulderCenter.x + fz * 0.25 * s,
      y: shoulderCenter.y,
      z: shoulderCenter.z,
    };
    const head: Vec3 = {
      x: shoulderCenter.x,
      y: Math.max(floorY + 0.08 * s, shoulderCenter.y + 0.24 * (1 - landFlat) * s),
      z: shoulderCenter.z + fz * (0.22 * airArc - 0.26 * landFlat) * s,
    };
    const backKnee: Vec3 = {
      x: hip.x - fz * 0.22 * s,
      y: Math.max(floorY + 0.06 * s, hip.y - 0.36 * (1 - landFlat) * s),
      z: hip.z + fz * (0.38 * airArc + 0.42 * landFlat) * s,
    };
    const frontKnee: Vec3 = {
      x: hip.x + fz * 0.24 * s,
      y: Math.max(floorY + 0.06 * s, hip.y - 0.32 * (1 - landFlat) * s),
      z: hip.z + fz * (0.48 * airArc + 0.46 * landFlat) * s,
    };
    const backFoot: Vec3 = {
      x: backKnee.x - fz * 0.06 * s,
      y: Math.max(floorY, backKnee.y - 0.34 * (1 - landFlat) * s),
      z: backKnee.z + fz * (0.34 * airArc + 0.42 * landFlat) * s,
    };
    const frontFoot: Vec3 = {
      x: frontKnee.x + fz * 0.08 * s,
      y: Math.max(floorY, frontKnee.y - 0.3 * (1 - landFlat) * s),
      z: frontKnee.z + fz * (0.42 * airArc + 0.46 * landFlat) * s,
    };
    const leftElbow: Vec3 = {
      x: leftShoulder.x - fz * (0.18 + 0.22 * landFlat) * s,
      y: Math.max(floorY + 0.05 * s, leftShoulder.y - 0.14 * (1 - landFlat) * s),
      z: leftShoulder.z + fz * (0.38 * airArc + 0.14 * landFlat) * s,
    };
    const offHand: Vec3 = {
      x: leftElbow.x - fz * (0.14 + 0.22 * landFlat) * s,
      y: Math.max(floorY + 0.04 * s, leftElbow.y - 0.12 * (1 - landFlat) * s),
      z: leftElbow.z + fz * (0.36 * airArc + 0.12 * landFlat) * s,
    };
    const rightElbow: Vec3 = {
      x: rightShoulder.x + fz * (0.18 + 0.22 * landFlat) * s,
      y: Math.max(floorY + 0.05 * s, rightShoulder.y - 0.14 * (1 - landFlat) * s),
      z: rightShoulder.z + fz * (0.38 * airArc - 0.12 * landFlat) * s,
    };
    const spearHand: Vec3 = {
      x: rightElbow.x + fz * (0.14 + 0.22 * landFlat) * s,
      y: Math.max(floorY + 0.04 * s, rightElbow.y - 0.12 * (1 - landFlat) * s),
      z: rightElbow.z + fz * (0.36 * airArc - 0.14 * landFlat) * s,
    };

    return {
      backFoot,
      frontFoot,
      backKnee,
      frontKnee,
      hip,
      shoulderCenter,
      leftShoulder,
      rightShoulder,
      leftElbow,
      rightElbow,
      head,
      offHand,
      spearHand,
      headRadius: 0.21 * s,
    };
  }

  // Dynamic leg stride when walking (fades to 0 during Matrix backbend so feet stay strictly anchored!)
  const strideAmt = isAirborne ? 0 : fighter.speedRatio * Math.max(0, 1 - lean * 4);
  const strideSin = Math.sin(fighter.walkCycle) * 0.24 * strideAmt * s;
  const strideLiftA = Math.max(0, Math.sin(fighter.walkCycle)) * 0.1 * strideAmt * s;
  const strideLiftB = Math.max(0, -Math.sin(fighter.walkCycle)) * 0.1 * strideAmt * s;

  const backFoot: Vec3 = {
    x: fighter.x - fz * 0.115 * s,
    y: baseY + footLift + strideLiftA,
    z: fighter.z - fz * (0.16 * s - strideSin),
  };
  const frontFoot: Vec3 = {
    x: fighter.x + fz * 0.115 * s,
    y: baseY + footLift + strideLiftB,
    z: fighter.z + fz * (0.18 * s - strideSin),
  };

  const kneeFwd = (0.18 * lean + 0.22 * groundedCrouch + 0.2 * airTuck) * s;
  const kneeDrop = (0.09 * lean + 0.18 * groundedCrouch) * s;
  const backKnee: Vec3 = {
    x: fighter.x - fz * 0.105 * s,
    y: baseY + 0.46 * s - kneeDrop + footLift * 0.7 + strideLiftA * 0.5,
    z: fighter.z + fz * (-0.06 * s + kneeFwd + strideSin * 0.65),
  };
  const frontKnee: Vec3 = {
    x: fighter.x + fz * 0.105 * s,
    y: baseY + 0.46 * s - kneeDrop + footLift * 0.7 + strideLiftB * 0.5,
    z: fighter.z + fz * (0.12 * s + kneeFwd * 0.75 - strideSin * 0.65),
  };

  const sideAmt = Math.abs(sideLean);
  const hipDrop = (0.36 * lean * (1 - sideAmt * 0.25) + 0.38 * groundedCrouch + 0.08 * sideAmt) * s;
  const hipBob = Math.abs(Math.cos(fighter.walkCycle)) * 0.04 * strideAmt * s;
  const hip: Vec3 = {
    x: fighter.x + fz * sideLean * 0.14 * s,
    y: baseY + 0.88 * s - hipDrop + hipBob,
    z: fighter.z - fz * (0.08 * lean + 0.08 * groundedCrouch) * s,
  };

  // Shift + A / D blends Matrix backbend with a slick sideways torso lean & shoulder twist!
  const leanAngle = lean * MATRIX_MAX_LEAN_RAD * (1 - sideAmt * 0.32);
  const crouchFwd = groundedCrouch * 0.26;
  const tilt = leanAngle - crouchFwd;
  const torsoLen = (0.64 - 0.1 * groundedCrouch) * s;

  const shoulderCenter: Vec3 = {
    x: hip.x + fz * sideLean * 0.34 * s,
    y: hip.y + Math.cos(tilt) * torsoLen * (1 - sideAmt * 0.08),
    z: hip.z - fz * Math.sin(tilt) * torsoLen,
  };

  // Shoulder Twist around spine (turns chest narrow/sideways like dodging a bullet past your shoulder!)
  const shoulderHalf = 0.26 * s;
  const twistRad = sideLean * 0.98; // ~56° sleek shoulder turn on full Shift+A / Shift+D
  const shCos = Math.cos(twistRad);
  const shSin = Math.sin(twistRad);
  const leftShoulder: Vec3 = {
    x: shoulderCenter.x - fz * shoulderHalf * shCos,
    y: shoulderCenter.y - sideLean * 0.05 * s,
    z: shoulderCenter.z + fz * shoulderHalf * shSin,
  };
  const rightShoulder: Vec3 = {
    x: shoulderCenter.x + fz * shoulderHalf * shCos,
    y: shoulderCenter.y + sideLean * 0.05 * s,
    z: shoulderCenter.z - fz * shoulderHalf * shSin,
  };

  const headOffset = 0.25 * s;
  const headTilt = leanAngle * 0.78 - crouchFwd * 0.35;
  const head: Vec3 = {
    x: shoulderCenter.x + fz * sideLean * 0.14 * s,
    y: shoulderCenter.y + Math.cos(headTilt) * headOffset,
    z: shoulderCenter.z - fz * Math.sin(headTilt) * headOffset,
  };

  // Iconic Matrix Arm Balance Waves (Neo rooftop style!) + walking swing + articulated elbows!
  const matrixWaveT = fighter.animTime * 11.5;
  const waveSin = Math.sin(matrixWaveT);
  const waveCos = Math.cos(matrixWaveT);
  const walkSwing = Math.sin(fighter.walkCycle) * 0.16 * strideAmt;

  // Off-hand (left arm): rises out & circles gracefully for balance during Matrix backbend!
  const leftElbow: Vec3 = {
    x: leftShoulder.x - fz * (0.16 + 0.24 * lean + waveCos * 0.08 * lean) * s,
    y: leftShoulder.y - (0.22 - 0.3 * lean - waveSin * 0.12 * lean) * s,
    z: leftShoulder.z + fz * (0.06 + walkSwing * 0.6 - 0.1 * lean + waveSin * 0.1 * lean) * s,
  };
  const offHand: Vec3 = {
    x: leftElbow.x - fz * (0.06 + 0.18 * lean + waveSin * 0.18 * lean) * s,
    y: leftElbow.y - (0.16 - 0.34 * lean - waveCos * 0.2 * lean) * s,
    z: leftElbow.z + fz * (0.12 + walkSwing - 0.14 * lean + waveCos * 0.16 * lean) * s,
  };

  // Weapon arm (right arm): aims cleanly toward crosshair with elbow bend, recoil kick & clear Matrix gun extension!
  const aimDir = computeAimVector3D(fighter.facingZ, fighter.aimYaw, fighter.aimPitch);
  const recoilBack = fighter.recoilKick * 0.14 * s;
  const recoilUp = fighter.recoilKick * 0.09 * s;
  const armLen = (0.52 + 0.1 * lean - recoilBack) * s;
  const matrixArmSway = (1 - Math.min(1, fighter.recoilKick * 2)) * lean;

  const spearHand: Vec3 = {
    x: rightShoulder.x + aimDir.x * armLen + fz * (0.14 * matrixArmSway + waveCos * 0.04 * matrixArmSway) * s,
    y: rightShoulder.y + aimDir.y * armLen + recoilUp + (0.08 + waveSin * 0.05) * matrixArmSway * s,
    z: rightShoulder.z + aimDir.z * armLen,
  };
  const rightElbow: Vec3 = {
    x: (rightShoulder.x + spearHand.x) * 0.5 + fz * (0.11 + 0.12 * lean) * s,
    y: (rightShoulder.y + spearHand.y) * 0.5 - (0.12 - 0.14 * lean - waveSin * 0.06 * lean) * s,
    z: (rightShoulder.z + spearHand.z) * 0.5 - fz * 0.06 * s,
  };

  return {
    backFoot,
    frontFoot,
    backKnee,
    frontKnee,
    hip,
    shoulderCenter,
    leftShoulder,
    rightShoulder,
    leftElbow,
    rightElbow,
    head,
    offHand,
    spearHand,
    headRadius: 0.21 * s,
  };
}

export function computeAimVector3D(facingZ: 1 | -1, yaw: number, pitch: number): Vec3 {
  const cosP = Math.cos(pitch);
  return {
    x: Math.sin(yaw) * cosP * facingZ,
    y: Math.sin(pitch),
    z: Math.cos(yaw) * cosP * facingZ,
  };
}

export function computeFighterHitboxes3D(
  fighter: FighterState,
  leanOverride?: number,
  options?: { ignoreJump?: boolean; ignoreCrouch?: boolean; sideLeanOverride?: number }
): FighterHitboxes3D {
  const sk = computeFighterSkeleton3D(fighter, leanOverride, options);
  const s = fighter.scale;
  const sideTwist = Math.abs(options?.sideLeanOverride ?? fighter.sideLean);
  const feetMid: Vec3 = {
    x: (sk.backFoot.x + sk.frontFoot.x) * 0.5,
    y: (sk.backFoot.y + sk.frontFoot.y) * 0.5 + 0.06 * s,
    z: (sk.backFoot.z + sk.frontFoot.z) * 0.5,
  };
  const torsoStart: Vec3 = {
    x: sk.hip.x + (sk.shoulderCenter.x - sk.hip.x) * 0.24,
    y: sk.hip.y + (sk.shoulderCenter.y - sk.hip.y) * 0.24,
    z: sk.hip.z + (sk.shoulderCenter.z - sk.hip.z) * 0.24,
  };

  // Exact body-only 3D hitboxes matching the drawn head, spine/shoulders, arms, and legs (zero oversized aura!)
  return {
    headCenter: sk.head,
    headRadius: 0.165 * s,
    torsoA: torsoStart,
    torsoB: sk.shoulderCenter,
    torsoRadius: (0.12 - sideTwist * 0.03) * s,
    legsA: feetMid,
    legsB: sk.hip,
    legsRadius: 0.12 * s,
    legBackFoot: sk.backFoot,
    legBackKnee: sk.backKnee,
    legFrontFoot: sk.frontFoot,
    legFrontKnee: sk.frontKnee,
    hip: sk.hip,
    limbRadius: 0.095 * s,
    leftShoulder: sk.leftShoulder,
    rightShoulder: sk.rightShoulder,
    leftElbow: sk.leftElbow,
    offHand: sk.offHand,
    rightElbow: sk.rightElbow,
    spearHand: sk.spearHand,
    armRadius: 0.075 * s,
  };
}

export function getSpearSpawnPoint3D(fighter: FighterState): Vec3 {
  const sk = computeFighterSkeleton3D(fighter);
  return { ...sk.spearHand };
}
