import { rayBox, shotMask } from '../shared/collision.ts';
import { pelletDirs, rampDamage, rocketLaunch, SHOT_RANGE } from '../shared/combat.ts';
import { BOT_FILL, CAP_TIME, HERO, HULL_H, HULL_W, KOTH_TIME, type Loadout, MAX_PLAYERS, RESPAWN, ROCKET_RADIUS, SNAP_EVERY, TICK, UNLOCK_TIME, WEAPONS, type WeaponDef } from '../shared/defs.ts';
import { buildMap, type GameMap, inBox } from '../shared/map.ts';
import { add, clamp, clone, dist, lerpV, mad, norm, sub, type Vec3, v3, viewDir } from '../shared/math.ts';
import { type Cmd, eyeH, eyePos, hullH, newState, type PlayerState, type Shot, stepPlayer } from '../shared/movement.ts';
import { FLAG, type GameEvent, type KothState, type Snapshot } from '../shared/protocol.ts';
import { Bot } from './bots.ts';
import { Nav } from './nav.ts';

const HISTORY = 67; // one second of rewind
const TOKEN_MAX = 20;

interface Past { tick: number; pos: Vec3; ducked: boolean }
export interface Player {
  id: number;
  name: string;
  team: number;
  loadout: Loadout;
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
  ping: number;
  resupplyAt: number;
}
interface Rocket { id: number; owner: number; team: number; seq: number; pos: Vec3; vel: Vec3; origin: Vec3; die: number }
interface DamageInfo { w: WeaponDef; crit: boolean; push: Vec3 }

const BOT_NAMES = ['Гвоздь', 'Кирпич', 'Борщ', 'Шуруп', 'Вареник', 'Пружина', 'Тостер', 'Кактус', 'Пельмень', 'Болт', 'Кефир', 'Чайник', 'Лапоть', 'Самовар', 'Фикус', 'Компот'];

const BOT_LOADOUTS: Loadout[] = [[0, 1, 2], [3, 4, 5], [6, 4, 7], [8, 9, 10], [9, 3, 2]];

let sharedMap: GameMap | null = null, sharedNav: Nav | null = null;

export class Game {
  map: GameMap;
  nav: Nav;
  tick = 0;
  players = new Map<number, Player>();
  rockets: Rocket[] = [];
  /** Path searches allowed this tick, so respawning bots never cause a frame spike. */
  pathBudget = 1;
  pickupAt: number[];
  koth!: KothState;
  botFill: number;
  /** Transport hook: `to` null means broadcast, `except` skips one player. */
  onEvent: (to: number | null, ev: GameEvent, except?: number) => void = () => {};
  onSnapshot: (to: number, s: Snapshot) => void = () => {};
  private nextRocket = 1;
  private score: [number, number] = [0, 0];
  private rosterDirty = true;

  constructor(botFill = BOT_FILL) {
    // Geometry and nav are immutable, so every room shares them.
    this.map = sharedMap ??= buildMap();
    this.nav = sharedNav ??= new Nav(this.map);
    this.botFill = botFill;
    this.pickupAt = this.map.pickups.map(() => 0);
    this.resetRound();
    this.balanceBots();
  }

  get time(): number { return this.tick * TICK; }
  humans(): number { return [...this.players.values()].filter(p => !p.bot).length; }

  // ---- players ----

  addPlayer(name: string, loadout: Loadout, team: number, isBot = false): Player | null {
    if (!isBot && this.humans() >= MAX_PLAYERS) return null;
    const count = [0, 0];
    for (const p of this.players.values()) if (!p.bot || isBot) count[p.team]++;
    const auto = count[0] <= count[1] ? 0 : 1;
    if (team !== 0 && team !== 1) team = auto;
    else if (!isBot && count[team] > count[1 - team]) team = 1 - team;
    let id = 1;
    while (this.players.has(id)) id++;
    const p: Player = {
      id, name, team, loadout, bot: isBot ? new Bot(id) : null, alive: false, health: 0,
      state: newState(loadout, team, v3()), yaw: 0, pitch: 0, queue: [], tokens: 5, ack: 0, history: [],
      respawnAt: 0, k: 0, d: 0, caps: 0, ping: 0, resupplyAt: 0,
    };
    this.players.set(id, p);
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
    const team = (t: number, bots: boolean) => [...this.players.values()].filter(p => p.team === t && !!p.bot === bots);
    const target = Math.max(this.botFill / 2, team(0, false).length, team(1, false).length);
    for (const t of [0, 1]) {
      const bots = team(t, true), want = target - team(t, false).length;
      for (const b of bots.slice(Math.max(0, want))) this.removePlayer(b.id);
      for (let i = bots.length; i < want; i++) {
        const used = new Set([...this.players.values()].map(p => p.name));
        const free = BOT_NAMES.filter(n => !used.has(n));
        this.addPlayer(free[Math.floor(Math.random() * free.length)] ?? `Бот ${i}`, BOT_LOADOUTS[i % BOT_LOADOUTS.length], t, true);
      }
    }
  }

