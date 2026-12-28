import { shotMask } from '../shared/collision.ts';
import { kickAt } from '../shared/recoil.ts';
import { BTN, TICK, WEAPONS } from '../shared/defs.ts';
import { angDelta, clamp, dist, lerp, mad, pitchTo, sub, type Vec3, v3, yawTo } from '../shared/math.ts';
import { type Cmd, eyeH, eyePos, weaponOf } from '../shared/movement.ts';
import type { Game, Player } from './game.ts';

/** Bots produce the same commands as a human client and get no information through walls. */
export class Bot {
  private seq: number;
  private yaw = 0;
  private pitch = 0;
  private path: { pos: Vec3; jump: boolean }[] = [];
  private repath = 0;
  private goal: Vec3 | null = null;
  private target = 0;
  private seen = 0;
  private lastSeen = -99;
  private strafe = 1;
  private strafeAt = 0;
  private stuck = 0;
  private lastPos = v3();
  private noise = Math.random() * 100;
  private skill = 0.55 + Math.random() * 0.45;
  private id: number;

  constructor(id: number) { this.id = id; this.seq = id * 100000; }

  reset(yaw: number): void {
    this.yaw = yaw;
    this.pitch = 0;
    this.path = [];
    this.goal = null;
    this.repath = this.target = this.stuck = 0;
    this.noise = Math.random() * 100;
  }

  /** Being hit reveals the attacker, provided they are actually visible. */
  alert(by: number): void { if (!this.target) this.target = by; }

  private canSee(g: Game, p: Player, e: Player): boolean {
    const eye = eyePos(p.state), q = e.state.pos;
    const head = v3(q.x, q.y + eyeH(e.state.ducked), q.z), body = v3(q.x, q.y + 35, q.z);
    return g.map.world.ray(eye, head, shotMask(p.team)).frac === 1 || g.map.world.ray(eye, body, shotMask(p.team)).frac === 1;
  }

  private look(g: Game, p: Player): Player | null {
    const now = g.time, cur = g.players.get(this.target);
    if ((g.tick + this.id) % 9 === 0 || !cur?.alive) {
      let best: Player | null = null, bd = WEAPONS[p.state.loadout[0]].scope ? 4000 : 2000;
      for (const e of g.players.values()) {
        if (!e.alive || !g.foe(p, e)) continue;
        const d = dist(e.state.pos, p.state.pos) * (e.id === this.target ? 0.7 : 1);
        const off = Math.abs(angDelta(this.yaw, yawTo(sub(e.state.pos, p.state.pos))));
        if (d >= bd || (off > 1.2 && d > 350 && e.id !== this.target) || !this.canSee(g, p, e)) continue;
        bd = d;
        best = e;
      }
      if (best) {
        if (best.id !== this.target || now - this.lastSeen > 1.5) this.seen = now;
        this.target = best.id;
        this.lastSeen = now;
      } else if (now - this.lastSeen > 0.4) this.target = 0;
    }
    const e = g.players.get(this.target);
    return e?.alive && now - this.lastSeen < 0.4 ? e : null;
  }

  private pickGoal(g: Game, p: Player): Vec3 {
    if (p.health < g.maxHp(p) * 0.4) {
      let best: Vec3 | null = null, bd = 1300;
      g.map.pickups.forEach((k, i) => {
        const d = dist(k.pos, p.state.pos);
        if (k.kind === 'health' && !g.pickupAt[i] && d < bd) { bd = d; best = k.pos; }
      });
      if (best) return best;
    }
    if (g.mode.kind !== 'koth') {
      // No objective: head for the general area of some enemy, preferably a close one.
      const foes = [...g.players.values()].filter(e => e.alive && g.foe(p, e)).sort((a, b) => dist(a.state.pos, p.state.pos) - dist(b.state.pos, p.state.pos));
      const e = foes[Math.floor(Math.random() ** 2 * foes.length)], r = weaponOf(p.state).kind === 'melee' ? 80 : 350;
      return e ? v3(e.state.pos.x + (Math.random() - 0.5) * r, e.state.pos.y, e.state.pos.z + (Math.random() - 0.5) * r) : v3();
    }
    if (WEAPONS[p.state.loadout[0]].scope) {
      const list = g.map.perches[p.team as 0 | 1];
      return list[Math.floor(this.noise) % list.length];
    }
    const a = Math.random() * 6.28, r = Math.random() * 150;
    return v3(Math.cos(a) * r, g.map.point.mins.y + 6, Math.sin(a) * r);
  }

