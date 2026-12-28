import { rayBox, shotMask } from '../shared/collision.ts';
import { pelletDirs, rampDamage, rocketLaunch, SHOT_RANGE } from '../shared/combat.ts';
import { BOT_FILL, CAP_TIME, cleanLoadout, FAST_RESPAWN, HULL_H, HULL_W, INTERMISSION, KOTH_TIME, type Loadout, MAX_PLAYERS, RESPAWN, SNAP_EVERY, TICK, UNLOCK_TIME, WEAPONS, type WeaponDef, SKIN_NAMES } from '../shared/defs.ts';
import { type GameMap, inBox, KOTH_MAP, loadMap, MAPS } from '../shared/map.ts';
import { add, clamp, clone, dist, lerpV, mad, norm, sub, type Vec3, v3, viewDir } from '../shared/math.ts';
import { buildLadder, CLOWN_WEAPON, JUGG_GUN, hasSides, kit, maxHealth, type ModeDef, modeIndex, MODES, spawnYaw } from '../shared/modes.ts';
import { type Cmd, eyeH, eyePos, hullH, newState, type PlayerState, rearm, type Shot, stepPlayer } from '../shared/movement.ts';
import { type ClientMsg, FLAG, type GameEvent, type KothState, type MatchState, type Snapshot } from '../shared/protocol.ts';
import { Bot } from './bots.ts';
import { Nav } from './nav.ts';

const HISTORY = 67; // one second of rewind
const TOKEN_MAX = 20;
const SHIELD = 1.5; // seconds of protection after a respawn
const ASSIST = 35; // damage that earns an assist
const REGEN_DELAY = 4;

interface Past { tick: number; pos: Vec3; ducked: boolean }
export interface Player {
  id: number;
  name: string;
  team: number;
  loadout: Loadout;
  skin: number;
  bot: Bot | null;
  alive: boolean;
  health: number;
  state: PlayerState;
  yaw: number;
  pitch: number;
  queue: Cmd[];
  /** Movement time budget: refilled once per tick, which defeats speed hacks but tolerates jitter. */
  tokens: number;
  ack: number;
  history: Past[];
  respawnAt: number;
  k: number;
  d: number;
  caps: number;
  /** Ladder position, or points in timed modes. */
  lvl: number;
  gun: number;
  shieldUntil: number;
  hurtAt: number;
  /** Damage taken this life, per attacker. */
  dealt: Map<number, number>;
  vote: number;
  mapVote: number;
  /** Shortest command queue seen lately: what never drains is pure added lag. */
  lag: number;
  ping: number;
  resupplyAt: number;
}
interface Rocket { id: number; w: WeaponDef; owner: number; team: number; seq: number; pos: Vec3; vel: Vec3; origin: Vec3; die: number }
interface DamageInfo { w: WeaponDef; crit: boolean; push: Vec3 }

const BOT_NAMES = ['Гвоздь', 'Кирпич', 'Борщ', 'Шуруп', 'Вареник', 'Пружина', 'Тостер', 'Кактус', 'Пельмень', 'Болт', 'Кефир', 'Чайник', 'Лапоть', 'Самовар', 'Фикус', 'Компот'];

const BOT_LOADOUTS: Loadout[] = [[0, 1, 5], [3, 4, 5], [9, 4, 10], [8, 9, 10], [9, 3, 5]];

const navs: Nav[] = [];
const navFor = (i: number): Nav => (navs[i] ??= new Nav(loadMap(i)));
/** Path graphs take a while to build: a server does it before opening, not in the middle of someone's match. */
export const preload = (): void => MAPS.forEach((_, i) => { navFor(i); });

export class Game {
  map!: GameMap;
  nav!: Nav;
  tick = 0;
  players = new Map<number, Player>();
  rockets: Rocket[] = [];
  /** Path searches allowed this tick, so respawning bots never cause a frame spike. */
  pathBudget = 1;
  pickupAt: number[] = [];
  koth!: KothState;
  botFill: number;
  /** Transport hook: `to` null means broadcast, `except` skips one player. */
  onEvent: (to: number | null, ev: GameEvent, except?: number) => void = () => {};
  onSnapshot: (to: number, s: Snapshot) => void = () => {};
  match!: MatchState;
  mode!: ModeDef;
  private ladder: number[] = [];
  private rotating = 0;
  private readonly voting: boolean;
  private fieldSpots: Vec3[] = [];
  private nextRocket = 1;
  private score: [number, number] = [0, 0];
  private rosterDirty = true;

  /** With `voting` the players choose every mode and map, starting before the first match; otherwise the given ones repeat. */
  constructor(botFill = BOT_FILL, mode = 'koth', voting = false, map = KOTH_MAP) {
    this.botFill = botFill;
    this.voting = voting;
    if (!voting) this.startMatch(Math.max(0, modeIndex(mode)), map);
    else {
      this.startMatch(modeIndex('ffa'), Math.floor(Math.random() * MAPS.length));
      this.match.lobby = true;
      this.openBallot();
    }
    this.balanceBots();
  }

