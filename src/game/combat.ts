import { buildFighterHitboxCache } from './fighter';
import { ARENA_HALF_D, ARENA_HALF_W } from './maps';
import {
  evaluateJumpNearMiss3D,
  evaluateMatrixNearMiss3D,
  getSpearSweptSegment3D,
  hasLineOfSight3D,
  probeSpearObstacle3D,
  resolveSpearClash3D,
  resolveSpearObstacleHit3D,
  stepSpear3D,
  testSpearHitsFighter3D,
  testSpearHitsPowerup3D,
} from './physics';
import type {
  FighterId,
  FighterState,
  HitZone,
  ObstacleEntity,
  PowerupEntity,
  SpearEntity,
  Vec3,
  WeaponType,
} from './types';

export const MAX_SPEARS = 48;

export interface HitDamageOutcome {
  damage: number;
  label: string;
  labelColor: string;
  crackedHelmet: boolean;
  isLethalHeadshot: boolean;
}

/**
 * Computes zone-specific HP damage with lethal CS2-style headshots:
 * - Unhelmeted headshot on bots: 3.4x damage (heavy 1-taps standard bots, pulse 2-taps!).
 * - Helmeted headshot on bots (non-heavy): cracks helmet AND still deals 1.6x (beats body shot).
 * - Headshot on player: 2.35x unhelmeted / 1.0x helmet crack so Matrix Dodge stays decisive & fair.
 */
export function computeHitDamage(params: {
  baseDamage: number;
  zone: HitZone;
  weapon: WeaponType;
  targetId: FighterId;
  targetHelmetHp: number;
  targetLeanProgress: number;
}): HitDamageOutcome {
  const { baseDamage, zone, weapon, targetId, targetHelmetHp, targetLeanProgress } = params;
  let mult = 1.0;
  let label = '';
  let labelColor = '#ff2e88';
  let crackedHelmet = false;
  let isLethalHeadshot = false;

  if (zone === 'head') {
    if (targetHelmetHp > 0 && weapon !== 'heavy') {
      crackedHelmet = true;
      mult = targetId === 'p2' ? 1.6 : 1.0;
      label = 'HELMET CRACK!';
      labelColor = '#ffd166';
    } else {
      isLethalHeadshot = true;
      mult = targetId === 'p2' ? 3.4 : 2.35;
      label = 'HEADSHOT!';
      labelColor = '#ffd166';
    }
  } else if (zone === 'legs') {
    mult = 0.65;
    label = targetLeanProgress > 0.35 ? 'LEG PUNISH!' : 'LEG HIT';
    labelColor = '#ff6b4a';
  } else if (zone === 'arms') {
    mult = 0.65;
    label = 'ARM HIT';
    labelColor = '#ff8c42';
  }

  return {
    damage: Math.round(baseDamage * mult),
    label,
    labelColor,
    crackedHelmet,
    isLethalHeadshot,
  };
}

export function canFighterFire(fighter: FighterState): boolean {
  if (!fighter.alive || fighter.throwCooldown > 0 || fighter.realFireCooldown > 0) return false;
  if (fighter.id === 'p1' && fighter.minigunTimer <= 0) {
    if (fighter.equipTimer > 0.14) return false;
    if (fighter.selectedWeapon === 'knife') return true;
    if (fighter.selectedWeapon === 'grenade') return fighter.grenadeCount > 0;
    if (fighter.selectedWeapon === 'rifle') {
      if (fighter.reloadTimer > 0 || fighter.rifleMag <= 0) return false;
    } else if (fighter.selectedWeapon === 'neon') {
      if (fighter.reloadTimer > 0 || fighter.magAmmo <= 0) return false;
    }
  }
  return true;
}

export interface KnifeSlashResult {
  hitEnemy: FighterState | null;
  backstab: boolean;
  damage: number;
  hitPowerup: PowerupEntity | null;
  hitBarrel: ObstacleEntity | null;
}

/**
 * CS2 Cyber-Knife melee attack (authentic LMB vs RMB split!):
 * - 'slash' (LMB): fast, wider horizontal cut (3.25m reach) -> 50 front / 110 backstab
 * - 'stab'  (RMB): heavy forward thrust (2.95m reach) -> 95 front / 260 instant-kill BACKSTAB!
 */