  setLoadout(p: Player, loadout: Loadout): void {
    const same = loadout.every((id, i) => id === p.loadout[i]);
    p.loadout = loadout;
    // Applied at once inside the spawn room, otherwise on the next life.
    if (p.alive && !same && inBox(p.state.pos, this.map.spawnRooms[p.team as 0 | 1])) this.spawn(p);
  }

  spawn(p: Player): void {
    const list = this.map.spawns[p.team as 0 | 1];
    const others = [...this.players.values()].filter(o => o !== p && o.alive);
    const free = list.filter(s => others.every(o => dist(o.state.pos, s) > 60));
    const pool = free.length ? free : list;
    p.state = newState(p.loadout, p.team, pool[Math.floor(Math.random() * pool.length)]);
    p.health = HERO.health;
    p.alive = true;
    p.history = [];
    p.yaw = p.team === 0 ? Math.PI : 0;
    p.bot?.reset(p.yaw);
    this.rosterDirty = true;
    this.onEvent(null, { t: 'spawn', id: p.id });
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
      }
      if (!p.alive && this.time >= p.respawnAt && this.koth.winner < 0) this.spawn(p);
    }
    this.stepRockets();
    this.stepPickups();
    this.stepKoth();
    for (const p of this.players.values()) if (p.alive) {
      p.history.push({ tick: this.tick, pos: clone(p.state.pos), ducked: p.state.ducked });
      if (p.history.length > HISTORY) p.history.shift();
    }
    if (this.tick % SNAP_EVERY === 0) this.sendSnapshots();
    if (this.rosterDirty || this.tick % 66 === 0) this.sendRoster();
  }

  private runCmd(p: Player, c: Cmd): void {
    p.yaw = c.yaw;
    p.pitch = c.pitch;
    stepPlayer(this.map.world, p.state, c, {
      fire: s => this.fire(p, c, s),
      land: speed => {
        if (speed > 650) this.damage(p, p, Math.round(5 * (speed / 300) * (HERO.health / 100)), p.state.pos, { w: WEAPONS[5], crit: false, push: v3() });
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
    if (!p.alive || this.koth.winner === 1 - p.team) return;
    const w = s.weapon, eye = eyePos(p.state), world = this.map.world;
    this.onEvent(null, { t: 'shot', id: p.id, w: w.id, seq: c.seq, o: eye, yaw: c.yaw, pitch: c.pitch }, p.id);

    if (w.kind === 'rocket') {
      const { o, v } = rocketLaunch(world, eye, c.yaw, c.pitch, p.team);
      const r: Rocket = { id: this.nextRocket++, owner: p.id, team: p.team, seq: c.seq, pos: o, vel: v, origin: clone(o), die: this.time + 6 };
      this.rockets.push(r);
      this.onEvent(null, { t: 'rocket', id: r.id, owner: p.id, seq: c.seq, o, v, tick: this.tick });
      return;
    }

    // Lag compensation: test against where enemies were on the shooter's screen, at most a second back.
    const view = clamp(c.viewTick, this.tick - HISTORY + 2, this.tick);
    const targets = [...this.players.values()].filter(e => e.alive && e.team !== p.team).map(e => ({ e, ...this.rewind(e, view) }));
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
      const crit = !!w.scope && s.zoom && head && s.charge > 0.06;
      const at = mad(eye, dir, best * range);
      const base = w.scope ? 50 + 100 * s.charge : w.damage;
      const e = total.get(hit) ?? { dmg: 0, crit: false, at };
      e.dmg += base * (crit ? 3 : rampDamage(w, best * range));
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
    if (!e.alive || dmg <= 0) return;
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
    e.respawnAt = this.time + RESPAWN;
    if (by && by !== e) by.k++;
    this.rosterDirty = true;
    this.onEvent(null, { t: 'kill', id: e.id, by: by?.id ?? 0, w: info.w.id, crit: info.crit, p: clone(e.state.pos), push: clone(e.state.vel) });
    this.onEvent(e.id, { t: 'dead', in: RESPAWN });
  }

  private stepRockets(): void {
    this.rockets = this.rockets.filter(r => {
      const end = mad(r.pos, r.vel, TICK);
      const t = this.map.world.ray(r.pos, end, shotMask(r.team));
      let best = t.frac, direct: Player | null = null;
      for (const e of this.players.values()) {
        if (!e.alive || e.team === r.team) continue;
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
      return this.time < r.die && end.y < 2300;
    });
  }

  private explode(r: Rocket, at: Vec3, direct: Player | null): void {
    this.onEvent(null, { t: 'boom', id: r.id, p: at, owner: r.owner, seq: r.seq });
    const owner = this.players.get(r.owner), w = WEAPONS[3];
    for (const e of [...this.players.values()]) {
      const self = e.id === r.owner;
      if (!e.alive || (e.team === r.team && !self)) continue;
      const h = hullH(e.state.ducked), p = e.state.pos;
      const mid = v3(p.x, p.y + h / 2, p.z);
      const near = v3(clamp(at.x, p.x - HULL_W, p.x + HULL_W), clamp(at.y, p.y, p.y + h), clamp(at.z, p.z - HULL_W, p.z + HULL_W));
      const d = e === direct ? 0 : Math.min(dist(at, near) * 1.4, dist(at, mid)), radius = self ? 121 : ROCKET_RADIUS;
      if (d > radius || this.map.world.ray(at, mid, shotMask(r.team)).frac < 1) continue;
      let dmg = w.damage * (1 - 0.5 * (d / radius));
      if (self) dmg *= e.state.ground ? 1 : 0.6; // blast jumping is cheaper in the air
      else dmg *= rampDamage(w, dist(r.origin, at));
      // Crouching shrinks the hull, and a smaller hull is thrown further: the crouch rocket jump.
      const size = HULL_H / h;
      const force = Math.min(1000, dmg * size * (self ? 10.5 : 6));
      const dir = norm(sub(v3(mid.x, mid.y + 10, mid.z), at));
      this.damage(e, owner, Math.round(dmg), at, { w, crit: false, push: v3(dir.x * force, dir.y * force, dir.z * force) });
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
    for (const p of this.players.values()) {
      if (!p.alive || this.time < p.resupplyAt || !inBox(p.state.pos, this.map.spawnRooms[p.team as 0 | 1])) continue;
      p.resupplyAt = this.time + 1;
      this.heal(p, 1);
      this.giveAmmo(p, 1);
    }
  }

  private heal(p: Player, frac: number): boolean {
    const max = HERO.health;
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

  private resetRound(): void {
    this.koth = { owner: -1, capTeam: -1, prog: 0, on: [0, 0], clocks: [KOTH_TIME, KOTH_TIME], unlock: UNLOCK_TIME, winner: -1, restart: 0, score: this.score };
    this.rockets = [];
  }

  private stepKoth(): void {
    const k = this.koth;
    if (this.tick % 13 === 0) this.onEvent(null, { t: 'koth', s: k });
    if (k.winner >= 0) {
      k.restart -= TICK;
      if (k.restart <= 0) {
        this.resetRound();
        for (const p of this.players.values()) this.spawn(p);
      }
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
        k.restart = 10;
        this.score[o]++;
        this.onEvent(null, { t: 'koth', s: k });
      }
    }
  }

  // ---- replication ----

  private sendRoster(): void {
    this.rosterDirty = false;
    this.onEvent(null, {
      t: 'roster',
      players: [...this.players.values()].map(p => ({ id: p.id, name: p.name, team: p.team, loadout: p.loadout, bot: !!p.bot, k: p.k, d: p.d, caps: p.caps, alive: p.alive, ping: p.ping })),
    });
  }

  private sendSnapshots(): void {
    const all = [...this.players.values()].filter(p => p.alive).map(p => ({
      id: p.id, weapon: p.state.loadout[p.state.slot], health: p.health, pos: p.state.pos, vel: p.state.vel, yaw: p.yaw, pitch: p.pitch,
      flags: (p.state.ducked ? FLAG.DUCK : 0) | (p.state.ground ? FLAG.GROUND : 0) | (p.state.zoom ? FLAG.ZOOM : 0) | (p.state.spin > 0 ? FLAG.SPIN : 0) | (p.team ? FLAG.TEAM : 0) | (p.bot ? FLAG.BOT : 0),
    }));
    for (const p of this.players.values()) if (!p.bot) {
      this.onSnapshot(p.id, { tick: this.tick, ack: p.ack, self: p.alive ? { health: p.health, state: p.state } : null, players: all.filter(o => o.id !== p.id) });
    }
  }
}