  get time(): number { return this.tick * TICK; }
  humans(): number { return [...this.players.values()].filter(p => !p.bot).length; }

  foe(a: Player, b: Player): boolean { return a !== b && (this.mode.ffa === true || a.team !== b.team); }
  maxHp(p: Player): number { return maxHealth(this.mode, p.team); }

  // ---- players ----

  addPlayer(name: string, loadout: Loadout, team: number, isBot = false, skin = 0): Player | null {
    if (!isBot && this.humans() >= MAX_PLAYERS) return null;
    const count = [0, 0];
    for (const p of this.players.values()) if (!p.bot || isBot) count[p.team]++;
    const auto = count[0] <= count[1] ? 0 : 1;
    if (team !== 0 && team !== 1) team = auto;
    else if (!isBot && count[team] > count[1 - team]) team = 1 - team;
    // Without fixed sides everybody shares one, and newcomers to a clown invasion arrive as clowns.
    if (!hasSides(this.mode)) team = this.mode.ffa || (this.mode.kind === 'infect' && this.match.left < this.mode.time - 10) ? 0 : 1;
    let id = 1;
    while (this.players.has(id)) id++;
    const p: Player = {
      id, name, team, loadout, skin: isBot ? id % SKIN_NAMES.length : skin, bot: isBot ? new Bot(id) : null, alive: false, health: 0,
      state: newState(loadout, team, v3()), yaw: 0, pitch: 0, queue: [], tokens: 5, ack: 0, history: [],
      respawnAt: 0, k: 0, d: 0, caps: 0, lvl: 0, gun: 0, shieldUntil: 0, hurtAt: 0, dealt: new Map(), vote: -1, mapVote: -1, lag: Infinity, ping: 0, resupplyAt: 0,
    };
    this.players.set(id, p);
    p.gun = this.gunFor(p);
    this.spawn(p);
    if (!isBot) this.balanceBots();
    return p;
  }

  removePlayer(id: number): void {
    const wasHuman = this.players.get(id)?.bot === null;
    this.players.delete(id);
    this.rosterDirty = true;
    if (wasHuman) this.balanceBots();
  }

  private balanceBots(): void {
    if (!this.botFill) return;
    if (!hasSides(this.mode)) {
      const bots = [...this.players.values()].filter(p => p.bot), want = this.botFill - this.humans();
      for (const b of bots.slice(Math.max(0, want))) this.removePlayer(b.id);
      for (let i = bots.length; i < want; i++) this.addBot(i, 0);
      return;
    }
    const team = (t: number, bots: boolean) => [...this.players.values()].filter(p => p.team === t && !!p.bot === bots);
    const target = Math.max(this.botFill / 2, team(0, false).length, team(1, false).length);
    for (const t of [0, 1]) {
      const bots = team(t, true), want = target - team(t, false).length;
      for (const b of bots.slice(Math.max(0, want))) this.removePlayer(b.id);
      for (let i = bots.length; i < want; i++) this.addBot(i, t);
    }
  }
  private addBot(i: number, team: number): void {
    const used = new Set([...this.players.values()].map(p => p.name)), free = BOT_NAMES.filter(n => !used.has(n));
    this.addPlayer(free[Math.floor(Math.random() * free.length)] ?? `Бот ${i}`, BOT_LOADOUTS[i % BOT_LOADOUTS.length], team, true);
  }

  setLoadout(p: Player, loadout: Loadout): void {
    const same = loadout.every((id, i) => id === p.loadout[i]);
    p.loadout = loadout;
    if (this.mode.kind !== 'koth') return; // only the melee weapon matters, and it comes with the next gun
    // Applied at once inside the spawn room, otherwise on the next life.
    if (p.alive && !same && inBox(p.state.pos, this.map.spawnRooms[p.team as 0 | 1])) this.spawn(p);
  }

  spawn(p: Player): void {
    const koth = this.mode.kind === 'koth';
    if (this.mode.kind === 'timed' || this.mode.kind === 'jugg' || this.mode.kind === 'infect') p.gun = this.gunFor(p);
    p.state = newState(koth ? p.loadout : kit(p.gun, p.loadout[2]), p.team, koth ? this.baseSpot(p) : this.fieldSpot(p));
    p.health = this.maxHp(p);
    p.alive = true;
    p.history = [];
    p.dealt.clear();
    p.shieldUntil = koth ? 0 : this.time + SHIELD;
    p.yaw = spawnYaw(p.state.pos);
    p.bot?.reset(p.yaw);
    this.rosterDirty = true;
    this.onEvent(null, { t: 'spawn', id: p.id });
  }

