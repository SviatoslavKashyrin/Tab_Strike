import { Crosshair } from './crosshair.ts';
import { TEAM_NAMES, WEAPONS } from '../../shared/defs.ts';
import { MAPS } from '../../shared/map.ts';
import { hasSides, type ModeDef, MODES } from '../../shared/modes.ts';
import type { Vec3 } from '../../shared/math.ts';
import { type PlayerState, weaponOf } from '../../shared/movement.ts';
import type { KothState, MatchState, RosterEntry } from '../../shared/protocol.ts';

/** Small DOM builder; text always goes through textContent, so names and chat cannot inject markup. */
export function el(tag: string, cls = '', ...kids: (Node | string)[]): HTMLElement {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  e.append(...kids);
  return e;
}
const set = (e: HTMLElement, s: string) => { if (e.textContent !== s) e.textContent = s; };
const clock = (s: number) => `${Math.floor(Math.ceil(s) / 60)}:${String(Math.ceil(s) % 60).padStart(2, '0')}`;

export class Hud {
  root = document.getElementById('hud')!;
  private hp = el('div', 'num');
  private hpFill = el('i');
  private cross = el('div', 'cross', this.hpFill);
  private health = el('div', 'health', this.cross, this.hp);
  private clip = el('span', 'clip');
  private reserve = el('span', 'reserve');
  private weapon = el('div', 'wname');
  private slots = el('div', 'slots');
  private ammo = el('div', 'ammo', el('div', '', this.clip, this.reserve), this.weapon, this.slots);
  private times = [el('div', 'time t0'), el('div', 'time t1')];
  private capFill = el('i');
  private capText = el('span');
  private point = el('div', 'point', this.capFill, this.capText);
  private wins = el('div', 'wins');
  private kothBar = el('div', 'koth', this.times[0], this.point, this.times[1], this.wins);
  private modeName = el('b');
  private goal = el('div', 'goal');
  private clock = el('div', 'clock');
  private lead = el('div', 'lead');
  private barFill = el('i');
  private matchBar = el('div', 'match', el('div', 'top', this.modeName, this.clock), this.goal, el('div', 'bar', this.barFill), this.lead);
  private ballot = el('div', 'ballot');
  private feed = el('div', 'feed');
  private banner = el('div', 'banner');
  private hitmark = el('div', 'hitmark');
  crosshair = new Crosshair();
  private xhair = this.crosshair.root;
  private gap = 0;
  private scope = el('div', 'scope', el('i', 'h'), el('i', 'v'), el('div', 'charge', el('i')));
  private hurt = el('div', 'hurt', ...Array.from({ length: 5 }, () => el('i')));
  private hurtNext = 0;
  private target = el('div', 'target');
  private dead = el('div', 'dead');
  private numbers = el('div', 'numbers');
  private board = el('div', 'board');
  private log = el('div', 'log');
  private net = el('div', 'net');
  chat = el('input', 'chat') as HTMLInputElement;
  private pops: { e: HTMLElement; p: Vec3; born: number }[] = [];
  private bannerTimer = 0;

  constructor() {
    this.chat.maxLength = 120;
    this.chat.placeholder = 'Сообщение всем';
    this.root.append(this.scope, this.hurt, this.xhair, this.hitmark, this.numbers, this.target, this.health, this.ammo,
      this.kothBar, this.matchBar, this.ballot, this.feed, this.banner, this.dead, this.log, this.chat, this.net, this.board);
  }