export function performKnifeSlash(params: {
  attacker: FighterState;
  enemies: FighterState[];
  obstacles: ObstacleEntity[];
  powerups: PowerupEntity[];
  mode?: 'slash' | 'stab';
}): KnifeSlashResult {
  const { attacker, enemies, obstacles, powerups, mode = 'slash' } = params;
  const isStab = mode === 'stab';
  const reach = isStab ? 2.95 : 3.25;
  const minDot = isStab ? 0.62 : 0.45;
  const fwdX = Math.sin(attacker.lookYaw) * attacker.facingZ;
  const fwdZ = Math.cos(attacker.lookYaw) * attacker.facingZ;
  const eyePos: Vec3 = {
    x: attacker.x,
    y: attacker.groundY + 1.4 * attacker.scale + attacker.jumpY,
    z: attacker.z,
  };

  let bestEnemy: FighterState | null = null;
  let bestDist = reach;
  for (const e of enemies) {
    if (!e.alive) continue;
    const dx = e.x - attacker.x;
    const dz = e.z - attacker.z;
    const dist = Math.hypot(dx, dz);
    if (dist > bestDist) continue;
    const dot = dist > 0.01 ? (dx * fwdX + dz * fwdZ) / dist : 1;
    if (dot < minDot) continue;
    const targetChest: Vec3 = { x: e.x, y: e.groundY + 1.2 * e.scale + e.jumpY, z: e.z };
    if (!hasLineOfSight3D(eyePos, targetChest, obstacles)) continue;
    bestDist = dist;
    bestEnemy = e;
  }

  if (bestEnemy) {
    const enemyFwdX = Math.sin(bestEnemy.bodyYaw);
    const enemyFwdZ = Math.cos(bestEnemy.bodyYaw);
    const backstab = fwdX * enemyFwdX + fwdZ * enemyFwdZ > 0.35;
    const damage = isStab ? (backstab ? 260 : 95) : backstab ? 110 : 50;
    return {
      hitEnemy: bestEnemy,
      backstab,
      damage,
      hitPowerup: null,
      hitBarrel: null,
    };
  }

  // Also allow slicing nearby floating Supply Drop crates or TNT barrels!
  for (const pu of powerups) {
    if (!pu.alive) continue;
    const dx = pu.x - attacker.x;
    const dz = pu.z - attacker.z;
    const dist = Math.hypot(dx, dz);
    if (dist <= reach + 0.5 && (dist < 0.1 || (dx * fwdX + dz * fwdZ) / dist >= 0.4)) {
      return { hitEnemy: null, backstab: false, damage: 0, hitPowerup: pu, hitBarrel: null };
    }
  }
  for (const obs of obstacles) {
    if (!obs.alive || obs.kind !== 'barrel') continue;
    const dx = obs.x - attacker.x;
    const dz = obs.z - attacker.z;
    const dist = Math.hypot(dx, dz);
    if (dist <= reach + 0.4 && (dist < 0.1 || (dx * fwdX + dz * fwdZ) / dist >= 0.4)) {
      return { hitEnemy: null, backstab: false, damage: 0, hitPowerup: null, hitBarrel: obs };
    }
  }

  return { hitEnemy: null, backstab: false, damage: 0, hitPowerup: null, hitBarrel: null };
}

/**
 * Sets both game-time and real-time fire cooldowns:
 * - Slot 1 AK-47 Rifle: crisp CS2 ~600 RPM full-auto (0.105s cadence!)
 * - Slot 2 Pulse Pistol: reliable sidearm cadence (0.20s)
 * - Slot 3 Cyber Knife: snappy melee slash cadence (0.38s)
 */
export function applyFireCooldowns(
  fighter: FighterState,
  weapon: WeaponType,
  isMatrixShot: boolean,
  botCooldown: number
): void {
  if (fighter.id === 'p2') {
    fighter.throwCooldown = botCooldown;
    fighter.realFireCooldown = 0;
    return;
  }

  if (weapon === 'knife') {
    const cd = fighter.knifeAttackMode === 'stab' ? 0.78 : 0.38;
    fighter.throwCooldown = cd;
    fighter.realFireCooldown = cd;
    return;
  }

  if (weapon === 'grenade') {
    fighter.throwCooldown = 0.55;
    fighter.realFireCooldown = 0.55;
    return;
  }

  if (fighter.minigunTimer > 0) {
    if (isMatrixShot) {
      fighter.stamina = Math.max(0, fighter.stamina - 0.04);
      fighter.throwCooldown = 0.02;
      fighter.realFireCooldown = 0.085;
    } else {
      fighter.throwCooldown = 0.075;
      fighter.realFireCooldown = 0.072;
    }
    return;
  }

  if (weapon === 'rifle') {
    if (isMatrixShot) {
      fighter.stamina = Math.max(0, fighter.stamina - 0.055);
      fighter.throwCooldown = 0.03;
      fighter.realFireCooldown = 0.11;
    } else {
      fighter.throwCooldown = 0.105;
      fighter.realFireCooldown = 0.102;
    }
    return;
  }

  if (isMatrixShot) {
    fighter.stamina = Math.max(0, fighter.stamina - 0.16);
    fighter.throwCooldown = weapon === 'heavy' ? 0.09 : 0.065;
    fighter.realFireCooldown = weapon === 'heavy' ? 0.32 : 0.24;
  } else {
    const playerCd = weapon === 'heavy' ? 0.3 : 0.22;
    fighter.throwCooldown = playerCd;
    fighter.realFireCooldown = weapon === 'heavy' ? 0.28 : 0.2;
  }
}

