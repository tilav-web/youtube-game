import { decayFighterRecoil } from './recoil';
import type {
  FighterHitboxes3D,
  FighterId,
  FighterSkeleton3D,
  FighterState,
  ObstacleEntity,
  Vec3,
  WeaponType,
} from './types';

export const MATRIX_MAX_LEAN_RAD = (82 * Math.PI) / 180;
export const STAMINA_DRAIN_PER_SEC = 1 / 1.55; // ~1.55 real seconds of deep Bullet-Time per full bar
export const STAMINA_REGEN_PER_SEC = 0.62;
export const STAMINA_REGEN_DELAY = 0.3;

// Default Pulse Pistol (12/∞), Slot 1 AK-47 Rifle (30-round mag) & CS2 Weapon Deploy timings
export const PISTOL_MAG_SIZE = 12;
export const PISTOL_RELOAD_TIME = 1.25;
export const RIFLE_MAG_SIZE = 30;
export const RIFLE_MAX_RESERVE = 90;
export const RIFLE_RELOAD_TIME = 1.65;
export const KNIFE_SLASH_DURATION = 0.34;
export const KNIFE_STAB_DURATION = 0.56;
export const GRENADE_MAX_CARRY = 3;
export const WEAPON_EQUIP_TIME: Record<WeaponType, number> = {
  rifle: 0.48,
  neon: 0.32,
  knife: 0.44,
  grenade: 0.38,
  triple: 0.36,
  heavy: 0.42,
  emp: 0.36,
};

// CS2 Jump physics in meters (peak ~1.3m)
export const JUMP_VELOCITY_3D = 7.6;
export const JUMP_GRAVITY_3D = 22.0;
export const JUMP_BUFFER_WINDOW = 0.12;

// CS2 Ground & Air Movement physics (crisp counter-strafing + faster CS2 Knife sprint!)
export const CS_MAX_SPEED = 5.4; // m/s standing run
export const CS_KNIFE_SPEED = 6.6; // m/s CS2 running with knife out (+22%!)
export const CS_CROUCH_SPEED = 2.3; // m/s CS2 crouch-walk
export const CS_GROUND_ACCEL = 74.0;
export const CS_GROUND_FRICTION = 10.5;
export const CS_AIR_ACCEL = 9.0;
export const BRIDGE_WALK_HALF_X = 36.6;

export interface FighterHitboxPair {
  live: FighterHitboxes3D;
  upright: FighterHitboxes3D;
}

/**
 * Returns the two floor boundary Z-lines separating Player territory and Bot territory
 * with a clearly visible neutral middle gap: Player | gap | Bots
 */
export function getArenaZoneLines(arenaDistance: number): { p1MaxZ: number; p2MinZ: number } {
  const midZ = arenaDistance * 0.5;
  const halfGap = Math.max(8.0, Math.min(22.0, arenaDistance * 0.34));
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
    realFireCooldown: 0,
    magAmmo: PISTOL_MAG_SIZE,
    magCapacity: PISTOL_MAG_SIZE,
    rifleMag: 0,
    rifleMagCapacity: RIFLE_MAG_SIZE,
    rifleReserve: 0,
    grenadeCount: 0,
    grenadePinPulled: false,
    grenadeHoldMode: 'long',
    grenadeHoldTime: 0,
    grenadeThrowAnim: 0,
    reloadTimer: 0,
    reloadDuration: PISTOL_RELOAD_TIME,
    knifeSlashTimer: 0,
    knifeSlashDuration: KNIFE_SLASH_DURATION,
    knifeAttackMode: 'slash',
    equipTimer: 0,
    equipDuration: WEAPON_EQUIP_TIME.neon,
    minigunTimer: 0,
    sprayIndex: 0,
    sprayDecayTimer: 0,
    recoilPitch: 0,
    recoilYaw: 0,
    overcharged: false,
    lookYaw: 0,
    lookPitch: -0.02,
    bodyYaw: params.facingZ === 1 ? 0 : Math.PI,
    aimYaw: 0,
    aimPitch: 0,
    aimPower: 0.9,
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
    aiCoverState: 'exposed',
    aiCoverTimer: 0,
    aiTargetX: null,
    aiTargetZ: null,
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

  // Smooth collision separation & CS2 wall-sliding against living 3D obstacles (cover walls / shields / barrels)
  if (bounds.obstacles) {
    for (const obs of bounds.obstacles) {
      if (!obs.alive) continue;
      const isCover = obs.kind === 'cover_full' || obs.kind === 'cover_half';
      const pad = (isCover ? 0.54 : 0.45) * fighter.scale;
      const halfW = obs.width * 0.5 + pad;
      const halfD = obs.depth * 0.5 + pad;
      const dx = fighter.x - obs.x;
      const dz = fighter.z - obs.z;
      if (Math.abs(dx) < halfW && Math.abs(dz) < halfD) {
        const overlapX = halfW - Math.abs(dx);
        const overlapZ = halfD - Math.abs(dz);
        if (overlapX < overlapZ) {
          fighter.x += dx >= 0 ? overlapX : -overlapX;
          if ((dx >= 0 && fighter.vx < 0) || (dx < 0 && fighter.vx > 0)) fighter.vx = 0;
        } else {
          fighter.z += dz >= 0 ? overlapZ : -overlapZ;
          if ((dz >= 0 && fighter.vz < 0) || (dz < 0 && fighter.vz > 0)) fighter.vz = 0;
        }
      }
    }
  }
}

