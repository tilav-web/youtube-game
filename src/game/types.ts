export interface Vec2 {
  x: number;
  y: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type GameMode = 'endless' | 'duel';
export type GameScreen = 'menu' | 'playing' | 'paused' | 'gameover';
export type Difficulty = 'easy' | 'medium' | 'hard';
export type WeaponType = 'rifle' | 'neon' | 'knife' | 'grenade' | 'triple' | 'heavy' | 'emp';

export type GrenadeThrowMode = 'long' | 'medium' | 'short';
export type PowerupKind = 'rifle_ammo' | 'grenade' | 'minigun' | 'medkit' | 'shield' | 'freeze';
export type FighterId = 'p1' | 'p2';
export type HitZone = 'head' | 'torso' | 'arms' | 'legs';

export interface FighterSkeleton3D {
  backFoot: Vec3;
  frontFoot: Vec3;
  backKnee: Vec3;
  frontKnee: Vec3;
  hip: Vec3;
  shoulderCenter: Vec3;
  leftShoulder: Vec3;
  rightShoulder: Vec3;
  leftElbow: Vec3;
  rightElbow: Vec3;
  head: Vec3;
  offHand: Vec3;
  spearHand: Vec3;
  headRadius: number;
}

export interface FighterHitboxes3D {
  headCenter: Vec3;
  headRadius: number;
  torsoA: Vec3;
  torsoB: Vec3;
  torsoRadius: number;
  legBackFoot: Vec3;
  legBackKnee: Vec3;
  legFrontFoot: Vec3;
  legFrontKnee: Vec3;
  hip: Vec3;
  limbRadius: number;
  leftShoulder: Vec3;
  rightShoulder: Vec3;
  leftElbow: Vec3;
  offHand: Vec3;
  rightElbow: Vec3;
  spearHand: Vec3;
  armRadius: number;
}

export interface WeaponConfig {
  id: WeaponType;
  name: string;
  shortName: string;
  description: string;
  damage: number;
  speedMult: number;
  gravityScale: number;
  clashPower: number;
  length: number; // meters in 3D world
  color: string;
  cost: number;
  packAmount: number;
}

export interface SkinConfig {
  id: string;
  name: string;
  color: string;
  glow: string;
  cost: number;
}

export interface FighterState {
  id: FighterId;
  name: string;
  x: number; // lateral meters
  groundY: number; // deck elevation in meters (0 = base bridge)
  z: number; // depth meters (p1 at 0, p2 at 20..56m)
  facingZ: 1 | -1; // +1 looks down +Z, -1 looks down -Z
  scale: number;
  color: string;
  glow: string;
  hp: number;
  maxHp: number;
  helmetHp: number;
  shieldHp: number;
  isBoss: boolean;

  // Matrix backbend & Shift+A/D shoulder-twist dodge state
  dodgeInput: boolean;
  leanProgress: number; // 0 = upright, 1 = full 82° Matrix backbend
  sideLean: number; // -1 (Shift+A left twist), 0 (center), +1 (Shift+D right twist)
  stamina: number; // 0..1
  staminaRecoveryDelay: number;
  dodgeDisabledTimer: number;

  // CS-style Jump & Crouch state (meters)
  jumpY: number; // 0 on deck, > 0 airborne height in meters
  jumpVy: number;
  jumpBufferTimer: number;
  landingDip: number;
  recoilKick: number; // 0..1
  muzzleFlashTimer: number;
  crouchInput: boolean;
  crouchProgress: number; // 0 = standing, 1 = crouch / mid-air leg tuck

  // CS2 First-Person Camera Look + Weapon Aim + AK-47 Spray Recoil + Loadout Mag/Knife state
  throwCooldown: number; // game-time cooldown
  realFireCooldown: number; // real-time floor to prevent Matrix-tap fire-rate exploit
  magAmmo: number; // current rounds loaded in default pistol magazine (0..12)
  magCapacity: number; // default pistol magazine capacity (12, infinite reserve!)
  rifleMag: number; // current rounds loaded in Slot 1 AK-47 magazine (0..30, starts empty!)
  rifleMagCapacity: number; // AK-47 magazine capacity (30)
  rifleReserve: number; // AK-47 reserve ammo earned from supply drops (starts at 0!)
  grenadeCount: number; // Slot 4 CS2 HE Frag Grenades earned from supply drops (0..3)
  grenadePinPulled: boolean; // True while holding LMB/RMB with pin pulled preparing to throw!
  grenadeHoldMode: GrenadeThrowMode; // LMB = long, LMB+RMB = medium, RMB = short (CS2 authentic!)
  grenadeHoldTime: number; // Seconds spent holding primed grenade (drives cock-back animation!)
  grenadeThrowAnim: number; // > 0 = brief forward arm follow-through swing right after release
  reloadTimer: number; // > 0 = seconds remaining on real-time pistol/rifle reload
  reloadDuration: number; // total duration of active reload (for HUD/crosshair progress)
  knifeSlashTimer: number; // > 0 = active CS2 melee blade attack animation
  knifeSlashDuration: number; // duration of active knife slash/stab animation
  knifeAttackMode: 'slash' | 'stab'; // LMB fast slash vs RMB heavy stab (CS2 authentic!)
  equipTimer: number; // > 0 = active CS2 weapon draw / Karambit spin / AK-47 bolt-rack animation
  equipDuration: number; // total duration of current weapon deploy animation
  minigunTimer: number; // > 0 = legacy/overdrive rapid-fire timer
  sprayIndex: number; // continuous spray shot index (0..29) driving CS2 AK-47 T-pattern
  sprayDecayTimer: number; // grace window before spray pattern resets on fire release
  recoilPitch: number; // smooth CS2 camera/crosshair vertical viewpunch (radians)
  recoilYaw: number; // smooth CS2 camera/crosshair horizontal viewpunch (radians)
  overcharged: boolean;
  lookYaw: number; // horizontal camera turn (radians, 360° unbounded; 0 = +Z, +PI/2 = +X)
  lookPitch: number; // vertical camera turn (radians, + = look up)
  bodyYaw: number; // 3D world orientation of fighter skeleton (radians, 0 = +Z)
  aimYaw: number; // bullet launch lateral radians relative to facingZ
  aimPitch: number; // bullet launch elevation radians
  aimPower: number; // 0..1
  selectedWeapon: WeaponType;
  hitFlashTimer: number;
  deathTimer: number;
  deathHitZone: HitZone | null;
  alive: boolean;

  // CS2 WASD Movement & Walk state
  moveForward: number; // -1..+1
  moveRight: number; // -1..+1
  vx: number; // m/s lateral velocity
  vz: number; // m/s depth velocity
  walkCycle: number; // radians
  speedRatio: number; // 0..1 normalized horizontal speed
  animTime: number;

  // AI parameters & CS2 Cover-Peek state
  aiThinkTimer: number;
  aiAccuracy: number;
  aiCanDodge: boolean;
  aiCanParry: boolean;
  aiBurstRemaining: number;
  aiStrafeDir: -1 | 0 | 1;
  aiStrafeTimer: number;
  aiCoverState: 'exposed' | 'hiding' | 'peeking';
  aiCoverTimer: number;
  aiTargetX: number | null;
  aiTargetZ: number | null;
}

export interface SpearEntity {
  id: number;
  owner: FighterId;
  weapon: WeaponType;
  x: number;
  y: number;
  z: number;
  prevX: number;
  prevY: number;
  prevZ: number;
  vx: number;
  vy: number;
  vz: number;
  spinAngle: number;
  spinVel: number;
  length: number;
  damage: number;
  gravityScale: number;
  clashPower: number;
  color: string;
  overcharged: boolean;
  wallbanged: boolean;
  penetratedObstacleIds: number[];
  active: boolean;
  deflected: boolean;
  stuck: boolean;
  age: number;
  trail: Vec3[];
  nearMissChecked: Record<FighterId, boolean>;
  wouldHitUpright: Record<FighterId, boolean>;
  minLeaningDist: Record<FighterId, number>;
  jumpDodgeChecked: Record<FighterId, boolean>;
  wouldHitStandingLow: Record<FighterId, boolean>;
}

export type ObstacleKind = 'shield' | 'barrel' | 'cover_full' | 'cover_half';

export interface ObstacleEntity {
  id: number;
  kind: ObstacleKind;
  x: number;
  y: number;
  z: number;
  baseX: number;
  baseY: number;
  width: number; // meters (X span)
  height: number; // meters (Y span)
  depth: number; // meters (Z span)
  hp: number;
  maxHp: number;
  indestructible?: boolean;
  accent?: string;
  moveAmpX: number;
  moveAmpY: number;
  moveSpeed: number;
  phase: number;
  alive: boolean;
  flashTimer: number;
}

export interface GrenadeEntity {
  id: number;
  owner: FighterId;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  fuse: number; // seconds remaining before detonation
  maxFuse: number;
  spin: number;
  alive: boolean;
  trail: Vec3[];
}

export interface PowerupEntity {
  id: number;
  kind: PowerupKind;
  x: number;
  y: number;
  z: number;
  baseX: number;
  baseY: number;
  radius: number; // collision sphere radius in meters
  driftAmpX: number;
  driftSpeed: number;
  phase: number;
  life: number;
  maxLife: number;
  alive: boolean;
}

export interface Particle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  gravity: number;
}

export interface ShockwaveRing {
  x: number;
  y: number;
  z: number;
  radius: number;
  maxRadius: number;
  life: number;
  maxLife: number;
  color: string;
  lineWidth: number;
}

export interface FloatingText {
  x: number;
  y: number;
  z: number;
  vy: number;
  text: string;
  subText?: string;
  color: string;
  life: number;
  maxLife: number;
  scale: number;
}

export interface SaveData {
  bestScore: number;
  bestWave: number;
  coins: number;
  ammo: Record<WeaponType, number>;
  unlockedSkins: string[];
  equippedSkin: string;
  difficulty: Difficulty;
  mouseSensitivity: number;
  masterVolume: number;
}