  private baseSpot(p: Player): Vec3 {
    const list = this.map.spawns[p.team as 0 | 1], others = [...this.players.values()].filter(o => o !== p && o.alive);
    const free = list.filter(s => others.every(o => dist(o.state.pos, s) > 60)), pool = free.length ? free : list;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  /** Best of a dozen random spots: away from enemies, out of their sight, on the team's own half when there is one. */
  private fieldSpot(p: Player): Vec3 {
    const others = [...this.players.values()].filter(o => o !== p && o.alive), side = hasSides(this.mode) ? (p.team === 0 ? -1 : 1) : 0;
    let best = this.fieldSpots[0], score = -Infinity;
    for (let i = 0; i < 12; i++) {
      const s = this.fieldSpots[Math.floor(Math.random() * this.fieldSpots.length)], eye = v3(s.x, s.y + 60, s.z);
      let v = side && s.z * side < Math.min(300, this.map.bounds.z * 0.25) ? -2000 : 0;
      for (const o of others) {
        const d = dist(o.state.pos, s);
        if (d < 60) v -= 9000;
        if (!this.foe(p, o)) continue;
        if (d < 700) v -= 700 - d;
        if (d < 2000 && this.map.world.ray(eye, eyePos(o.state), 1).frac === 1) v -= 500;
      }
      if (v > score) { score = v; best = s; }
    }
    return v3(best.x, best.y + 1, best.z);
  }

  pushCmds(p: Player, cmds: Cmd[]): void {
    for (const c of cmds) {
      const last = p.queue.at(-1)?.seq ?? p.ack;
      if (c.seq > last && p.queue.length < 40) p.queue.push(c);
    }
  }

  // ---- main loop ----

  step(): void {
    this.tick++;
    this.pathBudget = 1;
    for (const p of [...this.players.values()]) {
      if (p.bot) {
        if (p.alive) this.runCmd(p, p.bot.think(this, p));
      } else {
        p.tokens = Math.min(TOKEN_MAX, p.tokens + 1);
        while (p.queue.length && p.tokens > 0) {
          p.tokens--;
          const c = p.queue.shift()!;
          p.ack = c.seq;
          if (p.alive) this.runCmd(p, c);
        }
        this.trimQueue(p);
      }
      if (!p.alive && this.time >= p.respawnAt && !this.match.over) this.spawn(p);
    }
    this.stepRockets();
    this.stepPickups();
    this.stepMatch();
    for (const p of this.players.values()) if (p.alive) {
      p.history.push({ tick: this.tick, pos: clone(p.state.pos), ducked: p.state.ducked });
      if (p.history.length > HISTORY) p.history.shift();
    }
    if (this.tick % SNAP_EVERY === 0) this.sendSnapshots();
    if (this.rosterDirty || this.tick % 66 === 0) this.sendRoster();
  }

  /** After a network stall the backlog would otherwise delay every later command for good. */
  private trimQueue(p: Player): void {
    p.lag = Math.min(p.lag, p.queue.length);
    if (this.tick % 67) return;
    if (p.lag > 2 && p.lag < Infinity) p.ack = p.queue.splice(0, p.lag - 1).at(-1)!.seq;
    p.lag = Infinity;
  }

  private runCmd(p: Player, c: Cmd): void {
    p.yaw = c.yaw;
    p.pitch = c.pitch;
    stepPlayer(this.map.world, p.state, c, {
      fire: s => this.fire(p, c, s),
      land: speed => {
        if (speed > 650 && this.mode.kind === 'koth') this.damage(p, p, Math.round(5 * (speed / 300) * (this.maxHp(p) / 100)), p.state.pos, { w: WEAPONS[5], crit: false, push: v3() });
      },
    });
    if (p.state.pos.y < -200) this.damage(p, p, 1000, p.state.pos, { w: WEAPONS[5], crit: false, push: v3() });
  }

  // ---- combat ----

  /** Where a player was at a given (fractional) tick. */
  rewind(p: Player, tick: number): { pos: Vec3; ducked: boolean } {
    const h = p.history;
    for (let i = h.length - 1; i > 0; i--) if (h[i - 1].tick <= tick && h[i].tick >= tick) {
      const a = h[i - 1], b = h[i];
      return { pos: lerpV(a.pos, b.pos, (tick - a.tick) / (b.tick - a.tick)), ducked: b.ducked };
    }
    if (h.length && tick < h[0].tick) return h[0];
    return { pos: p.state.pos, ducked: p.state.ducked };
  }

  private fire(p: Player, c: Cmd, s: Shot): void {
    if (!p.alive || (this.match.over && !this.match.lobby && this.match.winTeam !== p.team && this.match.winner !== p.id)) return;
    p.shieldUntil = 0;
    const w = s.weapon, eye = eyePos(p.state), world = this.map.world;
    this.onEvent(null, { t: 'shot', id: p.id, w: w.id, seq: c.seq, o: eye, yaw: c.yaw, pitch: c.pitch }, p.id);

    if (w.kind === 'rocket') {
      const { o, v } = rocketLaunch(world, eye, c.yaw, c.pitch, p.team, w.proj!.speed);
      const r: Rocket = { w, id: this.nextRocket++, owner: p.id, team: p.team, seq: c.seq, pos: o, vel: v, origin: clone(o), die: this.time + 6 };
      this.rockets.push(r);
      this.onEvent(null, { t: 'rocket', w: w.id, id: r.id, owner: p.id, seq: c.seq, o, v, tick: this.tick });
      return;
    }

    // Lag compensation: test against where enemies were on the shooter's screen, at most a second back.
    const view = clamp(c.viewTick, this.tick - HISTORY + 2, this.tick);
    const targets = [...this.players.values()].filter(e => e.alive && this.foe(p, e)).map(e => ({ e, ...this.rewind(e, view) }));
    const melee = w.kind === 'melee', range = melee ? 66 : SHOT_RANGE, grow = melee ? 16 : 0;
    const total = new Map<Player, { dmg: number; crit: boolean; at: Vec3 }>();
    for (const dir of pelletDirs(w, c.seq, c.yaw, c.pitch)) {
      const end = mad(eye, dir, range);
      let best = world.ray(eye, end, shotMask(p.team)).frac, hit: Player | null = null, head = false;
      for (const t of targets) {
        const half = 19 + grow, h = hullH(t.ducked);
        const body = rayBox(eye, end, v3(t.pos.x - half, t.pos.y - grow, t.pos.z - half), v3(t.pos.x + half, t.pos.y + h - 14 + grow, t.pos.z + half));
        const ey = t.pos.y + eyeH(t.ducked);
        const hd = rayBox(eye, end, v3(t.pos.x - 9, ey - 10, t.pos.z - 9), v3(t.pos.x + 9, ey + 11, t.pos.z + 9));
        const f = Math.min(body, hd);
        // Entering the head box first counts, as does passing through both with the head box barely behind the body's top.
        if (f < best) { best = f; hit = t.e; head = hd < Infinity && (hd <= body || eye.y > ey - 10 && hd - body < 40 / range); }
      }
      if (!hit) continue;
      const fast = this.mode.kind !== 'koth', scoped = !!w.scope && s.zoom && s.charge > 0.06;
      // A melee hit from behind kills outright. In the fast modes every precise gun rewards head shots.
      const back = fast && melee && dir.x * -Math.sin(hit.yaw) + dir.z * -Math.cos(hit.yaw) > 0.5;
      const crit = back || (head && !melee && (scoped || (fast && !w.scope && w.pellets === 1)));
      if (this.mode.headOnly && !melee && !head) continue;
      const at = mad(eye, dir, best * range);
      const base = back ? 500 : w.scope ? w.damage + 100 * s.charge : w.damage;
      const e = total.get(hit) ?? { dmg: 0, crit: false, at };
      e.dmg += base * (back ? 1 : scoped && crit ? 3 : rampDamage(w, best * range) * (crit ? 1.6 : 1));
      e.crit ||= crit;
      total.set(hit, e);
    }
    for (const [e, r] of total) {
      const dmg = Math.round(r.dmg);
      const push = viewDir(c.yaw, Math.max(c.pitch, 0.15)), k = Math.min(300, dmg * (w.spinUp ? 0.5 : 2.5));
      this.damage(e, p, dmg, r.at, { w, crit: r.crit, push: v3(push.x * k, push.y * k, push.z * k) });
    }
  }

  damage(e: Player, by: Player | undefined, dmg: number, at: Vec3, info: DamageInfo): void {
    if (!e.alive || dmg <= 0 || this.time < e.shieldUntil || (this.match.over && this.mode.kind !== 'koth')) return;
    e.hurtAt = this.time;
    if (by && by !== e) e.dealt.set(by.id, (e.dealt.get(by.id) ?? 0) + Math.min(dmg, e.health));
    e.health -= dmg;
    e.state.vel = add(e.state.vel, info.push);
    const kill = e.health <= 0;
    if (by && by !== e) {
      this.onEvent(by.id, { t: 'hit', dmg, crit: info.crit, kill, p: at });
      e.bot?.alert(by.id);
    }
    this.onEvent(e.id, { t: 'hurt', dmg, from: by ? by.state.pos : at });
    if (!kill) return;
    e.alive = false;
    e.d++;
    e.health = 0;
    const wait = this.mode.kind === 'koth' ? RESPAWN : FAST_RESPAWN;
    e.respawnAt = this.time + wait;
    if (by && by !== e) by.k++;
    this.rosterDirty = true;
    this.onEvent(null, { t: 'kill', id: e.id, by: by?.id ?? 0, w: info.w.id, crit: info.crit, p: clone(e.state.pos), push: clone(e.state.vel) });
    this.onEvent(e.id, { t: 'dead', in: wait });
    this.scoreKill(e, by === e ? undefined : by, info.w);
  }

  private stepRockets(): void {
    this.rockets = this.rockets.filter(r => {
      const end = mad(r.pos, r.vel, TICK), owner = this.players.get(r.owner);
      const t = this.map.world.ray(r.pos, end, shotMask(r.team));
      let best = t.frac, direct: Player | null = null;
      for (const e of this.players.values()) {
        if (!e.alive || (owner ? !this.foe(owner, e) : e.team === r.team)) continue;
        const p = e.state.pos;
        const f = rayBox(r.pos, end, v3(p.x - HULL_W - 2, p.y, p.z - HULL_W - 2), v3(p.x + HULL_W + 2, p.y + hullH(e.state.ducked), p.z + HULL_W + 2));
        if (f < best) { best = f; direct = e; }
      }
      if (best < 1) {
        const at = mad(r.pos, r.vel, TICK * best);
        this.explode(r, direct ? at : mad(at, t.normal, 1), direct);
        return false;
      }
      r.pos = end;
      r.vel.y -= r.w.proj!.grav * TICK;
      return this.time < r.die && end.y < 2300;
    });
  }

  private explode(r: Rocket, at: Vec3, direct: Player | null): void {
    this.onEvent(null, { t: 'boom', w: r.w.id, id: r.id, p: at, owner: r.owner, seq: r.seq });
    const owner = this.players.get(r.owner), w = r.w, shape = w.proj!;
    for (const e of [...this.players.values()]) {
      const self = e.id === r.owner;
      if (!e.alive || (!self && (owner ? !this.foe(owner, e) : e.team === r.team)) || (!shape.radius && e !== direct)) continue;
      const h = hullH(e.state.ducked), p = e.state.pos;
      const mid = v3(p.x, p.y + h / 2, p.z);
      const near = v3(clamp(at.x, p.x - HULL_W, p.x + HULL_W), clamp(at.y, p.y, p.y + h), clamp(at.z, p.z - HULL_W, p.z + HULL_W));
      const d = e === direct ? 0 : Math.min(dist(at, near) * 1.4, dist(at, mid)), radius = shape.radius * (self ? 0.83 : 1);
      if (e !== direct && d > radius || this.map.world.ray(at, mid, shotMask(r.team)).frac < 1) continue;
      let dmg = w.damage * (1 - 0.5 * (radius ? d / radius : 0));
      if (self) dmg *= e.state.ground ? 1 : 0.6; // blast jumping is cheaper in the air
      else dmg *= rampDamage(w, dist(r.origin, at));
      // Crouching shrinks the hull, and a smaller hull is thrown further: the crouch rocket jump.
      const size = HULL_H / h;
      const force = Math.min(1000, dmg * size * (self ? 10.5 : shape.knock));
      const dir = norm(sub(v3(mid.x, mid.y + 10, mid.z), at));
      if (self) dmg *= shape.self * Math.min(1, this.maxHp(e) / 175);
      this.damage(e, owner, Math.round(dmg), at, { w, crit: false, push: v3(dir.x * force, dir.y * force, dir.z * force) });
    }
  }

  // ---- players' messages, shared by the network server and the local game ----

  message(p: Player, m: ClientMsg): void {
    if (m.t === 'loadout') this.setLoadout(p, cleanLoadout(m.loadout));
    else if (m.t === 'vote') this.castVote(p, m.i);
  }

  /** What a newcomer has to know before the first snapshot. */
  greeting(): GameEvent[] {
    const out: GameEvent[] = [{ t: 'match', s: this.match }];
    if (this.mode.kind === 'koth') out.push({ t: 'koth', s: this.koth });
    this.pickupAt.forEach((at, i) => { if (at) out.push({ t: 'pickup', i, up: false, by: 0 }); });
    return out;
  }

  // ---- match rules ----

  startMatch(mode: number, map = this.match?.map ?? KOTH_MAP): void {
    if (MODES[mode].kind === 'koth') map = KOTH_MAP;
    this.map = loadMap(map);
    this.nav = navFor(map);
    // The fast modes are fought around the middle, not from the far bases.
    this.fieldSpots = this.nav.walkable.filter(p => Math.abs(p.z) < this.map.field);
    this.pickupAt = this.map.pickups.map(() => 0);
    const from = this.mode as ModeDef | undefined, m = this.mode = MODES[mode];
    this.match = { mode, map, lobby: false, over: false, left: m.time, spin: m.rotate ?? 0, teams: [0, 0], winner: 0, winTeam: -1, vote: [], votes: [], maps: [], mapVotes: [] };
    if (from !== m) this.score = [0, 0];
    this.ladder = m.kind === 'ladder' ? buildLadder(m) : [];
    this.rotating = m.pool.length ? this.pick(m.pool) : 0;
    this.rockets = [];
    this.resetKoth();
    const all = [...this.players.values()];
    if (!hasSides(m)) for (const p of all) p.team = m.ffa ? 0 : 1;
    else if (!from || !hasSides(from)) {
      for (const p of all) if (p.bot) this.players.delete(p.id);
      all.filter(p => !p.bot).sort(() => Math.random() - 0.5).forEach((p, i) => { p.team = i % 2; });
    }
    this.balanceBots();
    if (m.kind === 'jugg') this.convert(1);
    if (m.kind === 'infect') this.convert(Math.max(1, Math.round(this.players.size / 6)));
    for (const p of this.players.values()) {
      p.k = p.d = p.caps = p.lvl = 0;
      p.vote = p.mapVote = -1;
      p.gun = this.gunFor(p);
      this.spawn(p);
    }
    this.sendMatch();
    if (m.kind === 'koth') this.onEvent(null, { t: 'koth', s: this.koth });
  }

  private pick<T>(list: T[]): T { return list[Math.floor(Math.random() * list.length)]; }

  /** Move random players to the special side: the juggernaut, or the first clowns. */
  private convert(n: number): void {
    for (; n > 0; n--) {
      const free = [...this.players.values()].filter(p => p.team === 1);
      if (free.length) this.pick(free).team = 0;
    }
    this.rosterDirty = true;
  }

  private gunFor(p: Player): number {
    const m = this.mode;
    if (m.kind === 'koth') return p.loadout[0];
    if (m.kind === 'ladder') return m.rotate && p.lvl < m.goal - m.finals.length ? this.rotating : this.ladder[Math.min(p.lvl, m.goal - 1)];
    if (p.team === 0 && m.kind === 'jugg') return JUGG_GUN;
    if (p.team === 0 && m.kind === 'infect') return CLOWN_WEAPON;
    return this.pick(m.pool);
  }

  private give(p: Player, gun: number): void {
    p.gun = gun;
    this.rosterDirty = true;
    if (!p.alive) return;
    rearm(p.state, kit(gun, p.loadout[2]));
    this.onEvent(p.id, { t: 'gun', w: gun });
  }

  private scoreKill(e: Player, by: Player | undefined, w: WeaponDef): void {
    const m = this.mode;
    if (m.kind === 'koth' || this.match.over) return;
    if (by) this.advance(by, w.id, true);
    for (const [id, dmg] of e.dealt) {
      const a = this.players.get(id);
      if (a && a !== by && dmg >= ASSIST && this.foe(a, e)) this.advance(a, w.id, false);
    }
    if (m.kind === 'infect' && e.team === 1) e.team = 0;
    if (m.kind === 'jugg' && e.team === 0) {
      e.team = 1;
      const next = by ?? this.pick([...this.players.values()].filter(p => p !== e && p.alive)) ?? e;
      this.crown(next);
    }
  }

  private crown(p: Player): void {
    p.team = p.state.team = 0;
    p.health = this.maxHp(p);
    this.give(p, this.gunFor(p));
  }

  private advance(p: Player, weapon: number, kill: boolean): void {
    const m = this.mode;
    if (this.match.over) return;
    if (m.kind === 'ladder') {
      // The last weapon has to make the winning kill itself: no assists, no lucky knife.
      if (p.lvl === m.goal - 1 && (!kill || (m.finals.length > 0 && weapon !== m.finals.at(-1)))) return;
      p.lvl++;
      this.match.teams[p.team as 0 | 1]++;
      if (p.lvl >= m.goal) { this.rosterDirty = true; this.finish(p.id, m.ffa ? -1 : p.team); return; }
      const next = this.gunFor(p);
      this.rosterDirty = true;
      if (next !== p.gun || !m.rotate) this.give(p, next);
      return;
    }
    // Timed: only real kills count, and only the juggernaut scores in Juggernaut.
    if (!kill || (m.kind === 'jugg' && p.team === 1)) return;
    p.lvl++;
    this.match.teams[p.team as 0 | 1]++;
    this.rosterDirty = true;
  }

  private finish(winner: number, winTeam: number): void {
    const s = this.match;
    s.winner = winner;
    s.winTeam = winTeam;
    this.openBallot();
  }

  /** Stop scoring and, in online rooms, let the players pick what comes next. */
  private openBallot(): void {
    const s = this.match;
    s.over = true;
    s.left = INTERMISSION;
    if (this.voting) {
      const three = (n: number, skip: number) => {
        const rest = Array.from({ length: n }, (_, i) => i).filter(i => i !== skip);
        return [0, 1, 2].map(() => rest.splice(Math.floor(Math.random() * rest.length), 1)[0]);
      };
      s.vote = three(MODES.length, s.lobby ? -1 : s.mode);
      s.maps = three(MAPS.length, s.lobby ? -1 : s.map);
      s.votes = [0, 0, 0];
      s.mapVotes = [0, 0, 0];
    }
    this.sendMatch();
  }

  castVote(p: Player, i: number): void {
    const s = this.match;
    if (!s.vote.length || !Number.isInteger(i) || i < 0 || i > 5) return;
    if (i < 3) p.vote = i; else p.mapVote = i - 3;
    const people = [...this.players.values()].filter(q => !q.bot);
    s.votes = s.vote.map((_, k) => people.filter(q => q.vote === k).length);
    s.mapVotes = s.maps.map((_, k) => people.filter(q => q.mapVote === k).length);
    // Nobody left to wait for.
    if (people.every(q => q.vote >= 0 && q.mapVote >= 0)) s.left = Math.min(s.left, 3);
    this.sendMatch();
  }

  private sendMatch(): void { this.onEvent(null, { t: 'match', s: this.match }); }

  private stepMatch(): void {
    const s = this.match, m = this.mode;
    if (this.tick % 17 === 0) this.sendMatch();
    if (s.over) {
      s.left -= TICK;
      if (m.kind === 'koth') this.stepKoth();
      if (s.left <= 0) {
        const winner = (list: number[], votes: number[], now: number) => {
          const top = Math.max(...votes), best = list.filter((_, i) => votes[i] === top);
          return best.length ? this.pick(best) : now;
        };
        this.startMatch(winner(s.vote, s.votes, s.mode), winner(s.maps, s.mapVotes, s.map));
      }
      return;
    }
    if (m.kind === 'koth') { this.stepKoth(); return; }
    if (m.rotate && (s.spin -= TICK) <= 0) {
      s.spin = m.rotate;
      this.rotating = this.pick(m.pool.filter(w => w !== this.rotating));
      for (const p of this.players.values()) if (p.lvl < m.goal - m.finals.length) this.give(p, this.rotating);
    }
    if (m.kind === 'jugg' || m.kind === 'infect') {
      const side = [0, 0];
      for (const p of this.players.values()) side[p.team]++;
      if (m.kind === 'infect' && !side[1] && side[0] > 1) { this.finish(0, 0); return; }
      // The juggernaut or the last clown left the server: someone else takes over.
      if (!side[0] && side[1]) {
        const p = this.pick([...this.players.values()].filter(q => q.alive));
        if (p) this.crown(p);
      }
    }
    if (m.time && (s.left -= TICK) <= 0) {
      s.left = 0;
      if (m.kind === 'infect') this.finish(0, 1);
      else if (hasSides(m)) this.finish(0, s.teams[0] === s.teams[1] ? -1 : s.teams[0] > s.teams[1] ? 0 : 1);
      else this.finish([...this.players.values()].sort((a, b) => b.lvl - a.lvl || a.d - b.d)[0]?.id ?? 0, -1);
    }
  }

  // ---- objectives ----

  private stepPickups(): void {
    this.map.pickups.forEach((k, i) => {
      if (this.pickupAt[i] > 0) {
        if (this.time < this.pickupAt[i]) return;
        this.pickupAt[i] = 0;
        this.onEvent(null, { t: 'pickup', i, up: true, by: 0 });
      }
      for (const p of this.players.values()) {
        const q = p.state.pos;
        if (!p.alive || Math.abs(q.x - k.pos.x) > 42 || Math.abs(q.z - k.pos.z) > 42 || Math.abs(q.y - k.pos.y) > 50) continue;
        if (!(k.kind === 'health' ? this.heal(p, k.frac) : this.giveAmmo(p, k.frac))) continue;
        this.pickupAt[i] = this.time + 10;
        this.onEvent(null, { t: 'pickup', i, up: false, by: p.id });
        break;
      }
    });
    if (this.mode.kind !== 'koth') { this.regenerate(); return; }
    for (const p of this.players.values()) {
      if (!p.alive || this.time < p.resupplyAt || !inBox(p.state.pos, this.map.spawnRooms[p.team as 0 | 1])) continue;
      p.resupplyAt = this.time + 1;
      this.heal(p, 1);
      this.giveAmmo(p, 1);
    }
  }

  /** Fast modes: health returns out of combat and reserves refill slowly, so nobody is ever left without ammo. */
  private regenerate(): void {
    for (const p of this.players.values()) {
      if (!p.alive) continue;
      if (this.tick % 4 === 0 && this.time - p.hurtAt > REGEN_DELAY && !(this.mode.kind === 'jugg' && p.team === 0)) this.heal(p, 0.01);
      if (this.tick % 67 === 0) this.giveAmmo(p, 0.04);
    }
  }

  private heal(p: Player, frac: number): boolean {
    const max = this.maxHp(p);
    if (p.health >= max) return false;
    p.health = Math.min(max, Math.round(p.health + max * frac));
    return true;
  }

  private giveAmmo(p: Player, frac: number): boolean {
    let got = false;
    p.state.loadout.forEach((id, i) => {
      const max = WEAPONS[id].reserve;
      if (p.state.ammo[i] >= max) return;
      p.state.ammo[i] = Math.min(max, p.state.ammo[i] + Math.ceil(max * frac));
      got = true;
    });
    return got;
  }

  private resetKoth(): void {
    this.koth = { owner: -1, capTeam: -1, prog: 0, on: [0, 0], clocks: [KOTH_TIME, KOTH_TIME], unlock: UNLOCK_TIME, winner: -1, restart: 0, score: this.score };
  }

  private stepKoth(): void {
    const k = this.koth;
    if (this.tick % 13 === 0) this.onEvent(null, { t: 'koth', s: k });
    if (k.winner >= 0) {
      return;
    }
    if (k.unlock > 0) { k.unlock = Math.max(0, k.unlock - TICK); return; }

    const inside = [...this.players.values()].filter(p => p.alive && inBox(p.state.pos, this.map.point));
    k.on = [0, 0];
    for (const p of inside) k.on[p.team as 0 | 1]++;
    const attackers = ([0, 1] as const).filter(t => t !== k.owner && k.on[t] > 0);
    if (k.on[0] && k.on[1]) {
      // Contested: progress freezes.
    } else if (attackers.length) {
      const t = attackers[0];
      let rate = 0;
      for (let i = 1; i <= k.on[t]; i++) rate += 1 / i;
      if (k.capTeam !== t && k.prog > 0) k.prog = Math.max(0, k.prog - (rate * TICK * 2) / CAP_TIME);
      else {
        k.capTeam = t;
        k.prog += (rate * TICK) / CAP_TIME;
        if (k.prog >= 1) {
          k.owner = t;
          k.capTeam = -1;
          k.prog = 0;
          const ids = inside.filter(p => p.team === t);
          for (const p of ids) p.caps++;
          this.rosterDirty = true;
          this.onEvent(null, { t: 'cap', team: t, ids: ids.map(p => p.id) });
        }
      }
    } else if (k.prog > 0) {
      k.prog = Math.max(0, k.prog - (TICK / CAP_TIME) * (k.owner >= 0 && k.on[k.owner as 0 | 1] ? 2 : 0.5));
      if (!k.prog) k.capTeam = -1;
    }
    if (k.owner >= 0) {
      const o = k.owner as 0 | 1;
      k.clocks[o] = Math.max(0, k.clocks[o] - TICK);
      // Overtime: the round cannot end while the enemy is capturing.
      if (k.clocks[o] <= 0 && k.prog <= 0 && !k.on[(1 - o) as 0 | 1]) {
        k.winner = o;
        k.restart = INTERMISSION;
        this.score[o]++;
        this.onEvent(null, { t: 'koth', s: k });
        this.finish(0, o);
      }
    }
  }

  // ---- replication ----

  private sendRoster(): void {
    this.rosterDirty = false;
    this.onEvent(null, {
      t: 'roster',
      players: [...this.players.values()].map(p => ({ id: p.id, name: p.name, team: p.team, loadout: p.state.loadout, bot: !!p.bot, k: p.k, d: p.d, caps: p.caps, lvl: p.lvl, alive: p.alive, ping: p.ping, skin: p.skin })),
    });
  }

  private sendSnapshots(): void {
    const all = [...this.players.values()].filter(p => p.alive).map(p => ({
      id: p.id, weapon: p.state.loadout[p.state.slot], health: p.health, pos: p.state.pos, vel: p.state.vel, yaw: p.yaw, pitch: p.pitch,
      flags: (p.state.ducked ? FLAG.DUCK : 0) | (p.state.ground ? FLAG.GROUND : 0) | (p.state.zoom ? FLAG.ZOOM : 0) | (p.state.spin > 0 ? FLAG.SPIN : 0) | (p.team || this.mode.ffa ? FLAG.TEAM : 0) | (this.time < p.shieldUntil ? FLAG.SHIELD : 0) | (p.bot ? FLAG.BOT : 0),
    }));
    for (const p of this.players.values()) if (!p.bot) {
      this.onSnapshot(p.id, { tick: this.tick, ack: p.ack, self: p.alive ? { health: p.health, state: p.state } : null, players: all.filter(o => o.id !== p.id) });
    }
  }
}