  think(g: Game, p: Player): Cmd {
    const s = p.state, now = g.time;
    let buttons = 0;
    const enemy = this.look(g, p);

    // --- navigation
    if (now > this.repath && g.pathBudget > 0) {
      g.pathBudget--;
      const hurt = p.health < g.maxHp(p) * 0.4;
      if (!this.goal || hurt || dist(this.goal, s.pos) < 90) this.goal = this.pickGoal(g, p);
      if (s.ground) this.path = g.nav.path(s.pos, this.goal, this.noise);
      this.repath = now + (this.path.length ? 2.5 + Math.random() * 2 : 0.5);
    }
    while (this.path.length && Math.hypot(this.path[0].pos.x - s.pos.x, this.path[0].pos.z - s.pos.z) < 26) this.path.shift();
    let mx = 0, mz = 0;
    const node = this.path[0];
    if (node) {
      mx = node.pos.x - s.pos.x;
      mz = node.pos.z - s.pos.z;
      const l = Math.hypot(mx, mz) || 1;
      mx /= l; mz /= l;
      if (node.jump && l < 80 && s.ground && node.pos.y > s.pos.y + 16) buttons |= BTN.JUMP;
    }
    if (g.tick % 33 === 0) {
      this.stuck = node && dist(this.lastPos, s.pos) < 25 ? this.stuck + 1 : 0;
      this.lastPos = { ...s.pos };
      if (this.stuck > 2) { this.repath = 0; this.noise = Math.random() * 100; }
    }
    if (this.stuck > 0 && s.ground && g.tick % 20 === 0) buttons |= BTN.JUMP;
    const jumpHeld = (s.prevButtons & BTN.JUMP) !== 0;
    if (!s.ground && node?.jump) buttons |= BTN.DUCK;

    // --- fighting
    const w = weaponOf(s), sniper = !!w.scope;
    const empty = w.kind !== 'melee' && !s.clip[s.slot] && !s.ammo[s.slot];
    const slot = empty ? (s.loadout[0] === s.loadout[1] ? 2 : (s.slot + 1) % 3) : s.slot === 2 && s.ammo[0] > 0 ? 0 : s.slot;
    let wantYaw = node ? yawTo(v3(mx, 0, mz)) : this.yaw + Math.sin(now + this.noise) * 0.02, wantPitch = 0, turn = 6;
    if (enemy) {
      const d = dist(enemy.state.pos, s.pos), eye = eyePos(s), ep = enemy.state.pos;
      let aim = v3(ep.x, ep.y + ((w.scope && this.skill > 0.75) || g.mode.headOnly ? eyeH(enemy.state.ducked) : 46), ep.z);
      if (w.kind === 'rocket') {
        aim = mad(aim, enemy.state.vel, Math.min(0.7, d / w.proj!.speed) * this.skill);
        if (enemy.state.ground && d > 150 && w.proj!.radius) aim.y = ep.y + 6;
        aim.y += 0.5 * w.proj!.grav * (d / w.proj!.speed) ** 2;
      } else aim = mad(aim, enemy.state.vel, 0.03);
      const dir = sub(aim, eye), err = lerp(0.075, 0.018, this.skill);
      wantYaw = yawTo(dir) + Math.sin(now * 2.3 + this.noise) * err;
      wantPitch = pitchTo(dir) + Math.sin(now * 1.9 + this.noise * 2) * err * 0.6;
      turn = 7 + this.skill * 6;
      // Pull against the recoil; better bots do it more fully.
      const kick = kickAt(w, s.heat);
      wantYaw += kick.x * this.skill;
      wantPitch -= kick.y * lerp(0.5, 0.95, this.skill);

      const off = Math.hypot(angDelta(this.yaw, wantYaw), this.pitch - wantPitch);
      const ready = now - this.seen > lerp(0.5, 0.22, this.skill);
      if (w.spinUp) buttons |= BTN.ALT;
      if (w.scope && !s.zoom && d > 500 && s.next <= 0 && !(s.prevButtons & BTN.ALT)) buttons |= BTN.ALT;
      const reach = w.kind === 'melee' ? 90 : w.proj?.grav ? 1500 : w.pellets > 4 ? 900 : 4000;
      if (ready && d < reach && off < (w.scope ? 0.03 : 0.14) && (!w.scope || !s.zoom || s.charge > 0.12 + (1 - this.skill) * 0.4)) buttons |= BTN.FIRE;

      // Dodge while fighting; snipers hold still, the rest keep pushing towards their goal.
      if (now > this.strafeAt) { this.strafe = Math.random() < 0.5 ? -1 : 1; this.strafeAt = now + 0.4 + Math.random() * 0.8; }
      if (sniper && d > 500) {
        mx = mz = 0;
        this.stuck = 0; // standing still on purpose: no unstick jumps while aiming
      }
      else if (d < 900) {
        const nx = (ep.x - s.pos.x) / d, nz = (ep.z - s.pos.z) / d, k = node && d > 350 ? 0.7 : 1.3;
        const close = w.id === 0 || w.kind === 'melee' ? 0.7 : w.kind === 'rocket' && d < 250 ? -0.6 : 0;
        const tx = mx + -nz * this.strafe * k + nx * close, tz = mz + nx * this.strafe * k + nz * close;
        // Do not strafe off ledges.
        const probe = v3(s.pos.x + tx * 40, s.pos.y + 20, s.pos.z + tz * 40);
        if (!s.ground || g.map.world.ray(probe, mad(probe, v3(0, -1, 0), 90), 1).frac < 1) { mx = tx; mz = tz; }
      }
      if (w.id === 0 && s.ground && Math.random() < 0.01) buttons |= BTN.JUMP;
    } else if (w.scope && s.zoom && this.path.length > 1 && !(s.prevButtons & BTN.ALT)) buttons |= BTN.ALT;
    else if (sniper && !node) wantYaw = yawTo(sub(v3(), s.pos)) + Math.sin(now * 0.6 + this.noise) * 0.5;
    if (jumpHeld) buttons &= ~BTN.JUMP;

    const k = Math.min(1, turn * TICK);
    this.yaw += angDelta(this.yaw, wantYaw) * k;
    this.yaw = angDelta(0, this.yaw);
    this.pitch = clamp(this.pitch + (wantPitch - this.pitch) * k, -1.5, 1.5);

    const fwd = -Math.sin(this.yaw) * mx - Math.cos(this.yaw) * mz, right = Math.cos(this.yaw) * mx - Math.sin(this.yaw) * mz;
    if (fwd > 0.35) buttons |= BTN.FWD;
    if (fwd < -0.35) buttons |= BTN.BACK;
    if (right > 0.35) buttons |= BTN.RIGHT;
    if (right < -0.35) buttons |= BTN.LEFT;
    return { seq: ++this.seq, buttons, yaw: this.yaw, pitch: this.pitch, slot, viewTick: g.tick };
  }
}
