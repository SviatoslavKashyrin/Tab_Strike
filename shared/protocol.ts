import type { Loadout } from './defs.ts';
import type { Cmd, PlayerState } from './movement.ts';
import type { Vec3 } from './math.ts';

/**
 * Binary frames carry the hot path (commands up, snapshots down).
 * JSON text frames carry infrequent reliable events.
 */
export const CMD_BYTES = 20;
export const MAX_CMDS_PER_PACKET = 24;

export function encodeCmds(cmds: Cmd[]): ArrayBuffer {
  const v = new DataView(new ArrayBuffer(cmds.length * CMD_BYTES));
  cmds.forEach((c, i) => {
    const o = i * CMD_BYTES;
    v.setUint32(o, c.seq);
    v.setUint16(o + 4, c.buttons);
    v.setUint8(o + 6, c.slot);
    v.setFloat32(o + 8, c.yaw);
    v.setFloat32(o + 12, c.pitch);
    v.setFloat32(o + 16, c.viewTick);
  });
  return v.buffer as ArrayBuffer;
}

/** Returns null for anything malformed: this is untrusted input. */
export function decodeCmds(buf: ArrayBuffer): Cmd[] | null {
  const n = buf.byteLength / CMD_BYTES;
  if (!Number.isInteger(n) || n < 1 || n > MAX_CMDS_PER_PACKET) return null;
  const v = new DataView(buf), out: Cmd[] = [];
  for (let i = 0; i < n; i++) {
    const o = i * CMD_BYTES;
    const c: Cmd = {
      seq: v.getUint32(o), buttons: v.getUint16(o + 4), slot: v.getUint8(o + 6),
      yaw: v.getFloat32(o + 8), pitch: v.getFloat32(o + 12), viewTick: v.getFloat32(o + 16),
    };
    if (!Number.isFinite(c.yaw) || !Number.isFinite(c.pitch) || !Number.isFinite(c.viewTick)) return null;
    if (Math.abs(c.yaw) > 1e4 || c.slot > 2) return null;
    c.pitch = Math.max(-1.56, Math.min(1.56, c.pitch));
    out.push(c);
  }
  return out;
}

export const FLAG = { DUCK: 1, GROUND: 2, ZOOM: 4, SPIN: 8, TEAM: 16, BOT: 32, SHIELD: 64 } as const;

/** What everyone sees about a living player. */
export interface NetPlayer {
  id: number;
  flags: number;
  weapon: number;
  health: number;
  pos: Vec3;
  vel: Vec3;
  yaw: number;
  pitch: number;
}
export interface Snapshot {
  tick: number;
  ack: number;
  self: { health: number; state: PlayerState } | null;
  players: NetPlayer[];
}

const SELF_BYTES = 74, PLAYER_BYTES = 24;

export function encodeSnapshot(s: Snapshot): ArrayBuffer {
  const v = new DataView(new ArrayBuffer(10 + (s.self ? SELF_BYTES : 0) + s.players.length * PLAYER_BYTES));
  let o = 0;
  const u8 = (x: number) => { v.setUint8(o, x); o += 1; };
  const u16 = (x: number) => { v.setUint16(o, x); o += 2; };
  const i16 = (x: number) => { v.setInt16(o, Math.max(-32768, Math.min(32767, Math.round(x)))); o += 2; };
  const u32 = (x: number) => { v.setUint32(o, x); o += 4; };
  const f32 = (x: number) => { v.setFloat32(o, x); o += 4; };
  u32(s.tick); u32(s.ack); u8(s.self ? 1 : 0); u8(s.players.length);
  if (s.self) {
    const p = s.self.state;
    f32(p.pos.x); f32(p.pos.y); f32(p.pos.z);
    f32(p.vel.x); f32(p.vel.y); f32(p.vel.z);
    f32(p.next); f32(p.reload); f32(p.spin); f32(p.charge); f32(p.heat);
    u16(s.self.health); u16(p.prevButtons);
    u8((p.ground ? 1 : 0) | (p.ducked ? 2 : 0) | (p.zoom ? 4 : 0));
    u8(p.team); u8(p.slot); u8(0); u8(0);
    for (let i = 0; i < 3; i++) u16(p.clip[i]);
    for (let i = 0; i < 3; i++) u16(p.ammo[i]);
    for (let i = 0; i < 3; i++) u16(Math.round(p.cool[i] * 1000));
    for (let i = 0; i < 3; i++) u8(p.loadout[i]);
  }
  for (const p of s.players) {
    u8(p.id); u8(p.flags); u8(p.weapon); u8(0);
    u16(p.health);
    i16(p.pos.x * 8); i16(p.pos.y * 8); i16(p.pos.z * 8);
    i16(p.vel.x * 8); i16(p.vel.y * 8); i16(p.vel.z * 8);
    const tau = Math.PI * 2;
    u16(Math.round((((p.yaw % tau) + tau) % tau) / tau * 65536) & 65535);
    i16((p.pitch / Math.PI) * 32767);
    i16(0);
  }
  return v.buffer as ArrayBuffer;
}

