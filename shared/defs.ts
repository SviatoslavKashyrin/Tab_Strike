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

export interface ProjDef {
  speed: number;
  grav: number;
  /** Blast radius, 0 = only direct hits hurt. */
  radius: number;
  /** Push per point of damage. */
  knock: number;
  /** Share of the blast damage the shooter takes. */
  self: number;
  look: 'rocket' | 'ball' | 'orb' | 'arrow' | 'snow' | 'plasma';
}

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
  /** Draws a lasting beam instead of a tracer. */
  beam?: boolean;
  proj?: ProjDef;
  /** Group used to build mode pools; weapons without one only appear where a mode names them. */
  cat?: 'pistol' | 'auto' | 'shotgun' | 'sniper' | 'proj';
  /** Weapon whose sound to reuse. */
  snd?: number;
}

export const WEAPONS: WeaponDef[] = [
  { id: 0, name: 'Обрез', cat: 'shotgun', info: 'Огромный урон вплотную', kind: 'hitscan', damage: 6, pellets: 10, spread: 0.0675, interval: 0.625, clip: 6, reserve: 32, reload: 0.5, reloadFirst: 0.7, single: true, ramp: [1.75, 0.5] },
  { id: 1, name: 'Пистолет', cat: 'pistol', info: 'Быстрый, годится добивать', kind: 'hitscan', damage: 15, pellets: 1, spread: 0.03, interval: 0.15, clip: 12, reserve: 36, reload: 1.2, ramp: [1.5, 0.5] },
  { id: 2, name: 'Бита', info: 'Лёгкие и частые удары', kind: 'melee', damage: 35, pellets: 1, spread: 0, interval: 0.5, clip: 0, reserve: 0, reload: 0, ramp: [1, 1] },
  { id: 3, name: 'Ракетница', cat: 'proj', info: 'Взрыв по площади и рокет-джамп', kind: 'rocket', damage: 90, pellets: 1, spread: 0, interval: 0.8, clip: 4, reserve: 20, reload: 0.8, reloadFirst: 0.92, single: true, ramp: [1.25, 0.53], proj: { speed: 1100, grav: 0, radius: 146, knock: 6, self: 1, look: 'rocket' } },
  { id: 4, name: 'Дробовик', cat: 'shotgun', info: 'Надёжен на средней дистанции', kind: 'hitscan', damage: 6, pellets: 10, spread: 0.0675, interval: 0.625, clip: 6, reserve: 32, reload: 0.5, reloadFirst: 0.9, single: true, ramp: [1.5, 0.5] },
  { id: 5, name: 'Лопата', info: 'Тяжёлый удар', kind: 'melee', damage: 65, pellets: 1, spread: 0, interval: 0.8, clip: 0, reserve: 0, reload: 0, ramp: [1, 1] },
  { id: 6, name: 'Миниган', cat: 'auto', info: 'Шквал пуль после раскрутки, замедляет', kind: 'hitscan', damage: 6, pellets: 4, spread: 0.08, interval: 0.105, clip: 0, reserve: 200, reload: 0, ramp: [1.2, 0.5], spinUp: 0.87 },
  { id: 7, name: 'Кулаки', info: 'Тяжёлый удар', kind: 'melee', damage: 65, pellets: 1, spread: 0, interval: 0.8, clip: 0, reserve: 0, reload: 0, ramp: [1, 1] },
  { id: 8, name: 'Винтовка', cat: 'sniper', info: 'Прицел, в голову тройной урон', kind: 'hitscan', damage: 50, pellets: 1, spread: 0, interval: 1.5, clip: 0, reserve: 25, reload: 0, ramp: [1, 1], scope: true },
  { id: 9, name: 'Автомат', cat: 'auto', info: 'Скорострельный, для любой дистанции', kind: 'hitscan', damage: 8, pellets: 1, spread: 0.025, interval: 0.105, clip: 25, reserve: 75, reload: 1.1, ramp: [1.5, 0.5] },
  { id: 10, name: 'Мачете', info: 'Тяжёлый удар', kind: 'melee', damage: 65, pellets: 1, spread: 0, interval: 0.8, clip: 0, reserve: 0, reload: 0, ramp: [1, 1] },
  { id: 11, name: 'Золотой пистолет', info: 'Убивает с одного попадания', kind: 'hitscan', damage: 500, pellets: 1, spread: 0, interval: 0.5, clip: 6, reserve: 36, reload: 1.2, ramp: [1, 1], snd: 1 },
  { id: 12, name: 'Золотой нож', info: 'Последний шаг к победе', kind: 'melee', damage: 500, pellets: 1, spread: 0, interval: 0.5, clip: 0, reserve: 0, reload: 0, ramp: [1, 1], snd: 2 },
  { id: 13, name: 'Револьвер', info: 'Мощный и точный', cat: 'pistol', kind: 'hitscan', damage: 48, pellets: 1, spread: 0.006, interval: 0.42, clip: 6, reserve: 36, reload: 1.4, ramp: [1.2, 0.7], snd: 8 },
  { id: 14, name: 'Два пистолета', info: 'Много пуль с обеих рук', cat: 'pistol', kind: 'hitscan', damage: 14, pellets: 1, spread: 0.035, interval: 0.1, clip: 24, reserve: 96, reload: 1.5, ramp: [1.2, 0.6], snd: 1 },
  { id: 15, name: 'Тяжёлый пистолет', info: 'Два-три попадания', cat: 'pistol', kind: 'hitscan', damage: 38, pellets: 1, spread: 0.014, interval: 0.27, clip: 7, reserve: 35, reload: 1.2, ramp: [1.2, 0.6], snd: 1 },
  { id: 16, name: 'Автопистолет', info: 'Опустошает магазин за секунду', cat: 'pistol', kind: 'hitscan', damage: 11, pellets: 1, spread: 0.045, interval: 0.06, clip: 20, reserve: 100, reload: 1.1, ramp: [1.2, 0.6], snd: 9 },
  { id: 17, name: 'Пистолет-пулемёт', info: 'Для ближнего боя на бегу', cat: 'auto', kind: 'hitscan', damage: 12, pellets: 1, spread: 0.03, interval: 0.075, clip: 30, reserve: 120, reload: 1.3, ramp: [1.2, 0.6], snd: 9 },
  { id: 18, name: 'Штурмовая винтовка', info: 'Хороша на любой дистанции', cat: 'auto', kind: 'hitscan', damage: 18, pellets: 1, spread: 0.014, interval: 0.1, clip: 30, reserve: 120, reload: 1.5, ramp: [1.1, 0.8], snd: 9 },
  { id: 19, name: 'Ручной пулемёт', info: 'Большая лента, долгая перезарядка', cat: 'auto', kind: 'hitscan', damage: 16, pellets: 1, spread: 0.028, interval: 0.09, clip: 80, reserve: 160, reload: 2.8, ramp: [1.2, 0.6], snd: 6 },
  { id: 20, name: 'Барабанный автомат', info: 'Диск на 50 патронов', cat: 'auto', kind: 'hitscan', damage: 14, pellets: 1, spread: 0.034, interval: 0.085, clip: 50, reserve: 150, reload: 1.9, ramp: [1.2, 0.6], snd: 9 },
  { id: 21, name: 'Карабин', info: 'Реже стреляет, но точнее', cat: 'auto', kind: 'hitscan', damage: 25, pellets: 1, spread: 0.008, interval: 0.16, clip: 20, reserve: 80, reload: 1.4, ramp: [1.1, 0.85], snd: 1 },
  { id: 22, name: 'Помповое ружьё', info: 'Плотный пучок дроби', cat: 'shotgun', kind: 'hitscan', damage: 9, pellets: 9, spread: 0.05, interval: 0.85, clip: 5, reserve: 30, reload: 0.45, ramp: [1.6, 0.4], single: true, reloadFirst: 0.6, snd: 4 },
  { id: 23, name: 'Автодробовик', info: 'Дробь очередями', cat: 'shotgun', kind: 'hitscan', damage: 5, pellets: 8, spread: 0.08, interval: 0.26, clip: 10, reserve: 50, reload: 1.8, ramp: [1.6, 0.4], snd: 4 },
  { id: 24, name: 'Мушкетон', info: 'Один выстрел, туча картечи', cat: 'shotgun', kind: 'hitscan', damage: 9, pellets: 16, spread: 0.11, interval: 0.6, clip: 1, reserve: 24, reload: 1.1, ramp: [1.6, 0.4], snd: 0 },
  { id: 25, name: 'Рельсотрон', info: 'Мгновенный луч через всю карту', cat: 'sniper', kind: 'hitscan', damage: 100, pellets: 1, spread: 0, interval: 1.25, clip: 0, reserve: 40, reload: 0, ramp: [1, 1], beam: true, snd: 8 },
  { id: 26, name: 'Самозарядная винтовка', info: 'Быстрые точные выстрелы', cat: 'sniper', kind: 'hitscan', damage: 40, pellets: 1, spread: 0.003, interval: 0.3, clip: 10, reserve: 50, reload: 1.6, ramp: [1, 1], snd: 8 },
  { id: 27, name: 'Мушкет', info: 'Почти всегда хватает одной пули', cat: 'sniper', kind: 'hitscan', damage: 95, pellets: 1, spread: 0.004, interval: 0.4, clip: 1, reserve: 24, reload: 1.5, ramp: [1, 1], snd: 0 },
  { id: 28, name: 'Гранатомёт', info: 'Гранаты летят по дуге', cat: 'proj', kind: 'rocket', damage: 90, pellets: 1, spread: 0, interval: 0.6, clip: 4, reserve: 24, reload: 0.6, ramp: [1, 1], single: true, reloadFirst: 0.8, snd: 3, proj: { speed: 1150, grav: 650, radius: 140, knock: 5, self: 0.6, look: 'ball' } },
  { id: 29, name: 'Контузионная винтовка', info: 'Отбрасывает всех, кто рядом', cat: 'proj', kind: 'rocket', damage: 52, pellets: 1, spread: 0, interval: 0.65, clip: 5, reserve: 40, reload: 1.5, ramp: [1, 1], snd: 3, proj: { speed: 1700, grav: 0, radius: 150, knock: 13, self: 0.25, look: 'orb' } },
  { id: 30, name: 'Арбалет', info: 'Тяжёлый болт, прямое попадание', cat: 'proj', kind: 'rocket', damage: 90, pellets: 1, spread: 0, interval: 0.4, clip: 1, reserve: 30, reload: 0.95, ramp: [1, 1], snd: 2, proj: { speed: 2800, grav: 180, radius: 0, knock: 3, self: 0, look: 'arrow' } },
  { id: 31, name: 'Автолук', info: 'Стрелы одна за другой', kind: 'rocket', damage: 55, pellets: 1, spread: 0, interval: 0.28, clip: 8, reserve: 48, reload: 1.4, ramp: [1, 1], snd: 2, proj: { speed: 2600, grav: 250, radius: 0, knock: 2, self: 0, look: 'arrow' } },
  { id: 32, name: 'Книга заклинаний', info: 'Огненные шары', cat: 'proj', kind: 'rocket', damage: 75, pellets: 1, spread: 0, interval: 0.55, clip: 0, reserve: 40, reload: 0, ramp: [1, 1], snd: 3, proj: { speed: 1250, grav: 0, radius: 110, knock: 5, self: 0.4, look: 'orb' } },
  { id: 33, name: 'Снежки', info: 'Бросайте с упреждением', cat: 'proj', kind: 'rocket', damage: 50, pellets: 1, spread: 0, interval: 0.4, clip: 0, reserve: 90, reload: 0, ramp: [1, 1], snd: 2, proj: { speed: 1900, grav: 600, radius: 0, knock: 3, self: 0, look: 'snow' } },
  { id: 34, name: 'Плазмомёт', info: 'Поток плазмы', cat: 'proj', kind: 'rocket', damage: 20, pellets: 1, spread: 0, interval: 0.11, clip: 40, reserve: 120, reload: 1.6, ramp: [1, 1], snd: 9, proj: { speed: 2100, grav: 0, radius: 0, knock: 1, self: 0, look: 'plasma' } },
  { id: 35, name: 'Фейерверк', info: 'Большой разноцветный взрыв', cat: 'proj', kind: 'rocket', damage: 75, pellets: 1, spread: 0, interval: 0.7, clip: 3, reserve: 24, reload: 1.7, ramp: [1, 1], snd: 3, proj: { speed: 1500, grav: 0, radius: 175, knock: 6, self: 0.5, look: 'rocket' } },
  { id: 36, name: 'Клоунский молот', info: 'Пищит и убивает', kind: 'melee', damage: 110, pellets: 1, spread: 0, interval: 0.6, clip: 0, reserve: 0, reload: 0, ramp: [1, 1], snd: 2 },
  { id: 37, name: 'Лук', info: 'Стрела по дуге', cat: 'proj', kind: 'rocket', damage: 80, pellets: 1, spread: 0, interval: 0.8, clip: 0, reserve: 40, reload: 0, ramp: [1, 1], snd: 2, proj: { speed: 2300, grav: 350, radius: 0, knock: 2, self: 0, look: 'arrow' } },
  { id: 38, name: 'Крупнокалиберная винтовка', info: 'Прицел и огромный урон', cat: 'sniper', kind: 'hitscan', damage: 90, pellets: 1, spread: 0, interval: 1.9, clip: 0, reserve: 25, reload: 0, ramp: [1, 1], scope: true, snd: 8 },
  { id: 39, name: 'Мини-ПП', info: 'Самый быстрый и самый слабый', cat: 'auto', kind: 'hitscan', damage: 9, pellets: 1, spread: 0.05, interval: 0.052, clip: 32, reserve: 128, reload: 1.2, ramp: [1.2, 0.6], snd: 9 },
];

