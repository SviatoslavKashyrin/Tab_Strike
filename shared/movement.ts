import { playerMask, type Trace, type World } from './collision.ts';
import { BTN, DUCK_EYE, DUCK_H, HERO, HULL_H, HULL_W, type Loadout, TICK, WEAPONS, type WeaponDef } from './defs.ts';
import { cool, shotAim } from './recoil.ts';
import { clamp, copy, cross, dot, len, mad, norm, type Vec3, v3 } from './math.ts';

export const GRAVITY = 800;
export const FRICTION = 4;
export const ACCEL = 10;
export const AIR_ACCEL = 10;
export const AIR_CAP = 30; // the famous 30 u/s air wish-speed cap that makes air strafing work
export const STOP_SPEED = 100;
export const STEP = 18;
export const JUMP_VEL = 289;
export const MAX_VEL = 3500;
export const BHOP_CAP = 1.2;
const GROUND_NORMAL = 0.7;

export interface Cmd {
  seq: number;
  buttons: number;
  yaw: number;
  pitch: number;
  slot: number;
  /** Server tick the client was rendering, for lag compensation. */
  viewTick: number;
}

/** Everything the client predicts. The same step function runs on both sides. */
export interface PlayerState {
  pos: Vec3; // feet
  vel: Vec3;
  ground: boolean;
  ducked: boolean;
  prevButtons: number;
  team: number;
  loadout: Loadout;
  slot: number;
  clip: [number, number, number];
  ammo: [number, number, number];
  next: number;
  /** Per-slot refire time, so swapping weapons back and forth cannot skip a slow weapon's cooldown. */
  cool: [number, number, number];
  reload: number;
  spin: number;
  zoom: boolean;
  charge: number;
  /** Shots of the current burst that the weapon has not recovered from yet; drives the recoil. */
  heat: number;
}

/** yaw and pitch are where the barrel points, recoil and random error included. */
export interface Shot { weapon: WeaponDef; charge: number; zoom: boolean; yaw: number; pitch: number }
export interface StepEvents {
  fire?(shot: Shot): void;
  jump?(): void;
  land?(speed: number): void;
  reload?(w: WeaponDef): void;
}

export function newState(loadout: Loadout, team: number, pos: Vec3): PlayerState {
  const w = loadout.map(i => WEAPONS[i]);
  return {
    pos: { ...pos }, vel: v3(), ground: false, ducked: false, prevButtons: 0, team, loadout: [...loadout], slot: 0,
    clip: [w[0].clip, w[1].clip, w[2].clip], ammo: [w[0].reserve, w[1].reserve, w[2].reserve],
    next: 0.3, cool: [0, 0, 0], reload: 0, spin: 0, zoom: false, charge: 0, heat: 0,
  };
}

/** Swap the weapons of a living player, fully loaded. */
export function rearm(s: PlayerState, loadout: Loadout): void {
  const n = newState(loadout, s.team, s.pos);
  s.loadout = n.loadout; s.clip = n.clip; s.ammo = n.ammo; s.cool = n.cool; s.next = n.next;
  s.slot = s.reload = s.spin = s.charge = s.heat = 0;
  s.zoom = false;
}

export const weaponOf = (s: PlayerState): WeaponDef => WEAPONS[s.loadout[s.slot]];
export const hullH = (ducked: boolean): number => (ducked ? DUCK_H : HULL_H);
export const eyeH = (ducked: boolean): number => (ducked ? DUCK_EYE : HERO.eye);
export const eyePos = (s: PlayerState): Vec3 => v3(s.pos.x, s.pos.y + eyeH(s.ducked), s.pos.z);

function hullTrace(w: World, s: PlayerState, from: Vec3, to: Vec3, ducked = s.ducked): Trace {
  const h = hullH(ducked) / 2;
  const t = w.trace(v3(from.x, from.y + h, from.z), v3(to.x, to.y + h, to.z), HULL_W, h, playerMask(s.team));
  t.end.y -= h;
  return t;
}

function clip(v: Vec3, n: Vec3): Vec3 {
  const o = mad(v, n, -dot(v, n));
  const adj = dot(o, n);
  return adj < 0 ? mad(o, n, -adj) : o;
}

function accelerate(s: PlayerState, dir: Vec3, wish: number, accel: number, cap = Infinity): void {
  const addSpeed = Math.min(wish, cap) - (s.vel.x * dir.x + s.vel.z * dir.z);
  if (addSpeed <= 0) return;
  const a = Math.min(accel * TICK * wish, addSpeed);
  s.vel.x += dir.x * a;
  s.vel.z += dir.z * a;
}

