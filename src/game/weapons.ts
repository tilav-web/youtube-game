import type { SaveData, SkinConfig, WeaponConfig, WeaponType } from './types';

export const WEAPONS: Record<WeaponType, WeaponConfig> = {
  rifle: {
    id: 'rifle',
    name: 'AK-47 Cyber',
    shortName: 'AK-47',
    description: 'Full-auto CS2 assault rifle. Starts empty — shoot Supply Drops for +30 rounds!',
    damage: 28,
    speedMult: 1.08,
    gravityScale: 0,
    clashPower: 2,
    length: 1.25,
    color: '#ff9f1c',
    cost: 0,
    packAmount: 30,
  },
  neon: {
    id: 'neon',
    name: 'Pulse Pistol',
    shortName: 'PISTOL',
    description: 'Default sidearm (12/∞). Infinite reserve with crisp reload.',
    damage: 22,
    speedMult: 1.0,
    gravityScale: 0,
    clashPower: 1,
    length: 1.15,
    color: '#00ff9c',
    cost: 0,
    packAmount: 0,
  },
  knife: {
    id: 'knife',
    name: 'Cyber Blade',
    shortName: 'KNIFE',
    description: 'Fast CS2 melee blade. +22% run speed & lethal 1-hit Backstab!',
    damage: 85,
    speedMult: 1.0,
    gravityScale: 0,
    clashPower: 0,
    length: 0.6,
    color: '#00e5ff',
    cost: 0,
    packAmount: 0,
  },
  grenade: {
    id: 'grenade',
    name: 'HE Grenade',
    shortName: 'HE FRAG',
    description: 'Bouncing CS2 frag grenade. Shoot HE Drops to collect, [4] + LMB long / RMB short!',
    damage: 145,
    speedMult: 1.0,
    gravityScale: 1.0,
    clashPower: 0,
    length: 0.3,
    color: '#ff595e',
    cost: 0,
    packAmount: 2,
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
    description: 'High-caliber golden round. Shatters shields & pierces thick walls!',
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

// Classic CS2 1-2-3-4 Player Loadout: [1] AK-47, [2] Pistol (12/∞), [3] Knife, [4] HE Grenade!
export const WEAPON_ORDER: WeaponType[] = ['rifle', 'neon', 'knife', 'grenade'];

export const SKINS: SkinConfig[] = [
  { id: 'matrix', name: 'MATRIX', color: '#00ff9c', glow: 'rgba(0, 255, 156, 0.55)', cost: 0 },
  { id: 'cyber', name: 'CYBER', color: '#00e5ff', glow: 'rgba(0, 229, 255, 0.55)', cost: 120 },
  { id: 'solar', name: 'SOLAR', color: '#ffd166', glow: 'rgba(255, 209, 102, 0.55)', cost: 200 },
  { id: 'phantom', name: 'PHANTOM', color: '#c77dff', glow: 'rgba(199, 125, 255, 0.55)', cost: 300 },
];

const VALID_SKIN_IDS = new Set(SKINS.map((s) => s.id));

export const MIN_MOUSE_SENSITIVITY = 0.1;
export const MAX_MOUSE_SENSITIVITY = 8.0;

function safeInt(v: unknown, fallback: number, min: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.floor(v)) : fallback;
}

function safeFloat(v: unknown, fallback: number, min: number, max: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;
}

export function createDefaultSave(): SaveData {
  return {
    bestScore: 0,
    bestWave: 1,
    coins: 60,
    ammo: {
      rifle: 0,
      neon: Infinity,
      knife: Infinity,
      grenade: 0,
      triple: 4,
      heavy: 3,
      emp: 2,
    },
    unlockedSkins: ['matrix'],
    equippedSkin: 'matrix',
    difficulty: 'medium',
    mouseSensitivity: 1.0,
    masterVolume: 0.85,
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
    const rawUnlocked = Array.isArray(parsed.unlockedSkins)
      ? parsed.unlockedSkins.filter((id): id is string => typeof id === 'string' && VALID_SKIN_IDS.has(id))
      : [];
    const unlockedSkins = Array.from(new Set(['matrix', ...rawUnlocked]));
    const equippedSkin =
      typeof parsed.equippedSkin === 'string' && unlockedSkins.includes(parsed.equippedSkin)
        ? parsed.equippedSkin
        : base.equippedSkin;

    return {
      bestScore: safeInt(parsed.bestScore, base.bestScore, 0),
      bestWave: safeInt(parsed.bestWave, base.bestWave, 1),
      coins: safeInt(parsed.coins, base.coins, 0),
      ammo: {
        rifle: 0,
        neon: Infinity,
        knife: Infinity,
        grenade: 0,
        triple: safeInt(parsed.ammo?.triple, base.ammo.triple, 0),
        heavy: safeInt(parsed.ammo?.heavy, base.ammo.heavy, 0),
        emp: safeInt(parsed.ammo?.emp, base.ammo.emp, 0),
      },
      unlockedSkins,
      equippedSkin,
      difficulty:
        parsed.difficulty === 'easy' || parsed.difficulty === 'medium' || parsed.difficulty === 'hard'
          ? parsed.difficulty
          : base.difficulty,
      mouseSensitivity: safeFloat(
        parsed.mouseSensitivity,
        base.mouseSensitivity,
        MIN_MOUSE_SENSITIVITY,
        MAX_MOUSE_SENSITIVITY
      ),
      masterVolume: safeFloat(parsed.masterVolume, base.masterVolume, 0, 1),
    };
  } catch {
    return base;
  }
}