  self(health: number, max: number, s: PlayerState | null): void {
    this.root.classList.toggle('alive', !!s);
    if (!s) { this.scope.classList.remove('on'); return; }
    const w = weaponOf(s);
    set(this.hp, String(health));
    this.hpFill.style.height = `${Math.min(100, (health / max) * 100)}%`;
    this.health.classList.toggle('low', health < max * 0.4);
    set(this.clip, w.kind === 'melee' ? '' : String(w.clip ? s.clip[s.slot] : s.ammo[s.slot]));
    set(this.reserve, w.clip ? String(s.ammo[s.slot]) : '');
    set(this.weapon, w.name);
    this.ammo.classList.toggle('low', w.kind !== 'melee' && !(w.clip ? s.clip[s.slot] : s.ammo[s.slot]));
    const key = `${s.loadout}.${s.slot}`;
    if (this.slots.dataset.k !== key) {
      this.slots.dataset.k = key;
      this.slots.replaceChildren(...s.loadout.map((id, i) => (s.loadout.indexOf(id) === i ? el('span', i === s.slot ? 'on' : '', `${i + 1} ${WEAPONS[id].name}`) : '')));
    }
    this.scope.classList.toggle('on', s.zoom);
    this.xhair.classList.toggle('off', s.zoom);
    (this.scope.querySelector('.charge i') as HTMLElement).style.height = `${s.charge * 100}%`;
  }

  /** Paint one of everything, nearly invisible, so fonts, shadows and gradients are cached before the match. */
  rehearse(on: boolean): void {
    this.root.style.opacity = on ? '0.01' : '';
    for (const c of ['play', 'alive']) this.root.classList.toggle(c, on);
    for (const e of [this.health, this.ammo]) e.classList.toggle('low', on);
    this.hpFill.style.height = on ? '20%' : '100%';
    for (const e of [this.hp, this.clip, this.reserve]) e.textContent = on ? '0123456789' : '';
    this.scope.classList.toggle('on', on);
    if (!on) {
      for (const e of [this.feed, this.numbers, this.log, this.dead, this.target, this.banner, this.board]) e.replaceChildren();
      this.pops = [];
      this.banner.className = 'banner';
      this.board.classList.remove('on');
      return;
    }
    const demo = [0, 1].map(team => ({ id: team, name: 'АБВГДЕЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ', team, loadout: [0, 1, 2] as [number, number, number], bot: true, k: 0, d: 0, caps: 0, lvl: 0, alive: true, ping: 0, skin: 0 }));
    for (const crit of [false, true]) {
      this.kill(demo[0], demo[1], 8, crit, crit);
      this.hit(1234567890, crit, crit, { x: 0, y: 120, z: 0 });
    }
    this.hurtFrom(0, 50);
    this.say('Победа! Поражение Точка открыта захватили точку', 'good');
    this.respawn(1);
    this.aim(demo[0], 100);
    this.message('Игрок', 0, 'привет');
    this.scoreboard(true, demo, 0);
  }

  team(t: number): void { this.root.dataset.team = String(t); }

  match(s: MatchState, roster: RosterEntry[], me: number): void {
    const m = MODES[s.mode], mine = roster.find(r => r.id === me), best = [...roster].sort((a, b) => b.lvl - a.lvl)[0], lvl = mine?.lvl ?? 0;
    this.kothBar.hidden = m.kind !== 'koth';
    this.matchBar.hidden = m.kind === 'koth';
    set(this.modeName, s.lobby ? 'Разминка' : `${m.name}, ${MAPS[s.map].name}`);
    set(this.clock, s.over ? '' : m.rotate ? `смена ${Math.ceil(s.spin)}` : m.time ? clock(s.left) : '');
    const alive = roster.filter(r => r.team === 1).length;
    set(this.goal, s.lobby ? 'Голосование' : m.kind === 'ladder' ? `Уровень ${Math.min(lvl + 1, m.goal)} из ${m.goal}`
      : m.kind === 'infect' ? (mine?.team === 0 ? `Вы клоун. Осталось людей: ${alive}` : `Продержитесь. Осталось людей: ${alive}`)
      : m.kind === 'jugg' ? (mine?.team === 0 ? `Вы Джаггернаут. Очки: ${lvl}` : `Убейте Джаггернаута. Очки: ${lvl}`)
      : hasSides(m) ? `Красные ${s.teams[0]} : ${s.teams[1]} Синие` : `Убийств: ${lvl}`);
    this.barFill.style.width = `${s.lobby ? 0 : m.kind === 'ladder' ? (lvl / m.goal) * 100 : m.time ? (s.left / m.time) * 100 : 0}%`;
    set(this.lead, best?.lvl && m.kind !== 'infect' ? `Лидер: ${best.id === me ? 'вы' : best.name}, ${m.kind === 'ladder' ? `уровень ${Math.min(best.lvl + 1, m.goal)}` : best.lvl}` : '');
    this.ballot.classList.toggle('on', s.over);
    if (!s.over) return;
    const row = (title: string, first: number, list: { name: string; info: string }[], votes: number[], mine: number) => [el('p', '', title), ...list.map((x, i) =>
      el('div', i === mine ? 'on' : '', el('b', '', el('i', '', String(first + i)), x.name), el('span', '', x.info), el('em', '', `Голосов: ${votes[i]}`)))];
    this.ballot.replaceChildren(el('p', 'left', `${s.vote.length ? 'Голосование: осталось' : 'Новый матч через'} ${Math.ceil(s.left)} с`),
      ...(s.vote.length ? [...row('Режим', 1, s.vote.map(v => MODES[v]), s.votes, this.voted), ...row('Карта («Царь горы» всегда на «Каньоне»)', 4, s.maps.map(v => MAPS[v]), s.mapVotes, this.votedMap)] : []));
  }
  voted = -1;
  votedMap = -1;
  /** The scoreboard needs to know what the numbers mean. */
  private rules: ModeDef = MODES[0];
  mode(m: ModeDef): void { this.rules = m; this.root.dataset.mode = m.kind; }

