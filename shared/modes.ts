import { type Loadout, WEAPONS } from './defs.ts';
import { sub, v3, type Vec3, yawTo } from './math.ts';

/** Weapon ids the rules refer to by name. */
export const GUN = { MINIGUN: 6, GOLD_GUN: 11, GOLD_KNIFE: 12, RAILGUN: 25, CONCUSSION: 29, AUTOBOW: 31, SNOWBALL: 33, HAMMER: 36 } as const;

/**
 * ladder: every kill moves the player to the next weapon; first to finish wins.
 * timed: most kills when the clock runs out. jugg and infect are timed with a special team 0.
 */
export type ModeKind = 'ladder' | 'timed' | 'jugg' | 'infect' | 'koth';
export interface ModeDef {
  id: string;
  name: string;
  info: string;
  kind: ModeKind;
  ffa?: boolean;
  /** Kills needed, ladder only. */
  goal: number;
  /** Seconds, 0 = no clock. */
  time: number;
  pool: number[];
  /** Weapons of the last levels. The very last one must score the winning kill itself. */
  finals: number[];
  fixedOrder?: boolean;
  /** Everyone's weapon changes together every this many seconds. */
  rotate?: number;
  headOnly?: boolean;
}

const cat = (...c: string[]) => WEAPONS.filter(w => w.cat && c.includes(w.cat)).map(w => w.id);
const ALL = cat('pistol', 'auto', 'shotgun', 'sniper', 'proj');
const { GOLD_GUN: GG, GOLD_KNIFE: GK } = GUN;
const ladder = (id: string, name: string, info: string, goal: number, pool: number[], finals: number[], more: Partial<ModeDef> = {}): ModeDef =>
  ({ id, name, info, kind: 'ladder', goal, time: 0, pool, finals, ...more });
const timed = (id: string, name: string, info: string, time: number, pool: number[], more: Partial<ModeDef> = {}): ModeDef =>
  ({ id, name, info, kind: 'timed', goal: 0, time, pool, finals: [], ...more });

export const MODES: ModeDef[] = [
  ladder('standard', 'Стандарт', 'Новое оружие за каждое убийство. 32-е — золотым ножом', 32, ALL, [GG, GK]),
  ladder('ffa', 'Каждый за себя', 'Как «Стандарт», но без команд', 32, ALL, [GG, GK], { ffa: true }),
  ladder('comp', 'Соревновательный', 'Без взрывчатки. 31-е убийство — золотым пистолетом', 31, cat('pistol', 'auto', 'shotgun', 'sniper'), [GG]),
  ladder('rotation', 'Ротация', 'У всех одно оружие, меняется каждые 20 секунд', 32, ALL, [GG, GK], { rotate: 20 }),
  timed('random', 'Рандомайзер', 'Случайное оружие в каждой жизни, 4 минуты', 240, [...ALL, GG], { ffa: true }),
  ladder('auto', 'Автоматика', 'Только автоматическое оружие', 32, cat('auto'), [GG]),
  ladder('pistols', 'Пистолеты', 'Только пистолеты, 16 убийств', 16, cat('pistol'), [GG]),
  ladder('shotguns', 'Дробовики', 'Только дробовики', 31, cat('shotgun'), [GG]),
  ladder('snipers', 'Снайперы', 'Только дальнобойное, финал — автолук', 31, cat('sniper'), [GUN.AUTOBOW]),
  ladder('rail', 'Рельсотрон', 'Один рельсотрон, 15 убийств', 15, [GUN.RAILGUN], [], { ffa: true }),
  ladder('concussion', 'Контузия', 'Контузионная винтовка раскидывает всех, 16 убийств', 16, [GUN.CONCUSSION], [], { ffa: true }),
  ladder('proj', 'Снаряды', 'Ракеты, гранаты, стрелы и магия', 16, cat('proj'), [GK]),
  ladder('heads', 'Только в голову', 'Попадания в тело не считаются', 31, cat('pistol', 'auto', 'sniper'), [GG], { headOnly: true }),
  ladder('classic', 'Классика', 'Все проходят оружие в одном известном порядке', 32,
    [1, 15, 13, 14, 16, 39, 17, 9, 20, 18, 21, 19, 6, 34, 0, 4, 22, 23, 24, 26, 27, 8, 38, 25, 37, 30, 32, 35, 28, 3], [GG, GK], { fixedOrder: true }),
  ladder('west', 'Дикий Запад', 'Револьверы, мушкеты и обрезы', 16, [13, 0, 27, 24, 37, 4], [GK]),
  ladder('knives', 'Битва на ножах', 'Только ближний бой', 16, [2, 5, 7, 10], [GK], { ffa: true }),
  timed('snow', 'Снежки', 'Команда на команду, 2 минуты', 120, [GUN.SNOWBALL]),
  timed('jugg', 'Джаггернаут', 'Один против всех, 500 здоровья. Убей его и займи место', 180, ALL, { kind: 'jugg' }),
  timed('infect', 'Нашествие клоунов', 'Убитый сам становится клоуном. Продержитесь 2 минуты', 120, ALL, { kind: 'infect' }),
  { id: 'koth', name: 'Царь горы', info: 'Свой набор оружия и точка в центре', kind: 'koth', goal: 0, time: 0, pool: [], finals: [] },
];
export const modeIndex = (id: unknown): number => MODES.findIndex(m => m.id === id);

/** Modes where team 0 or 1 is a side the player keeps for the whole match. */
export const hasSides = (m: ModeDef): boolean => !m.ffa && m.kind !== 'jugg' && m.kind !== 'infect';
export const maxHealth = (m: ModeDef, team: number): number =>
  m.kind === 'koth' ? 175 : m.kind === 'jugg' && team === 0 ? 500 : m.kind === 'infect' && team === 0 ? 150 : 100;

/** One gun plus a melee weapon. The gun fills both gun slots, so slot 2 simply does nothing. */
export const kit = (gun: number, melee: number): Loadout => (WEAPONS[gun].kind === 'melee' ? [gun, gun, gun] : [gun, gun, melee]);

export function buildLadder(m: ModeDef, random: () => number = Math.random): number[] {
  const out: number[] = [];
  while (out.length < m.goal - m.finals.length) {
    const p = [...m.pool];
    if (!m.fixedOrder) for (let i = p.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; }
    out.push(...p);
  }
  return [...out.slice(0, m.goal - m.finals.length), ...m.finals];
}

/** New lives start facing the middle of the map; the client and server must agree. */
export const spawnYaw = (p: Vec3): number => yawTo(sub(v3(), p));
