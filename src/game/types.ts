export interface Vec2 {
  x: number;
  y: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type GameMode = 'endless' | 'local2p';
export type GameScreen = 'menu' | 'playing' | 'paused' | 'gameover';
export type AimStyle = 'slingshot' | 'direct';
export type Difficulty = 'easy' | 'medium' | 'hard';
export type WeaponType = 'neon' | 'triple' | 'heavy' | 'emp';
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
  legsA: Vec3;
  legsB: Vec3;
  legsRadius: number;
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
  x: number; // lateral meters (-3.2 .. +3.2)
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
  sideLean: number; // -1 (Shift+A left shoulder twist), 0 (center), +1 (Shift+D right shoulder twist)
  stamina: number; // 0..1
  staminaRecoveryDelay: number;
  dodgeDisabledTimer: number;

  // CS-style Jump & Crouch state (meters)
  jumpY: number; // 0 on deck, > 0 airborne height in meters!
  jumpVy: number;
  jumpBufferTimer: number;
  landingDip: number; // CS2-style camera dip on landing
  recoilKick: number; // CS2 FPS weapon recoil kick (0..1)
  muzzleFlashTimer: number;
  crouchInput: boolean;
  crouchProgress: number; // 0 = standing, 1 = crouch / mid-air leg tuck

  // CS2 First-Person Camera Look + Weapon Aim state
  throwCooldown: number;
  overcharged: boolean;
  charging: boolean;
  lookYaw: number; // CS2 mouselook horizontal turn (radians, + = look right)
  lookPitch: number; // CS2 mouselook vertical turn (radians, + = look up)
  aimYaw: number; // bullet launch lateral radians relative to facingZ
  aimPitch: number; // bullet launch elevation radians
  aimPower: number; // 0..1
  crosshairNormX: number; // 0 in CS2 fixed-center mode
  crosshairNormY: number; // 0 in CS2 fixed-center mode
  selectedWeapon: WeaponType;
  hitFlashTimer: number;
  deathTimer: number;
  deathHitZone: HitZone | null;
  alive: boolean;

  // CS2 WASD Movement & Walk state
  moveForward: number; // -1 (S), 0, +1 (W)
  moveRight: number; // -1 (A), 0, +1 (D)
  vx: number; // m/s lateral velocity
  vz: number; // m/s depth velocity
  walkCycle: number; // radians, drives weapon walk-bob, footsteps & 3D leg stride
  speedRatio: number; // 0..1 normalized horizontal speed
  animTime: number; // elapsed fighter animation clock (drives Matrix arm balance waves)

  // AI parameters
  aiThinkTimer: number;
  aiAccuracy: number;
  aiCanDodge: boolean;
  aiCanParry: boolean;
  aiBurstRemaining: number;
  aiStrafeDir: -1 | 0 | 1;
  aiStrafeTimer: number;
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
  active: boolean;
  deflected: boolean;
  stuck: boolean;
  hasSplit: boolean;
  age: number;
  trail: Vec3[];
  nearMissChecked: Record<FighterId, boolean>;
  wouldHitUpright: Record<FighterId, boolean>;
  minLeaningDist: Record<FighterId, number>;
  jumpDodgeChecked: Record<FighterId, boolean>;
  wouldHitStandingLow: Record<FighterId, boolean>;
}

export type ObstacleKind = 'shield' | 'ricochet' | 'barrel';

export interface ObstacleEntity {
  id: number;
  kind: ObstacleKind;
  x: number;
  y: number;
  z: number;
  baseX: number;
  baseY: number;
  width: number; // meters
  height: number; // meters
  depth: number; // meters
  hp: number;
  maxHp: number;
  moveAmpX: number;
  moveAmpY: number;
  moveSpeed: number;
  phase: number;
  alive: boolean;
  flashTimer: number;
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
  aimStyle: AimStyle;
  difficulty: Difficulty;
}