  koth(k: KothState): void {
    for (const t of [0, 1] as const) {
      set(this.times[t], clock(k.clocks[t]));
      this.times[t].classList.toggle('run', k.owner === t && k.winner < 0);
    }
    this.point.dataset.owner = String(k.owner);
    this.capFill.dataset.team = String(k.capTeam);
    this.capFill.style.width = `${k.prog * 100}%`;
    const both = k.on[0] > 0 && k.on[1] > 0;
    set(this.capText, k.winner >= 0 ? 'Конец раунда' : k.unlock > 0 ? `Точка откроется: ${Math.ceil(k.unlock)}` : both ? 'Точка оспаривается'
      : k.owner >= 0 && k.clocks[k.owner as 0 | 1] <= 0 ? 'Овертайм' : k.prog > 0 ? 'Идёт захват' : k.owner < 0 ? 'Точка ничья' : `Держат ${TEAM_NAMES[k.owner].toLowerCase()}`);
    set(this.wins, `Раунды ${k.score[0]} : ${k.score[1]}`);
  }

  say(text: string, tone = '', ms = 3500): void {
    set(this.banner, text);
    this.banner.className = `banner on ${tone}`;
    clearTimeout(this.bannerTimer);
    this.bannerTimer = window.setTimeout(() => this.banner.classList.remove('on'), ms);
  }

  kill(by: RosterEntry | undefined, who: RosterEntry | undefined, w: number, crit: boolean, mine: boolean): void {
    const name = (r?: RosterEntry) => el('b', `t${r?.team ?? 0}`, r?.name ?? '?');
    const row = el('div', mine ? 'mine' : '');
    if (by && by !== who) row.append(name(by));
    row.append(el('em', crit ? 'crit' : '', by && by !== who ? (crit ? `${WEAPONS[w].name}, ${WEAPONS[w].kind === 'melee' ? 'в спину' : 'в голову'}` : WEAPONS[w].name) : 'Сам себя'), name(who));
    this.feed.append(row);
    while (this.feed.children.length > 6) this.feed.firstChild!.remove();
    setTimeout(() => row.remove(), 6000);
  }

  hit(dmg: number, crit: boolean, kill: boolean, p: Vec3): void {
    this.hitmark.classList.toggle('kill', kill);
    this.hitmark.getAnimations().forEach(x => x.cancel());
    this.hitmark.animate([{ opacity: 1, transform: 'scale(1.3)' }, { opacity: 0, transform: 'scale(.9)' }], { duration: 280, easing: 'ease-out' });
    const e = el('span', crit ? 'crit' : '', crit ? `−${dmg}!` : `−${dmg}`);
    this.numbers.append(e);
    this.pops.push({ e, p: { ...p, y: p.y + 14 }, born: performance.now() });
  }