export function pruneSpears(spears: SpearEntity[], arenaDistance: number): void {
  const maxX = Math.max(ARENA_HALF_W + 22, arenaDistance + 22);
  const maxZ = Math.max(ARENA_HALF_D + 22, arenaDistance + 22);
  let write = 0;
  for (let i = 0; i < spears.length; i++) {
    const s = spears[i];
    const keep = s.age < (s.stuck ? 2.6 : 6.5) && Math.abs(s.x) < maxX && Math.abs(s.z) < maxZ && s.y > -4;
    if (keep) {
      spears[write++] = s;
    }
  }
  spears.length = write;

  while (spears.length > MAX_SPEARS) {
    const debrisIdx = spears.findIndex((s) => !s.active || s.deflected || s.stuck);
    if (debrisIdx !== -1) {
      spears.splice(debrisIdx, 1);
    } else {
      spears.shift();
    }
  }
}

export interface CombatCallbacks {
  onClash(x: number, y: number, z: number, winner: 'both' | 'a' | 'b', a: SpearEntity, b: SpearEntity): void;
  onObstacleShieldBlock(s: SpearEntity, obs: ObstacleEntity): void;
  onObstacleShieldBreak(s: SpearEntity, obs: ObstacleEntity): void;
  onCoverImpact?(hitPoint: Vec3, exitPoint: Vec3 | null, s: SpearEntity, obs: ObstacleEntity, wallbang: boolean): void;
  onBarrelExplode(obs: ObstacleEntity, attacker: FighterId): void;
  onPowerupHit?(s: SpearEntity, pu: PowerupEntity): void;
  onFighterHit(s: SpearEntity, target: FighterState, zone: HitZone): void;
  onMatrixDodge(target: FighterState): void;
  onJumpDodge(target: FighterState): void;
}

function approxFighterSweepT(sp: SpearEntity, target: FighterState): number {
  const seg = getSpearSweptSegment3D(sp);
  const abx = seg.b.x - seg.a.x;
  const aby = seg.b.y - seg.a.y;
  const abz = seg.b.z - seg.a.z;
  const lenSq = abx * abx + aby * aby + abz * abz;
  if (lenSq <= 1e-6) return 0;
  const ty = target.groundY + target.jumpY + 1.15 * target.scale;
  const t = ((target.x - seg.a.x) * abx + (ty - seg.a.y) * aby + (target.z - seg.a.z) * abz) / lenSq;
  return Math.max(0, Math.min(1, t));
}