/**
 * Grants AK-47 rifle ammo from a floating Supply Drop crate.
 * If the rifle magazine is currently empty, chambers up to 30 rounds immediately so pressing [1] fires right away!
 */
export function grantRifleAmmo(
  fighter: FighterState,
  amount = RIFLE_MAG_SIZE
): { loadedNow: number; addedReserve: number } {
  let remaining = Math.max(0, Math.floor(amount));
  let loadedNow = 0;
  if (fighter.rifleMag <= 0) {
    loadedNow = Math.min(fighter.rifleMagCapacity, remaining);
    fighter.rifleMag = loadedNow;
    remaining -= loadedNow;
    if (fighter.selectedWeapon === 'rifle') fighter.reloadTimer = 0;
  }
  const beforeRes = fighter.rifleReserve;
  fighter.rifleReserve = Math.min(RIFLE_MAX_RESERVE, fighter.rifleReserve + remaining);
  return { loadedNow, addedReserve: fighter.rifleReserve - beforeRes };
}

/**
 * Grants CS2 HE Frag Grenades from a Supply Drop crate (up to GRENADE_MAX_CARRY = 3).
 */
export function grantGrenades(fighter: FighterState, amount = 2): number {
  const before = fighter.grenadeCount;
  fighter.grenadeCount = Math.min(GRENADE_MAX_CARRY, fighter.grenadeCount + Math.max(1, Math.floor(amount)));
  return fighter.grenadeCount - before;
}

/**
 * Starts a real-time CS2 reload for the currently equipped weapon (Pistol 12/∞ or AK-47 30/reserve).
 */
export function startWeaponReload(fighter: FighterState): boolean {
  if (!fighter.alive || fighter.reloadTimer > 0) return false;
  if (fighter.selectedWeapon === 'rifle') {
    if (fighter.rifleMag >= fighter.rifleMagCapacity || fighter.rifleReserve <= 0) return false;
    fighter.reloadTimer = RIFLE_RELOAD_TIME;
    fighter.reloadDuration = RIFLE_RELOAD_TIME;
    fighter.sprayIndex = 0;
    fighter.sprayDecayTimer = 0;
    return true;
  }
  if (fighter.selectedWeapon === 'neon') {
    if (fighter.magAmmo >= fighter.magCapacity) return false;
    fighter.reloadTimer = PISTOL_RELOAD_TIME;
    fighter.reloadDuration = PISTOL_RELOAD_TIME;
    fighter.sprayIndex = 0;
    fighter.sprayDecayTimer = 0;
    return true;
  }
  return false;
}

export function startPistolReload(fighter: FighterState): boolean {
  return startWeaponReload(fighter);
}

