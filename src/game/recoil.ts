import type { FighterState, WeaponType } from './types';

export interface SprayOffset {
  yaw: number; // radians (+ right, - left)
  pitch: number; // radians (+ up)
}

/**
 * Authentic 30-round CS2 AK-47 "T / Inverted-7" Spray Pattern (radians):
 * - Shot 1: pinpoint 1-tap accuracy (0, 0)
 * - Shots 2-8: vertical climb up the stem with slight left drift
 * - Shots 9-14: hard sweep LEFT across the top of the T
 * - Shots 15-22: wide sweep RIGHT across the top of the T
 * - Shots 23-30: recovery sweep back LEFT toward center
 */
export const AK47_SPRAY_PATTERN: ReadonlyArray<SprayOffset> = [
  { yaw: 0.0, pitch: 0.0 },
  { yaw: 0.002, pitch: 0.011 },
  { yaw: 0.004, pitch: 0.023 },
  { yaw: -0.002, pitch: 0.036 },
  { yaw: -0.006, pitch: 0.048 },
  { yaw: -0.01, pitch: 0.058 },
  { yaw: -0.014, pitch: 0.066 },
  { yaw: -0.02, pitch: 0.071 },
  { yaw: -0.032, pitch: 0.073 },
  { yaw: -0.045, pitch: 0.072 },
  { yaw: -0.054, pitch: 0.071 },
  { yaw: -0.058, pitch: 0.073 },
  { yaw: -0.048, pitch: 0.074 },
  { yaw: -0.032, pitch: 0.072 },
  { yaw: -0.012, pitch: 0.07 },
  { yaw: 0.01, pitch: 0.069 },
  { yaw: 0.028, pitch: 0.07 },
  { yaw: 0.044, pitch: 0.071 },
  { yaw: 0.056, pitch: 0.072 },
  { yaw: 0.062, pitch: 0.073 },
  { yaw: 0.055, pitch: 0.072 },
  { yaw: 0.042, pitch: 0.071 },
  { yaw: 0.026, pitch: 0.07 },
  { yaw: 0.008, pitch: 0.071 },
  { yaw: -0.01, pitch: 0.072 },
  { yaw: -0.024, pitch: 0.073 },
  { yaw: -0.034, pitch: 0.072 },
  { yaw: -0.026, pitch: 0.071 },
  { yaw: -0.012, pitch: 0.07 },
  { yaw: 0.004, pitch: 0.071 },
];

export interface ShotRecoilResult {
  bulletYawOffset: number;
  bulletPitchOffset: number;
  viewPunchYaw: number;
  viewPunchPitch: number;
  nextSprayIndex: number;
  sprayResetDelay: number;
}

/**
 * Evaluates CS2-style recoil for the current shot in a continuous spray.
 * - First tap (sprayIndex === 0) while standing still has zero pattern climb!
 * - Holding Crouch (C) tightens spray amplitude by 22% (authentic CS2 crouch-spray).
 * - Moving / jumping adds CS2 movement inaccuracy (counter-strafing restores razor accuracy).
 */
export function computeCS2ShotRecoil(
  fighter: FighterState,
  weapon: WeaponType,
  isMinigun: boolean,
  rng: () => number = Math.random
): ShotRecoilResult {
  const idx = Math.max(0, Math.min(AK47_SPRAY_PATTERN.length - 1, Math.floor(fighter.sprayIndex)));
  const base = AK47_SPRAY_PATTERN[idx];

  const isCrouchingGrounded = fighter.crouchProgress > 0.45 && fighter.jumpY <= 0.05;
  const weaponScale = isMinigun
    ? 0.72
    : weapon === 'rifle'
      ? 1.0
      : weapon === 'heavy'
        ? 1.15
        : weapon === 'triple'
          ? 0.8
          : 0.85;
  const crouchScale = isCrouchingGrounded ? 0.78 : 1.0;
  const scale = weaponScale * crouchScale;

  const patternYaw = base.yaw * scale;
  const patternPitch = base.pitch * scale;

  // Authentic CS2 dynamic inaccuracy (zero on stationary 1-tap, widens while running/jumping/spraying)
  const sprayInacc = idx === 0 ? 0 : 0.0025 + Math.min(0.0065, idx * 0.0003);
  const moveInacc =
    fighter.jumpY > 0.05
      ? 0.034
      : fighter.speedRatio > 0.25
        ? fighter.speedRatio * (isCrouchingGrounded ? 0.006 : 0.014)
        : 0;
  const totalInacc = (sprayInacc + moveInacc) * (isCrouchingGrounded ? 0.75 : 1.0);

  const randYaw = totalInacc > 0 ? (rng() * 2 - 1) * totalInacc : 0;
  const randPitch = totalInacc > 0 ? (rng() * 2 - 1) * totalInacc * 0.85 : 0;

  // Camera viewpunch reflects ~55% of spray climb so you feel the AK-47 kick & pull down naturally
  const punchPitch = idx === 0 ? (weapon === 'heavy' ? 0.018 : 0.009) : patternPitch * 0.56 + 0.006;
  const punchYaw = patternYaw * 0.5;

  const nextSprayIndex = (idx + 1) % AK47_SPRAY_PATTERN.length;
  const sprayResetDelay = isMinigun ? 0.24 : weapon === 'rifle' ? 0.32 : weapon === 'heavy' ? 0.42 : 0.36;

  return {
    bulletYawOffset: patternYaw + randYaw,
    bulletPitchOffset: patternPitch + randPitch,
    viewPunchYaw: punchYaw,
    viewPunchPitch: punchPitch,
    nextSprayIndex,
    sprayResetDelay,
  };
}

/**
 * Smoothly recovers CS2 camera viewpunch and winds down spray index when the player pauses firing.
 */
export function decayFighterRecoil(fighter: FighterState, realDt: number): void {
  if (fighter.sprayDecayTimer > 0) {
    fighter.sprayDecayTimer = Math.max(0, fighter.sprayDecayTimer - realDt);
  } else if (fighter.sprayIndex > 0) {
    fighter.sprayIndex = Math.max(0, fighter.sprayIndex - 26 * realDt);
  }

  // Smooth exponential spring recovery back to center aim
  const recoverRate = fighter.sprayDecayTimer > 0 ? 6.5 : 13.5;
  const damp = Math.exp(-recoverRate * realDt);
  fighter.recoilPitch *= damp;
  fighter.recoilYaw *= damp;
  if (Math.abs(fighter.recoilPitch) < 0.0004) fighter.recoilPitch = 0;
  if (Math.abs(fighter.recoilYaw) < 0.0004) fighter.recoilYaw = 0;
}