export function stepCombatPhysics(params: {
  dt: number;
  arenaDistance: number;
  p1: FighterState;
  enemies: FighterState[];
  spears: SpearEntity[];
  obstacles: ObstacleEntity[];
  powerups?: PowerupEntity[];
  cb: CombatCallbacks;
}): void {
  const { dt, arenaDistance, p1, enemies, spears, obstacles, powerups = [], cb } = params;

  for (const s of spears) {
    stepSpear3D(s, dt, 0);
  }

  // 1. 3D Mid-Air Bullet Clash & Parry
  for (let i = 0; i < spears.length; i++) {
    for (let j = i + 1; j < spears.length; j++) {
      const a = spears[i];
      const b = spears[j];
      const outcome = resolveSpearClash3D(a, b);
      if (outcome.occurred) {
        cb.onClash(outcome.point.x, outcome.point.y, outcome.point.z, outcome.winner, a, b);
      }
    }
  }

  // 2. Unified Parametric Sweep Ordering: Obstacles, Powerups & Fighters (ordered by exact distance `t`!)
  // Guarantees a wall BEHIND a fighter never steals a bullet that hit the fighter first, AND a wall IN FRONT
  // resolves wallbang attenuation / cover blocking BEFORE checking the fighter behind it!
  const allFighters = [p1, ...enemies];
  const hbCache = buildFighterHitboxCache(allFighters);

  for (const s of spears) {
    if (!s.active || s.deflected || s.stuck) continue;

    // Collect & sort all obstacle hits along this bullet's swept segment by tEnter
    const obsHits: { obs: ObstacleEntity; probe: ReturnType<typeof probeSpearObstacle3D> }[] = [];
    for (const obs of obstacles) {
      const probe = probeSpearObstacle3D(s, obs);
      if (probe.hit) {
        obsHits.push({ obs, probe });
      }
    }
    obsHits.sort((a, b) => a.probe.tEnter - b.probe.tEnter);

    // Find earliest fighter hit along this bullet's swept segment
    let earliestFighter: { target: FighterState; zone: HitZone; t: number } | null = null;
    for (const target of allFighters) {
      if (!target.alive) continue;
      const cached = hbCache.get(target);
      const zone = testSpearHitsFighter3D(s, target, cached?.live);
      if (zone) {
        const ft = approxFighterSweepT(s, target);
        if (!earliestFighter || ft < earliestFighter.t) {
          earliestFighter = { target, zone, t: ft };
        }
      }
    }

    // Resolve obstacles occurring strictly BEFORE the fighter hit (e.g. cover in front of enemy!)
    let obsIdx = 0;
    while (obsIdx < obsHits.length && s.active && !s.deflected) {
      const item = obsHits[obsIdx];
      if (earliestFighter && item.probe.tEnter > earliestFighter.t) {
        break;
      }
      obsIdx++;
      const res = resolveSpearObstacleHit3D(s, item.obs, item.probe);
      if (res === 'shield_block') {
        cb.onObstacleShieldBlock(s, item.obs);
      } else if (res === 'shield_break') {
        cb.onObstacleShieldBreak(s, item.obs);
      } else if (res === 'barrel_explode') {
        s.age = 99;
        cb.onBarrelExplode(item.obs, s.owner);
      } else if (res === 'cover_block') {
        cb.onCoverImpact?.(item.probe.hitPoint, null, s, item.obs, false);
      } else if (res === 'cover_wallbang') {
        cb.onCoverImpact?.(item.probe.hitPoint, item.probe.exitPoint, s, item.obs, true);
      }
    }

    // Check powerup crates (only if bullet is still active & hasn't been stopped by cover)
    if (s.active && !s.deflected && s.owner === 'p1' && powerups.length > 0 && cb.onPowerupHit) {
      for (const pu of powerups) {
        if (testSpearHitsPowerup3D(s, pu)) {
          pu.alive = false;
          s.active = false;
          s.age = 99;
          cb.onPowerupHit(s, pu);
          break;
        }
      }
    }

    // Resolve fighter hit (if bullet survived any closer cover/wallbang!)
    if (s.active && !s.deflected && earliestFighter) {
      cb.onFighterHit(s, earliestFighter.target, earliestFighter.zone);
    }

    // Resolve any remaining obstacles behind the fighter (if bullet missed all fighters)
    while (obsIdx < obsHits.length && s.active && !s.deflected) {
      const item = obsHits[obsIdx++];
      const res = resolveSpearObstacleHit3D(s, item.obs, item.probe);
      if (res === 'shield_block') {
        cb.onObstacleShieldBlock(s, item.obs);
      } else if (res === 'shield_break') {
        cb.onObstacleShieldBreak(s, item.obs);
      } else if (res === 'barrel_explode') {
        s.age = 99;
        cb.onBarrelExplode(item.obs, s.owner);
      } else if (res === 'cover_block') {
        cb.onCoverImpact?.(item.probe.hitPoint, null, s, item.obs, false);
      } else if (res === 'cover_wallbang') {
        cb.onCoverImpact?.(item.probe.hitPoint, item.probe.exitPoint, s, item.obs, true);
      }
    }

    // Near-miss Matrix & Jump Dodge evaluation for bullets still alive
    if (s.active && !s.deflected && !s.stuck) {
      for (const target of allFighters) {
        if (!target.alive) continue;
        const cached = hbCache.get(target);
        if (evaluateMatrixNearMiss3D(s, target, cached)) {
          cb.onMatrixDodge(target);
        } else if (evaluateJumpNearMiss3D(s, target, cached?.upright)) {
          cb.onJumpDodge(target);
        }
      }
    }
  }

  pruneSpears(spears, arenaDistance);
}