/**
 * Weapons currently in the game: those with a model from the kit. The rest stay defined but switched off.
 * To bring one back add its id here; modes that need it return by themselves (see modes.ts).
 */
const ACTIVE = new Set([0, 1, 3, 4, 5, 8, 9, 10, 11, 12, 13, 14, 15, 18, 28, 38]);
export const isActive = (id: number): boolean => ACTIVE.has(id);

/** What King of the Hill players choose from: the original set. */
export const LOADOUT_WEAPONS = WEAPONS.slice(0, 11).filter(w => isActive(w.id));

/** Everyone plays the same character; only the weapons differ. */
export const HERO = { speed: 300, eye: 68 } as const;

/** Weapon ids for keys 1, 2 and 3. No duplicates; slots 1 and 2 take guns, slot 3 takes melee weapons. */
export type Loadout = [number, number, number];
export const DEFAULT_LOADOUT: Loadout = [3, 0, 5];

export const MELEE_SLOT = 2;
export const fitsSlot = (id: number, slot: number): boolean => (WEAPONS[id].kind === 'melee') === (slot === MELEE_SLOT);

/** Accepts untrusted input (network, localStorage). */
export function cleanLoadout(x: unknown): Loadout {
  const ok = Array.isArray(x) && x.length === 3 && new Set(x).size === 3 && x.every(i => Number.isInteger(i) && i >= 0 && i < 11);
  if (!ok) return [...DEFAULT_LOADOUT];
  // Weapons that are switched off may still sit in old saved sets. Keep what fits its slot and fill the rest with the first free suitable weapon.
  const out: Loadout = [x[0], x[1], x[2]];
  for (let i = 0; i < 3; i++) if (!isActive(out[i]) || !fitsSlot(out[i], i)) out[i] = LOADOUT_WEAPONS.find(w => fitsSlot(w.id, i) && !out.includes(w.id))!.id;
  return out;
}

/** Characters to choose from. Only the look differs: the hitboxes are the same. */
export const SKIN_NAMES = ['Солдат', 'Штурмовик', 'Химзащита'] as const;
/** Accepts untrusted input. */
export const cleanSkin = (x: unknown): number => (Number.isInteger(x) && (x as number) >= 0 && (x as number) < SKIN_NAMES.length ? (x as number) : 0);

export const TEAM_NAMES = ['КРАСНЫЕ', 'СИНИЕ'] as const;

export const CAP_TIME = 9;
export const KOTH_TIME = 150;
export const UNLOCK_TIME = 12;
export const RESPAWN = 5; // King of the Hill
export const FAST_RESPAWN = 2.5; // everything else
export const INTERMISSION = 15; // also how long the vote stays open