  /** Reuses pre-rendered arcs: creating masked elements mid-fight stalls the browser's compositor. */
  hurtFrom(angle: number, dmg: number): void {
    const i = this.hurt.children[this.hurtNext = (this.hurtNext + 1) % this.hurt.children.length] as HTMLElement;
    i.style.transform = `rotate(${-angle}rad)`;
    i.getAnimations().forEach(x => x.cancel());
    i.animate([{ opacity: Math.min(1, 0.5 + dmg / 80) }, { opacity: 0 }], { duration: 900, easing: 'ease-in' });
  }

  update(project: (p: Vec3) => { x: number; y: number } | null): void {
    const now = performance.now();
    this.pops = this.pops.filter(n => {
      const t = (now - n.born) / 1100, q = t < 1 ? project({ x: n.p.x, y: n.p.y + t * 26, z: n.p.z }) : null;
      if (t >= 1) { n.e.remove(); return false; }
      n.e.style.display = q ? '' : 'none';
      if (q) { n.e.style.transform = `translate(${q.x}px, ${q.y}px) translate(-50%, -100%)`; n.e.style.opacity = String(Math.min(1, (1 - t) * 2.5)); }
      return true;
    });
  }

  /** Open the crosshair to the cone the next shot falls into. */
  spread(angle: number, fov: number): void {
    const want = Math.min(90, (Math.tan(angle) / Math.tan((fov * Math.PI) / 360)) * innerHeight * 0.5);
    this.gap += (want - this.gap) * 0.35;
    this.crosshair.spread(this.gap);
  }
  aim(who: RosterEntry | null, hp = 0): void { set(this.target, who ? `${who.name}  ${hp}` : ''); }
  respawn(sec: number | null): void { set(this.dead, sec === null ? '' : sec > 0 ? `Возрождение через ${Math.ceil(sec)}` : 'Возрождение'); }
  stats(s: string): void { set(this.net, s); }

  message(name: string, team: number, msg: string): void {
    const row = el('div', '', el('b', `t${team}`, name), `  ${msg}`);
    this.log.append(row);
    while (this.log.children.length > 7) this.log.firstChild!.remove();
    setTimeout(() => row.remove(), 12000);
  }

  scoreboard(show: boolean, roster: RosterEntry[], me: number): void {
    this.board.classList.toggle('on', show);
    if (!show) return;
    const koth = this.rules.kind === 'koth', ffa = this.rules.ffa === true;
    const names = this.rules.kind === 'jugg' ? ['ДЖАГГЕРНАУТ', 'ОХОТНИКИ'] : this.rules.kind === 'infect' ? ['КЛОУНЫ', 'ВЫЖИВШИЕ'] : ffa ? ['ВСЕ ПРОТИВ ВСЕХ'] : TEAM_NAMES;
    this.board.replaceChildren(...(ffa ? [0] : [0, 1]).map(t => {
      const list = roster.filter(r => ffa || r.team === t).sort((a, b) => (koth ? b.k + b.caps * 2 - a.k - a.caps * 2 : b.lvl - a.lvl || b.k - a.k));
      const cells = (c: string, ...v: string[]) => el('tr', c, ...v.map(x => el('td', '', x)));
      return el('section', `t${t}`, el('h2', '', names[t]), el('table', '',
        cells('head', 'Игрок', 'Оружие', koth ? 'Захваты' : this.rules.kind === 'ladder' ? 'Уровень' : 'Очки', 'Убийства', 'Смерти', 'Пинг'),
        ...list.map(r => cells(`${r.id === me ? 'me' : ''} ${r.alive ? '' : 'off'}`, r.name, WEAPONS[r.loadout[0]].name, String(koth ? r.caps : this.rules.kind === 'ladder' ? Math.min(r.lvl + 1, this.rules.goal) : r.lvl), String(r.k), String(r.d), r.bot ? 'бот' : String(r.ping)))));
    }));
  }
}
