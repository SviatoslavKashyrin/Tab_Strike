/** Units are Source hammer units (~1.9 cm); numbers follow the feel of Source multiplayer movement. */
export const TICK = 0.015; // 66.67 Hz
export const SNAP_EVERY = 2; // snapshots at 33 Hz
export const INTERP = 0.075;
export const MAX_PLAYERS = 16;
export const BOT_FILL = 10;

export const HULL_W = 24;
export const HULL_H = 82;
export const DUCK_H = 62;
export const DUCK_EYE = 45;

export const BTN = {
  FWD: 1, BACK: 2, LEFT: 4, RIGHT: 8, JUMP: 16, DUCK: 32, FIRE: 64, ALT: 128,
} as const;

export interface WeaponDef {
  id: number;
  name: string;
  info: string;
  kind: 'hitscan' | 'rocket' | 'melee';
  damage: number;
  pellets: number;
  spread: number;
  interval: number;
  clip: number; // 0 = fires straight from reserve
  reserve: number;
  reload: number; // per shell when single, otherwise whole clip
  reloadFirst?: number;
  single?: boolean;
  /** Damage multiplier at point blank and at long range. */
  ramp: [number, number];
  spinUp?: number;
  scope?: boolean;
}

export const WEAPONS: WeaponDef[] = [
  { id: 0, name: 'Обрез', info: 'Огромный урон вплотную', kind: 'hitscan', damage: 6, pellets: 10, spread: 0.0675, interval: 0.625, clip: 6, reserve: 32, reload: 0.5, reloadFirst: 0.7, single: true, ramp: [1.75, 0.5] },
  { id: 1, name: 'Пистолет', info: 'Быстрый, годится добивать', kind: 'hitscan', damage: 15, pellets: 1, spread: 0.03, interval: 0.15, clip: 12, reserve: 36, reload: 1.2, ramp: [1.5, 0.5] },
  { id: 2, name: 'Бита', info: 'Лёгкие и частые удары', kind: 'melee', damage: 35, pellets: 1, spread: 0, interval: 0.5, clip: 0, reserve: 0, reload: 0, ramp: [1, 1] },
  { id: 3, name: 'Ракетница', info: 'Взрыв по площади и рокет-джамп', kind: 'rocket', damage: 90, pellets: 1, spread: 0, interval: 0.8, clip: 4, reserve: 20, reload: 0.8, reloadFirst: 0.92, single: true, ramp: [1.25, 0.53] },
  { id: 4, name: 'Дробовик', info: 'Надёжен на средней дистанции', kind: 'hitscan', damage: 6, pellets: 10, spread: 0.0675, interval: 0.625, clip: 6, reserve: 32, reload: 0.5, reloadFirst: 0.9, single: true, ramp: [1.5, 0.5] },
  { id: 5, name: 'Лопата', info: 'Тяжёлый удар', kind: 'melee', damage: 65, pellets: 1, spread: 0, interval: 0.8, clip: 0, reserve: 0, reload: 0, ramp: [1, 1] },
  { id: 6, name: 'Миниган', info: 'Шквал пуль после раскрутки, замедляет', kind: 'hitscan', damage: 6, pellets: 4, spread: 0.08, interval: 0.105, clip: 0, reserve: 200, reload: 0, ramp: [1.2, 0.5], spinUp: 0.87 },
  { id: 7, name: 'Кулаки', info: 'Тяжёлый удар', kind: 'melee', damage: 65, pellets: 1, spread: 0, interval: 0.8, clip: 0, reserve: 0, reload: 0, ramp: [1, 1] },
  { id: 8, name: 'Винтовка', info: 'Прицел, в голову тройной урон', kind: 'hitscan', damage: 50, pellets: 1, spread: 0, interval: 1.5, clip: 0, reserve: 25, reload: 0, ramp: [1, 1], scope: true },
  { id: 9, name: 'Автомат', info: 'Скорострельный, для любой дистанции', kind: 'hitscan', damage: 8, pellets: 1, spread: 0.025, interval: 0.105, clip: 25, reserve: 75, reload: 1.1, ramp: [1.5, 0.5] },
  { id: 10, name: 'Мачете', info: 'Тяжёлый удар', kind: 'melee', damage: 65, pellets: 1, spread: 0, interval: 0.8, clip: 0, reserve: 0, reload: 0, ramp: [1, 1] },
];

/** Everyone plays the same character; only the weapons differ. */
export const HERO = { health: 175, speed: 300, eye: 68, airJumps: 1 } as const;

/** Weapon ids for keys 1, 2 and 3. No duplicates; slots 1 and 2 take guns, slot 3 takes melee weapons. */
export type Loadout = [number, number, number];
export const DEFAULT_LOADOUT: Loadout = [3, 0, 2];

export const MELEE_SLOT = 2;
export const fitsSlot = (id: number, slot: number): boolean => (WEAPONS[id].kind === 'melee') === (slot === MELEE_SLOT);

/** Accepts untrusted input (network, localStorage). */
export function cleanLoadout(x: unknown): Loadout {
  const ok = Array.isArray(x) && x.length === 3 && new Set(x).size === 3 && x.every(i => Number.isInteger(i) && i >= 0 && i < WEAPONS.length);
  if (!ok) return [...DEFAULT_LOADOUT];
  // Keep what fits its slot and fill the rest with the first free suitable weapon.
  const out: Loadout = [x[0], x[1], x[2]];
  for (let i = 0; i < 3; i++) if (!fitsSlot(out[i], i)) out[i] = WEAPONS.find(w => fitsSlot(w.id, i) && !out.includes(w.id))!.id;
  return out;
}

export const TEAM_NAMES = ['КРАСНЫЕ', 'СИНИЕ'] as const;

export const ROCKET_SPEED = 1100;
export const ROCKET_RADIUS = 146;

export const CAP_TIME = 9;
export const KOTH_TIME = 150;
export const UNLOCK_TIME = 12;
export const RESPAWN = 5;
