import type { SaveData, SkinConfig, WeaponConfig, WeaponType } from './types';

export const WEAPONS: Record<WeaponType, WeaponConfig> = {
  neon: {
    id: 'neon',
    name: 'Pulse Pistol',
    shortName: 'PULSE',
    description: 'Unlimited straight cyber-pistol round. Instant, crisp aim.',
    damage: 22,
    speedMult: 1.0,
    gravityScale: 0,
    clashPower: 1,
    length: 1.15,
    color: '#00ff9c',
    cost: 0,
    packAmount: 0,
  },
  triple: {
    id: 'triple',
    name: 'Tri-Spread',
    shortName: 'SPREAD',
    description: 'Fires 3 straight spread bullets. Great for intercepting shots!',
    damage: 15,
    speedMult: 0.98,
    gravityScale: 0,
    clashPower: 1,
    length: 1.05,
    color: '#00e5ff',
    cost: 45,
    packAmount: 5,
  },
  heavy: {
    id: 'heavy',
    name: 'Magnum Slug',
    shortName: 'MAGNUM',
    description: 'High-caliber golden round. Shatters shields & pierces bullets!',
    damage: 38,
    speedMult: 1.12,
    gravityScale: 0,
    clashPower: 3,
    length: 1.45,
    color: '#ffd166',
    cost: 60,
    packAmount: 4,
  },
  emp: {
    id: 'emp',
    name: 'EMP Round',
    shortName: 'EMP',
    description: 'Disables enemy Matrix Dodge & strips shields on hit.',
    damage: 25,
    speedMult: 1.02,
    gravityScale: 0,
    clashPower: 2,
    length: 1.2,
    color: '#c77dff',
    cost: 55,
    packAmount: 4,
  },
};

export const WEAPON_ORDER: WeaponType[] = ['neon', 'triple', 'heavy', 'emp'];

export const SKINS: SkinConfig[] = [
  { id: 'matrix', name: 'MATRIX', color: '#00ff9c', glow: 'rgba(0, 255, 156, 0.55)', cost: 0 },
  { id: 'cyber', name: 'CYBER', color: '#00e5ff', glow: 'rgba(0, 229, 255, 0.55)', cost: 120 },
  { id: 'solar', name: 'SOLAR', color: '#ffd166', glow: 'rgba(255, 209, 102, 0.55)', cost: 200 },
  { id: 'phantom', name: 'PHANTOM', color: '#c77dff', glow: 'rgba(199, 125, 255, 0.55)', cost: 300 },
];

export function createDefaultSave(): SaveData {
  return {
    bestScore: 0,
    bestWave: 1,
    coins: 60,
    ammo: {
      neon: Infinity,
      triple: 4,
      heavy: 3,
      emp: 2,
    },
    unlockedSkins: ['matrix'],
    equippedSkin: 'matrix',
    aimStyle: 'direct',
    difficulty: 'medium',
  };
}

export function serializeSave(save: SaveData): string {
  return JSON.stringify({
    ...save,
    ammo: {
      triple: save.ammo.triple,
      heavy: save.ammo.heavy,
      emp: save.ammo.emp,
    },
  });
}

export function deserializeSave(raw: string | null): SaveData {
  const base = createDefaultSave();
  if (!raw) return base;
  try {
    const parsed = JSON.parse(raw) as Partial<SaveData>;
    return {
      bestScore: typeof parsed.bestScore === 'number' ? Math.max(0, parsed.bestScore) : base.bestScore,
      bestWave: typeof parsed.bestWave === 'number' ? Math.max(1, parsed.bestWave) : base.bestWave,
      coins: typeof parsed.coins === 'number' ? Math.max(0, parsed.coins) : base.coins,
      ammo: {
        neon: Infinity,
        triple: typeof parsed.ammo?.triple === 'number' ? Math.max(0, parsed.ammo.triple) : base.ammo.triple,
        heavy: typeof parsed.ammo?.heavy === 'number' ? Math.max(0, parsed.ammo.heavy) : base.ammo.heavy,
        emp: typeof parsed.ammo?.emp === 'number' ? Math.max(0, parsed.ammo.emp) : base.ammo.emp,
      },
      unlockedSkins:
        Array.isArray(parsed.unlockedSkins) && parsed.unlockedSkins.length > 0
          ? Array.from(new Set(['matrix', ...parsed.unlockedSkins]))
          : base.unlockedSkins,
      equippedSkin: typeof parsed.equippedSkin === 'string' ? parsed.equippedSkin : base.equippedSkin,
      aimStyle: parsed.aimStyle === 'slingshot' ? 'slingshot' : 'direct',
      difficulty:
        parsed.difficulty === 'easy' || parsed.difficulty === 'medium' || parsed.difficulty === 'hard'
          ? parsed.difficulty
          : base.difficulty,
    };
  } catch {
    return base;
  }
}