export function decodeSnapshot(buf: ArrayBuffer): Snapshot {
  const v = new DataView(buf);
  let o = 0;
  const u8 = () => v.getUint8(o++);
  const u16 = () => { o += 2; return v.getUint16(o - 2); };
  const i16 = () => { o += 2; return v.getInt16(o - 2); };
  const u32 = () => { o += 4; return v.getUint32(o - 4); };
  const f32 = () => { o += 4; return v.getFloat32(o - 4); };
  const vec = (r: () => number, k: number): Vec3 => { const x = r() * k, y = r() * k, z = r() * k; return { x, y, z }; };
  const tick = u32(), ack = u32(), has = u8(), n = u8();
  let self: Snapshot['self'] = null;
  if (has) {
    const pos = vec(f32, 1), vel = vec(f32, 1);
    const next = f32(), reload = f32(), spin = f32(), charge = f32(), heat = f32();
    const health = u16(), prevButtons = u16(), fl = u8();
    const team = u8(), slot = u8();
    u8(); u8();
    const clip: [number, number, number] = [u16(), u16(), u16()], ammo: [number, number, number] = [u16(), u16(), u16()];
    const cool: [number, number, number] = [u16() / 1000, u16() / 1000, u16() / 1000], loadout: Loadout = [u8(), u8(), u8()];
    self = {
      health,
      state: { pos, vel, next, reload, spin, charge, heat, prevButtons, team, loadout, cool, slot, clip, ammo, ground: !!(fl & 1), ducked: !!(fl & 2), zoom: !!(fl & 4) },
    };
  }
  const players: NetPlayer[] = [];
  for (let i = 0; i < n; i++) {
    const id = u8(), flags = u8(), weapon = u8();
    u8();
    const health = u16(), pos = vec(i16, 1 / 8), vel = vec(i16, 1 / 8);
    const yaw = (u16() / 65536) * Math.PI * 2, pitch = (i16() / 32767) * Math.PI;
    i16();
    players.push({ id, flags, weapon, health, pos, vel, yaw, pitch });
  }
  return { tick, ack, self, players };
}

// ---- JSON events ----

export interface RosterEntry { id: number; name: string; team: number; loadout: Loadout; bot: boolean; k: number; d: number; caps: number; lvl: number; alive: boolean; ping: number; skin: number }
export interface KothState {
  /** Point owner, -1 when neutral. */
  owner: number;
  capTeam: number;
  prog: number;
  /** Capture power on the point, per team. */
  on: [number, number];
  clocks: [number, number];
  unlock: number;
  winner: number;
  restart: number;
  score: [number, number];
}

export interface MatchState {
  /** Indices into MODES and MAPS. */
  mode: number;
  map: number;
  /** Warm-up before the very first match: nobody has played yet, everybody votes. */
  lobby: boolean;
  over: boolean;
  /** Seconds left: on the match clock, or until the next match once it is over. */
  left: number;
  /** Seconds until everyone's gun changes, 0 when the mode does not do that. */
  spin: number;
  teams: [number, number];
  /** Winner: a player id, a team, or neither (0 and -1). */
  winner: number;
  winTeam: number;
  /** Modes and maps on the ballot, empty while playing and in local games. */
  vote: number[];
  votes: number[];
  maps: number[];
  mapVotes: number[];
}

export type GameEvent =
  | { t: 'welcome'; id: number; room: string; tick: number }
  | { t: 'roster'; players: RosterEntry[] }
  | { t: 'koth'; s: KothState }
  | { t: 'match'; s: MatchState }
  | { t: 'gun'; w: number }
  | { t: 'spawn'; id: number }
  | { t: 'shot'; id: number; w: number; seq: number; o: Vec3; yaw: number; pitch: number }
  | { t: 'rocket'; id: number; owner: number; w: number; seq: number; o: Vec3; v: Vec3; tick: number }
  | { t: 'boom'; id: number; w: number; p: Vec3; owner: number; seq: number }
  | { t: 'hit'; dmg: number; crit: boolean; kill: boolean; p: Vec3 }
  | { t: 'hurt'; dmg: number; from: Vec3 }
  | { t: 'kill'; id: number; by: number; w: number; crit: boolean; p: Vec3; push: Vec3 }
  | { t: 'dead'; in: number }
  | { t: 'pickup'; i: number; up: boolean; by: number }
  | { t: 'cap'; team: number; ids: number[] }
  | { t: 'chat'; name: string; team: number; msg: string }
  | { t: 'pong'; c: number };

export type ClientMsg =
  | { t: 'join'; name: string; loadout: Loadout; team: number; skin: number }
  | { t: 'loadout'; loadout: Loadout }
  /** 0-2 pick a mode, 3-5 a map. */
  | { t: 'vote'; i: number }
  | { t: 'chat'; msg: string }
  | { t: 'ping'; c: number; rtt: number };