/** Slide along up to four planes, as in Source's TryPlayerMove. */
function slideMove(w: World, s: PlayerState): void {
  const primal = { ...s.vel };
  const planes: Vec3[] = [];
  let left = TICK;
  for (let bump = 0; bump < 4; bump++) {
    if (len(s.vel) < 1e-4) return;
    const t = hullTrace(w, s, s.pos, mad(s.pos, s.vel, left));
    if (t.startSolid) { s.vel = v3(); return; }
    if (t.frac > 0) copy(s.pos, t.end);
    if (t.frac === 1) return;
    left -= left * t.frac;
    planes.push(t.normal);
    let ok = false;
    for (let i = 0; i < planes.length && !ok; i++) {
      const v = clip(s.vel, planes[i]);
      if (planes.every((p, j) => j === i || dot(v, p) >= 0)) { s.vel = v; ok = true; }
    }
    if (!ok) {
      if (planes.length !== 2) { s.vel = v3(); return; }
      const d = norm(cross(planes[0], planes[1]));
      const k = dot(d, s.vel);
      s.vel = v3(d.x * k, d.y * k, d.z * k);
    }
    if (dot(s.vel, primal) <= 0) { s.vel = v3(); return; }
  }
}

function walkMove(w: World, s: PlayerState, dir: Vec3, wish: number): void {
  s.vel.y = 0;
  accelerate(s, dir, wish, ACCEL);
  s.vel.y = 0;
  if (Math.hypot(s.vel.x, s.vel.z) < 1) { s.vel.x = s.vel.z = 0; return; }

  const start = { ...s.pos }, v0 = { ...s.vel };
  slideMove(w, s);
  const downPos = { ...s.pos }, downVel = { ...s.vel };

  copy(s.pos, start);
  copy(s.vel, v0);
  const up = hullTrace(w, s, s.pos, mad(s.pos, v3(0, 1, 0), STEP + 0.03));
  if (!up.startSolid) copy(s.pos, up.end);
  slideMove(w, s);
  const dn = hullTrace(w, s, s.pos, mad(s.pos, v3(0, -1, 0), STEP + 0.03));
  if (!dn.startSolid) copy(s.pos, dn.end);

  const d1 = (downPos.x - start.x) ** 2 + (downPos.z - start.z) ** 2;
  const d2 = (s.pos.x - start.x) ** 2 + (s.pos.z - start.z) ** 2;
  if ((dn.frac < 1 && dn.normal.y < GROUND_NORMAL) || d1 > d2) {
    copy(s.pos, downPos);
    copy(s.vel, downVel);
  }
  s.vel.y = 0;

  // Stick to stairs and slopes when walking down.
  const st = hullTrace(w, s, mad(s.pos, v3(0, 1, 0), 2), mad(s.pos, v3(0, -1, 0), STEP));
  if (!st.startSolid && st.frac > 0 && st.frac < 1 && st.normal.y >= GROUND_NORMAL) copy(s.pos, st.end);
}

function categorize(w: World, s: PlayerState, ev?: StepEvents): void {
  if (s.vel.y > 140) { s.ground = false; return; }
  const t = hullTrace(w, s, s.pos, mad(s.pos, v3(0, -1, 0), 2));
  const on = t.frac < 1 && !t.startSolid && t.normal.y >= GROUND_NORMAL;
  if (on) {
    copy(s.pos, t.end);
    if (!s.ground) ev?.land?.(-s.vel.y);
    s.vel.y = 0;
  }
  s.ground = on;
}

function updateDuck(w: World, s: PlayerState, want: boolean): void {
  if (want === s.ducked) return;
  const lift = s.ground ? 0 : HULL_H - DUCK_H; // mid-air ducking pulls the legs up: crouch jumping
  if (want) {
    s.ducked = true;
    s.pos.y += lift;
    return;
  }
  for (const d of lift ? [lift, 0] : [0]) {
    const p = v3(s.pos.x, s.pos.y - d, s.pos.z);
    if (!hullTrace(w, s, p, p, false).startSolid) { s.ducked = false; copy(s.pos, p); return; }
  }
}