export function updateFighter(
  fighter: FighterState,
  dt: number,
  bounds?: FighterMoveBounds,
  realDt = dt
): { jumped: boolean; stepped: boolean; reloaded: boolean } {
  let jumped = false;
  let stepped = false;
  let reloaded = false;

  fighter.animTime += dt;
  if (fighter.hitFlashTimer > 0) fighter.hitFlashTimer = Math.max(0, fighter.hitFlashTimer - dt);
  if (fighter.throwCooldown > 0) fighter.throwCooldown = Math.max(0, fighter.throwCooldown - dt);
  if (fighter.realFireCooldown > 0) fighter.realFireCooldown = Math.max(0, fighter.realFireCooldown - realDt);
  if (fighter.knifeSlashTimer > 0) fighter.knifeSlashTimer = Math.max(0, fighter.knifeSlashTimer - realDt);
  if (fighter.equipTimer > 0) fighter.equipTimer = Math.max(0, fighter.equipTimer - realDt);
  if (fighter.grenadePinPulled) {
    fighter.grenadeHoldTime += realDt;
  } else {
    fighter.grenadeHoldTime = 0;
  }
  if (fighter.grenadeThrowAnim > 0) {
    fighter.grenadeThrowAnim = Math.max(0, fighter.grenadeThrowAnim - realDt);
  }
  if (fighter.reloadTimer > 0) {
    fighter.reloadTimer = Math.max(0, fighter.reloadTimer - realDt);
    if (fighter.reloadTimer === 0) {
      if (fighter.selectedWeapon === 'rifle') {
        const need = Math.max(0, fighter.rifleMagCapacity - fighter.rifleMag);
        const take = Math.min(need, fighter.rifleReserve);
        fighter.rifleMag += take;
        fighter.rifleReserve -= take;
      } else {
        fighter.magAmmo = fighter.magCapacity;
      }
      reloaded = true;
    }
  }
  if (fighter.minigunTimer > 0) fighter.minigunTimer = Math.max(0, fighter.minigunTimer - realDt);
  if (fighter.dodgeDisabledTimer > 0) fighter.dodgeDisabledTimer = Math.max(0, fighter.dodgeDisabledTimer - dt);
  if (fighter.jumpBufferTimer > 0) fighter.jumpBufferTimer = Math.max(0, fighter.jumpBufferTimer - dt);
  if (fighter.muzzleFlashTimer > 0) fighter.muzzleFlashTimer = Math.max(0, fighter.muzzleFlashTimer - realDt);
  if (fighter.recoilKick > 0) fighter.recoilKick = Math.max(0, fighter.recoilKick - realDt * 8.5);
  decayFighterRecoil(fighter, realDt);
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
      const slideDamp = Math.exp(-5.5 * dt);
      fighter.vx *= slideDamp;
      fighter.vz *= slideDamp;
    }
    fighter.x += fighter.vx * dt;
    fighter.z += fighter.vz * dt;
    if (bounds) {
      fighter.x = Math.max(bounds.minX, Math.min(bounds.maxX, fighter.x));
      // Keep defeated corpse on the bridge deck (never flies behind deck or through camera!)
      const minDeadZ = bounds.minZ - 1.5;
      const maxDeadZ = bounds.maxZ + 2.5;
      if (fighter.z < minDeadZ) {
        fighter.z = minDeadZ;
        fighter.vz = 0;
      } else if (fighter.z > maxDeadZ) {
        fighter.z = maxDeadZ;
        fighter.vz = 0;
      }
    }
    fighter.speedRatio = 0;
    fighter.leanProgress = Math.min(1.26, fighter.leanProgress + dt * 2.4);
    fighter.crouchProgress = Math.max(0, fighter.crouchProgress - dt * 5);
    return { jumped, stepped, reloaded };
  }

  const isAirborne = fighter.jumpY > 0.04;

  // CS2 Crouch (free — zero stamina cost; tucks legs upward when airborne!)
  if (fighter.crouchInput) {
    fighter.crouchProgress = Math.min(1, fighter.crouchProgress + dt * 12);
  } else {
    fighter.crouchProgress = Math.max(0, fighter.crouchProgress - dt * 11);
  }

  // Matrix Backbend & Shift+A/D Side Shoulder-Twist Dodge!
  // Uses realDt for stamina so Bullet-Time lasts a fair ~1.55 real seconds (never 7s cheese!).
  const canLean = !isAirborne && fighter.dodgeInput && fighter.stamina > 0.02 && fighter.dodgeDisabledTimer <= 0;
  if (canLean) {
    const leanDt = Math.max(dt, realDt * 0.52);
    const leanRate = 3.6 + fighter.leanProgress * 2.4;
    fighter.leanProgress = Math.min(1, fighter.leanProgress + leanDt * leanRate);
    const targetSide = Math.max(-1, Math.min(1, fighter.moveRight));
    fighter.sideLean += (targetSide - fighter.sideLean) * Math.min(1, leanDt * 11.5);
    fighter.stamina = Math.max(0, fighter.stamina - STAMINA_DRAIN_PER_SEC * realDt);
    fighter.staminaRecoveryDelay = STAMINA_REGEN_DELAY;
  } else {
    fighter.leanProgress = Math.max(0, fighter.leanProgress - realDt * 11.5);
    fighter.sideLean += (0 - fighter.sideLean) * Math.min(1, realDt * 13.5);
    if (Math.abs(fighter.sideLean) < 0.005) fighter.sideLean = 0;
    if (fighter.staminaRecoveryDelay > 0) {
      fighter.staminaRecoveryDelay = Math.max(0, fighter.staminaRecoveryDelay - realDt);
    } else {
      fighter.stamina = Math.min(1, fighter.stamina + STAMINA_REGEN_PER_SEC * realDt);
    }
  }

  // ==================== CS2 360° WASD HORIZONTAL MOVEMENT ====================
  if (fighter.id === 'p1') {
    fighter.bodyYaw = fighter.lookYaw;
  }
  const matrixLocked = !isAirborne && (fighter.dodgeInput || fighter.leanProgress > 0.14);

  const moveYaw = fighter.id === 'p1' ? fighter.lookYaw : fighter.bodyYaw;
  const sinY = Math.sin(moveYaw);
  const cosY = Math.cos(moveYaw);
  const fwdX = sinY;
  const fwdZ = cosY;
  const rightX = cosY;
  const rightZ = -sinY;

  let wishX = matrixLocked ? 0 : fighter.moveForward * fwdX + fighter.moveRight * rightX;
  let wishZ = matrixLocked ? 0 : fighter.moveForward * fwdZ + fighter.moveRight * rightZ;
  const wishLen = Math.hypot(wishX, wishZ);
  if (wishLen > 1e-4) {
    wishX /= wishLen;
    wishZ /= wishLen;
  }

  const baseRunSpeed = fighter.id === 'p1' && fighter.selectedWeapon === 'knife' ? CS_KNIFE_SPEED : CS_MAX_SPEED;
  const maxSpeed = matrixLocked
    ? 0
    : fighter.crouchProgress > 0.35
      ? CS_CROUCH_SPEED * (fighter.isBoss ? 0.8 : 1)
      : baseRunSpeed * (fighter.isBoss ? 0.72 : 1);

  if (!isAirborne) {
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

  return { jumped, stepped, reloaded };
}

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

  // Zone-Specific Dramatic Slow-Mo Death Animations
  if (!fighter.alive) {
    const zone = fighter.deathHitZone ?? 'torso';
    const floorY = fighter.groundY + 0.08 * s;

    const rotateAroundPivot = (pivot: Vec3, lx: number, ly: number, lz: number, theta: number): Vec3 => {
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
      const saltoT = Math.min(1, fighter.deathTimer / 0.58);
      const eased = 1 - Math.pow(1 - saltoT, 1.65);
      const theta = eased * Math.PI * 2.5;
      const pivotY = baseY + (0.86 - eased * 0.72) * s;
      const pivot: Vec3 = { x: fighter.x, y: Math.max(floorY + 0.06 * s, pivotY), z: fighter.z };
      const headWhip = theta + Math.sin(saltoT * Math.PI) * 0.48;
      const armSplay = 0.25 + Math.sin(saltoT * Math.PI) * 0.28;

      return {
        hip: rotateAroundPivot(pivot, 0, 0, 0, theta),
        shoulderCenter: rotateAroundPivot(pivot, 0, 0.62 * s, 0, theta),
        leftShoulder: rotateAroundPivot(pivot, -0.24 * s, 0.62 * s, 0, theta),
        rightShoulder: rotateAroundPivot(pivot, 0.24 * s, 0.62 * s, 0, theta),
        head: rotateAroundPivot(pivot, 0, 0.88 * s, -0.06 * s, headWhip),
        backKnee: rotateAroundPivot(pivot, -0.2 * s, -0.44 * s, 0.14 * s, theta),
        frontKnee: rotateAroundPivot(pivot, 0.2 * s, -0.42 * s, 0.22 * s, theta),
        backFoot: rotateAroundPivot(pivot, -0.24 * s, -0.84 * s, 0.04 * s, theta),
        frontFoot: rotateAroundPivot(pivot, 0.24 * s, -0.82 * s, 0.18 * s, theta),
        leftElbow: rotateAroundPivot(pivot, -(0.46 + armSplay) * s, 0.52 * s, 0.14 * s, theta),
        offHand: rotateAroundPivot(pivot, -(0.68 + armSplay) * s, 0.36 * s, 0.28 * s, theta),
        rightElbow: rotateAroundPivot(pivot, (0.46 + armSplay) * s, 0.56 * s, -0.1 * s, theta),
        spearHand: rotateAroundPivot(pivot, (0.68 + armSplay) * s, 0.42 * s, -0.22 * s, theta),
        headRadius: 0.21 * s,
      };
    }

    if (zone === 'legs') {
      const t = Math.min(1, fighter.deathTimer / 0.52);
      const ease = 1 - (1 - t) * (1 - t);
      const theta = ease * Math.PI * 0.58;
      const kickUp = Math.sin(t * Math.PI) * 0.72;
      const pivot: Vec3 = {
        x: fighter.x,
        y: Math.max(floorY + 0.06 * s, baseY + (0.78 - ease * 0.62) * s),
        z: fighter.z,
      };
      const legTheta = theta + kickUp;

      return {
        hip: rotateAroundPivot(pivot, 0, 0, 0, theta),
        shoulderCenter: rotateAroundPivot(pivot, 0, 0.62 * s, 0, theta),
        leftShoulder: rotateAroundPivot(pivot, -0.24 * s, 0.62 * s, 0, theta),
        rightShoulder: rotateAroundPivot(pivot, 0.24 * s, 0.62 * s, 0, theta),
        head: rotateAroundPivot(pivot, 0, 0.87 * s, 0.08 * s, theta),
        backKnee: rotateAroundPivot(pivot, -0.22 * s, -0.42 * s, 0.18 * s, legTheta),
        frontKnee: rotateAroundPivot(pivot, 0.24 * s, -0.4 * s, 0.28 * s, legTheta + 0.2),
        backFoot: rotateAroundPivot(pivot, -0.28 * s, -0.86 * s, 0.14 * s, legTheta + 0.15),
        frontFoot: rotateAroundPivot(pivot, 0.3 * s, -0.84 * s, 0.26 * s, legTheta + 0.35),
        leftElbow: rotateAroundPivot(pivot, -0.46 * s, 0.76 * s, 0.28 * s, theta),
        offHand: rotateAroundPivot(pivot, -0.62 * s, 0.96 * s, 0.45 * s, theta),
        rightElbow: rotateAroundPivot(pivot, 0.46 * s, 0.72 * s, 0.22 * s, theta),
        spearHand: rotateAroundPivot(pivot, 0.64 * s, 0.9 * s, 0.38 * s, theta),
        headRadius: 0.21 * s,
      };
    }

    const t = Math.min(1, fighter.deathTimer / 0.56);
    const airArc = Math.sin(Math.min(1, t * 1.15) * Math.PI);
    const landFlat = Math.max(0, (t - 0.45) / 0.55);
    const bellyPush = (0.34 * airArc + 0.12) * s;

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
    const leftShoulder: Vec3 = { x: shoulderCenter.x - fz * 0.25 * s, y: shoulderCenter.y, z: shoulderCenter.z };
    const rightShoulder: Vec3 = { x: shoulderCenter.x + fz * 0.25 * s, y: shoulderCenter.y, z: shoulderCenter.z };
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

  const sinB = Math.sin(fighter.bodyYaw);
  const cosB = Math.cos(fighter.bodyYaw);
  const toWorld = (localRight: number, y: number, localFwd: number): Vec3 => ({
    x: fighter.x + localRight * cosB + localFwd * sinB,
    y,
    z: fighter.z - localRight * sinB + localFwd * cosB,
  });
  const addLocal = (origin: Vec3, localRight: number, dy: number, localFwd: number): Vec3 => ({
    x: origin.x + localRight * cosB + localFwd * sinB,
    y: origin.y + dy,
    z: origin.z - localRight * sinB + localFwd * cosB,
  });

  const strideAmt = isAirborne ? 0 : fighter.speedRatio * Math.max(0, 1 - lean * 4);
  const strideSin = Math.sin(fighter.walkCycle) * 0.24 * strideAmt * s;
  const strideLiftA = Math.max(0, Math.sin(fighter.walkCycle)) * 0.1 * strideAmt * s;
  const strideLiftB = Math.max(0, -Math.sin(fighter.walkCycle)) * 0.1 * strideAmt * s;

  const backFoot = toWorld(-0.115 * s, baseY + footLift + strideLiftA, -(0.16 * s - strideSin));
  const frontFoot = toWorld(0.115 * s, baseY + footLift + strideLiftB, 0.18 * s - strideSin);

  const kneeFwd = (0.18 * lean + 0.22 * groundedCrouch + 0.2 * airTuck) * s;
  const kneeDrop = (0.09 * lean + 0.18 * groundedCrouch) * s;
  const backKnee = toWorld(
    -0.105 * s,
    baseY + 0.46 * s - kneeDrop + footLift * 0.7 + strideLiftA * 0.5,
    -0.06 * s + kneeFwd + strideSin * 0.65
  );
  const frontKnee = toWorld(
    0.105 * s,
    baseY + 0.46 * s - kneeDrop + footLift * 0.7 + strideLiftB * 0.5,
    0.12 * s + kneeFwd * 0.75 - strideSin * 0.65
  );

  const sideAmt = Math.abs(sideLean);
  const hipDrop = (0.36 * lean * (1 - sideAmt * 0.25) + 0.38 * groundedCrouch + 0.08 * sideAmt) * s;
  const hipBob = Math.abs(Math.cos(fighter.walkCycle)) * 0.04 * strideAmt * s;
  const hip = toWorld(
    sideLean * 0.14 * s,
    baseY + 0.88 * s - hipDrop + hipBob,
    -(0.08 * lean + 0.08 * groundedCrouch) * s
  );

  const leanAngle = lean * MATRIX_MAX_LEAN_RAD * (1 - sideAmt * 0.32);
  const crouchFwd = groundedCrouch * 0.26;
  const tilt = leanAngle - crouchFwd;
  const torsoLen = (0.64 - 0.1 * groundedCrouch) * s;

  const shoulderCenter = addLocal(
    hip,
    sideLean * 0.34 * s,
    Math.cos(tilt) * torsoLen * (1 - sideAmt * 0.08),
    -Math.sin(tilt) * torsoLen
  );

  const shoulderHalf = 0.26 * s;
  const twistRad = sideLean * 0.98;
  const shCos = Math.cos(twistRad);
  const shSin = Math.sin(twistRad);
  const leftShoulder = addLocal(shoulderCenter, -shoulderHalf * shCos, -sideLean * 0.05 * s, shoulderHalf * shSin);
  const rightShoulder = addLocal(shoulderCenter, shoulderHalf * shCos, sideLean * 0.05 * s, -shoulderHalf * shSin);

  const headOffset = 0.25 * s;
  const headTilt = leanAngle * 0.78 - crouchFwd * 0.35;
  const head = addLocal(
    shoulderCenter,
    sideLean * 0.14 * s,
    Math.cos(headTilt) * headOffset,
    -Math.sin(headTilt) * headOffset
  );

  const matrixWaveT = fighter.animTime * 11.5;
  const waveSin = Math.sin(matrixWaveT);
  const waveCos = Math.cos(matrixWaveT);
  const walkSwing = Math.sin(fighter.walkCycle) * 0.16 * strideAmt;

  const leftElbow = addLocal(
    leftShoulder,
    -(0.16 + 0.24 * lean + waveCos * 0.08 * lean) * s,
    -(0.22 - 0.3 * lean - waveSin * 0.12 * lean) * s,
    (0.06 + walkSwing * 0.6 - 0.1 * lean + waveSin * 0.1 * lean) * s
  );
  const offHand = addLocal(
    leftElbow,
    -(0.06 + 0.18 * lean + waveSin * 0.18 * lean) * s,
    -(0.16 - 0.34 * lean - waveCos * 0.2 * lean) * s,
    (0.12 + walkSwing - 0.14 * lean + waveCos * 0.16 * lean) * s
  );

  const aimDir = computeAimVector3D(fighter.facingZ, fighter.aimYaw, fighter.aimPitch);
  const recoilBack = fighter.recoilKick * 0.14 * s;
  const recoilUp = fighter.recoilKick * 0.09 * s;
  const armLen = (0.52 + 0.1 * lean - recoilBack) * s;
  const matrixArmSway = (1 - Math.min(1, fighter.recoilKick * 2)) * lean;

  const swayRight = (0.14 * matrixArmSway + waveCos * 0.04 * matrixArmSway) * s;
  const spearHand: Vec3 = {
    x: rightShoulder.x + aimDir.x * armLen + swayRight * cosB,
    y: rightShoulder.y + aimDir.y * armLen + recoilUp + (0.08 + waveSin * 0.05) * matrixArmSway * s,
    z: rightShoulder.z + aimDir.z * armLen - swayRight * sinB,
  };
  const elbowMid: Vec3 = {
    x: (rightShoulder.x + spearHand.x) * 0.5,
    y: (rightShoulder.y + spearHand.y) * 0.5,
    z: (rightShoulder.z + spearHand.z) * 0.5,
  };
  const rightElbow = addLocal(
    elbowMid,
    (0.11 + 0.12 * lean) * s,
    -(0.12 - 0.14 * lean - waveSin * 0.06 * lean) * s,
    -0.06 * s
  );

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
  const torsoStart: Vec3 = {
    x: sk.hip.x + (sk.shoulderCenter.x - sk.hip.x) * 0.24,
    y: sk.hip.y + (sk.shoulderCenter.y - sk.hip.y) * 0.24,
    z: sk.hip.z + (sk.shoulderCenter.z - sk.hip.z) * 0.24,
  };

  return {
    headCenter: sk.head,
    headRadius: 0.165 * s,
    torsoA: torsoStart,
    torsoB: sk.shoulderCenter,
    torsoRadius: (0.12 - sideTwist * 0.03) * s,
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

export function buildFighterHitboxCache(fighters: FighterState[]): Map<FighterState, FighterHitboxPair> {
  const map = new Map<FighterState, FighterHitboxPair>();
  for (const f of fighters) {
    if (!f.alive) continue;
    map.set(f, {
      live: computeFighterHitboxes3D(f),
      upright: computeFighterHitboxes3D(f, 0, {
        ignoreJump: true,
        ignoreCrouch: true,
        sideLeanOverride: 0,
      }),
    });
  }
  return map;
}

export function getSpearSpawnPoint3D(fighter: FighterState): Vec3 {
  const sk = computeFighterSkeleton3D(fighter);
  return { ...sk.spearHand };
}

/**
 * CS2 First-Person eye-centered bullet spawn: eliminates right-hand left-peek wall clipping
 * and guarantees that if your crosshair sees over a crouch box or past a wall corner, your shot clears it!
 */
export function getPlayerEyeSpawnPoint3D(fighter: FighterState): Vec3 {
  const isAirborne = fighter.jumpY > 0.04;
  const groundedCrouch = isAirborne ? 0 : fighter.crouchProgress;
  const eyeY = Math.max(
    0.45,
    fighter.groundY + 1.66 * fighter.scale + fighter.jumpY - groundedCrouch * 0.62 * fighter.scale - fighter.landingDip
  );
  const sinL = Math.sin(fighter.lookYaw) * fighter.facingZ;
  const cosL = Math.cos(fighter.lookYaw) * fighter.facingZ;
  return {
    x: fighter.x + sinL * 0.24,
    y: eyeY - 0.03,
    z: fighter.z + cosL * 0.24,
  };
}