function stepWeapon(s: PlayerState, cmd: Cmd, ev?: StepEvents): void {
  // The same weapon in two slots counts as one, so "switching" between them does nothing.
  const want = s.loadout.indexOf(s.loadout[cmd.slot]);
  if (want !== s.slot && want >= 0) {
    s.slot = want;
    s.next = Math.max(0.45, s.cool[s.slot]);
    s.reload = s.spin = s.charge = s.heat = 0;
    s.zoom = false;
  }
  const w = weaponOf(s), i = s.slot;
  const fire = (cmd.buttons & BTN.FIRE) !== 0, alt = (cmd.buttons & BTN.ALT) !== 0;
  s.next = Math.max(0, s.next - TICK);
  for (let k = 0; k < 3; k++) s.cool[k] = Math.max(0, s.cool[k] - TICK);

  if (w.scope) {
    if (alt && !(s.prevButtons & BTN.ALT)) { s.zoom = !s.zoom; s.charge = 0; }
    s.charge = s.zoom && s.next <= 0 ? Math.min(1, s.charge + TICK / 3) : 0;
  }
  if (w.spinUp) s.spin = clamp(s.spin + (fire || alt ? TICK / w.spinUp : -TICK / 0.5), 0, 1);

  const loaded = w.kind === 'melee' || (w.clip ? s.clip[i] > 0 : s.ammo[i] > 0);
  if (fire && loaded && s.next <= 1e-6 && (!w.spinUp || s.spin >= 1)) {
    s.reload = 0; // a loaded weapon always fires: the shot interrupts the reload
    s.next = s.cool[i] = w.interval;
    if (w.kind !== 'melee') { if (w.clip) s.clip[i]--; else s.ammo[i]--; }
    ev?.fire?.({ weapon: w, charge: s.charge, zoom: s.zoom, ...shotAim(w, s, cmd.seq, cmd.yaw, cmd.pitch) });
    s.heat++;
    s.charge = 0;
    return;
  }

  // Automatic fire never lets the weapon settle; slow weapons settle between shots.
  if (s.next <= Math.max(0, w.interval - 0.16)) s.heat = cool(w, s.heat, TICK);
  if (!w.clip || s.clip[i] >= w.clip || s.ammo[i] <= 0) { s.reload = 0; return; }
  if (s.reload > 0) {
    s.reload -= TICK;
    if (s.reload <= 0) {
      const n = w.single ? 1 : Math.min(w.clip - s.clip[i], s.ammo[i]);
      s.clip[i] += n;
      s.ammo[i] -= n;
      s.reload = 0;
      if (w.single && s.clip[i] < w.clip && s.ammo[i] > 0) { s.reload = w.reload; ev?.reload?.(w); }
    }
  } else if (s.next <= 0 && (!fire || s.clip[i] === 0)) {
    s.reload = w.reloadFirst ?? w.reload;
    ev?.reload?.(w);
  }
}

export function moveSpeed(s: PlayerState): number {
  let v: number = HERO.speed;
  if (s.spin > 0) v = 110;
  if (s.zoom) v = 80;
  if (s.ducked && s.ground) v /= 3;
  return v;
}

export function stepPlayer(w: World, s: PlayerState, cmd: Cmd, ev?: StepEvents): void {
  const b = cmd.buttons;
  categorize(w, s, ev);

  const sin = Math.sin(cmd.yaw), cos = Math.cos(cmd.yaw);
  let f = (b & BTN.FWD ? 1 : 0) - (b & BTN.BACK ? 1 : 0);
  const r = (b & BTN.RIGHT ? 1 : 0) - (b & BTN.LEFT ? 1 : 0);
  const max = moveSpeed(s);
  if (f < 0) f *= 0.9;
  const wx = -sin * f + cos * r, wz = -cos * f - sin * r;
  const wl = Math.hypot(wx, wz);
  const dir = wl ? v3(wx / wl, 0, wz / wl) : v3();
  const wish = Math.min(wl, 1) * max;

  s.vel.y -= GRAVITY * TICK * 0.5;

  if (b & BTN.JUMP && !(s.prevButtons & BTN.JUMP) && s.spin <= 0 && s.ground) {
    // Speed cap applied on take-off, so bunny hopping keeps some speed but not all of it.
    const sp = Math.hypot(s.vel.x, s.vel.z), lim = HERO.speed * BHOP_CAP;
    if (sp > lim) { s.vel.x *= lim / sp; s.vel.z *= lim / sp; }
    s.ground = false;
    s.vel.y = JUMP_VEL - GRAVITY * TICK * 0.5;
    ev?.jump?.();
  }
  updateDuck(w, s, (b & BTN.DUCK) !== 0);

  if (s.ground) {
    s.vel.y = 0;
    const sp = Math.hypot(s.vel.x, s.vel.z);
    if (sp > 0.1) {
      const k = Math.max(0, sp - Math.max(sp, STOP_SPEED) * FRICTION * TICK) / sp;
      s.vel.x *= k;
      s.vel.z *= k;
    }
    walkMove(w, s, dir, wish);
  } else {
    accelerate(s, dir, wish, AIR_ACCEL, AIR_CAP);
    slideMove(w, s);
  }
  categorize(w, s, ev);
  s.vel.y = s.ground ? 0 : s.vel.y - GRAVITY * TICK * 0.5;
  for (const k of ['x', 'y', 'z'] as const) s.vel[k] = clamp(s.vel[k], -MAX_VEL, MAX_VEL);

  stepWeapon(s, cmd, ev);
  s.prevButtons = b;
}
