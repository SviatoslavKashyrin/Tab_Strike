import * as THREE from 'three/webgpu';
import { rayBox, SOLID, type World } from '../../shared/collision.ts';
import { DUCK_H, HERO, HULL_H, WEAPONS } from '../../shared/defs.ts';
import { angDelta, lerp, lerpV, type Vec3, v3 } from '../../shared/math.ts';
import { FLAG, type NetPlayer } from '../../shared/protocol.ts';
import { figureMat } from './materials.ts';
import { barrelGeo, bodyParts, holdPoint, MINIGUN, MUZZLE, weaponGeo } from './models.ts';

const mesh = (g: THREE.BufferGeometry) => {
  const m = new THREE.Mesh(g, figureMat);
  m.castShadow = m.receiveShadow = true;
  return m;
};

/**
 * Figures and debris are recycled. three.js keeps render state per mesh for as long as the shared material lives,
 * so creating new meshes for every spawn and death would leak.
 */
const figures: Figure[] = [], spare: THREE.Mesh[] = [];
export function takeFigure(team: number): Figure {
  const i = figures.findIndex(f => f.team === team);
  return i < 0 ? new Figure(team) : figures.splice(i, 1)[0];
}
export function releaseFigure(f: Figure): void {
  f.root.removeFromParent();
  figures.push(f);
}

export class Figure {
  root = new THREE.Group();
  private hips = new THREE.Group();
  private torso = new THREE.Group();
  private head: THREE.Mesh;
  private arms = new THREE.Group();
  weapon: THREE.Mesh;
  private barrels = mesh(barrelGeo());
  private legs: { hip: THREE.Group; knee: THREE.Group }[] = [];
  private phase = 0;
  private bodyYaw = 0;
  private crouch = 0;
  private air = 0;
  private kick = 0;
  private held = -1;
  team: number;
  private hipY: number;
  private thighLen: number;

  constructor(team: number) {
    this.team = team;
    const b = bodyParts(team);
    this.hipY = b.hip;
    this.thighLen = (b.hip - 3) / 2;
    this.root.add(this.hips);
    this.hips.add(this.torso);
    this.torso.add(mesh(b.torso));
    this.head = mesh(b.head);
    this.head.position.y = HERO.eye - b.hip;
    this.arms.position.y = b.shoulder - b.hip - 1;
    this.arms.add(mesh(b.arms));
    this.weapon = mesh(weaponGeo(0, team));
    this.weapon.add(this.barrels);
    this.arms.add(this.weapon);
    this.torso.add(this.head, this.arms);
    for (const s of [1, -1]) {
      const hip = new THREE.Group(), knee = new THREE.Group();
      hip.position.set(b.legX * s, 0, 0);
      knee.position.y = -this.thighLen;
      hip.add(mesh(b.thigh), knee);
      knee.add(mesh(b.shin));
      this.hips.add(hip);
      this.legs.push({ hip, knee });
    }
  }

  shoot(): void { this.kick = 1; }

  pose(p: NetPlayer, dt: number): void {
    if (p.weapon !== this.held) {
      this.held = p.weapon;
      this.barrels.visible = p.weapon === MINIGUN;
      this.weapon.position.set(...holdPoint(p.weapon));
      this.weapon.geometry = weaponGeo(p.weapon, this.team);
    }
    const ground = (p.flags & FLAG.GROUND) !== 0, duck = (p.flags & FLAG.DUCK) !== 0;
    const speed = Math.hypot(p.vel.x, p.vel.z), k = 1 - Math.exp(-14 * dt);
    this.crouch = lerp(this.crouch, duck ? 1 : 0, k);
    this.air = lerp(this.air, ground ? 0 : 1, k);
    this.kick *= Math.exp(-14 * dt);

    // Legs face the direction of travel while the torso keeps aiming.
    let want = p.yaw, rev = 1;
    if (speed > 20) {
      const move = Math.atan2(-p.vel.x, -p.vel.z), d = angDelta(p.yaw, move);
      if (Math.abs(d) > 1.75) { rev = -1; want = p.yaw + angDelta(0, d + Math.PI); } else want = p.yaw + d;
    }
    this.bodyYaw += angDelta(this.bodyYaw, want) * Math.min(1, dt * 11);
    const twist = angDelta(this.bodyYaw, p.yaw);
    this.root.position.set(p.pos.x, p.pos.y, p.pos.z);
    this.root.rotation.y = this.bodyYaw;

    this.phase += (speed / (24 + this.hipY * 0.95)) * dt * rev * (duck ? 1.7 : 1) * 2.1;
    const amp = Math.min(1, speed / 170) * (1 - this.air), s = Math.sin(this.phase);
    const drop = this.crouch * (HULL_H - DUCK_H) * (1 - this.air * 0.2);
    this.hips.position.y = this.hipY - drop + Math.abs(Math.cos(this.phase)) * 2.4 * amp;
    const bend = Math.acos(Math.max(0.1, 1 - drop / (this.thighLen * 2)));
    this.legs.forEach((l, i) => {
      const f = i ? -s : s, c = Math.cos(this.phase) * (i ? -1 : 1);
      l.hip.rotation.x = f * 0.85 * amp + bend + this.air * (i ? 0.75 : 0.25);
      l.knee.rotation.x = -(Math.max(0, c * rev) * 1.25 + 0.18) * amp - bend * 2 - this.air * (i ? 1.15 : 0.6);
    });
    this.torso.rotation.set(-0.12 * amp * rev - this.crouch * 0.18 + p.pitch * 0.25, twist, s * 0.05 * amp);
    this.head.rotation.x = p.pitch * 0.55 + this.crouch * 0.15;
    const melee = WEAPONS[p.weapon].kind === 'melee';
    this.arms.rotation.set(p.pitch * 0.75 + this.kick * (melee ? -1.1 : 0.16), Math.sin(this.phase) * 0.05 * amp, 0);
    this.arms.position.z = melee ? 0 : this.kick * 2.4;
    if (p.flags & FLAG.SPIN) this.barrels.rotation.z += dt * 26;
  }

  muzzle(): Vec3 {
    const v = new THREE.Vector3(0, 2, -MUZZLE[Math.max(0, this.held)]);
    this.root.updateWorldMatrix(true, true);
    this.weapon.localToWorld(v);
    return v3(v.x, v.y, v.z);
  }

  /** Detach every part so the toy figure falls to pieces. */
  shatter(): THREE.Mesh[] {
    this.root.updateWorldMatrix(true, true);
    const out: THREE.Mesh[] = [];
    this.root.traverse(o => { if (o instanceof THREE.Mesh && o.visible) out.push(o); });
    return out.map(o => {
      const m = spare.pop() ?? mesh(o.geometry);
      m.geometry = o.geometry;
      o.matrixWorld.decompose(m.position, m.quaternion, m.scale);
      return m;
    });
  }
}

interface Actor { fig: Figure; buf: { tick: number; p: NetPlayer }[]; now: NetPlayer | null }
interface Debris { m: THREE.Mesh; v: THREE.Vector3; w: THREE.Vector3; life: number }

/** Remote players: buffered snapshots replayed slightly in the past, which hides jitter. */
export class Actors {
  private map = new Map<number, Actor>();
  private debris: Debris[] = [];
  private scene: THREE.Scene;
  /** Solid ground for debris; changes with the map. */
  world!: World;
  constructor(scene: THREE.Scene) { this.scene = scene; }

  push(tick: number, players: NetPlayer[]): void {
    for (const p of players) {
      const team = p.flags & FLAG.TEAM ? 1 : 0;
      let a = this.map.get(p.id);
      if (a && a.fig.team !== team) { this.remove(p.id); a = undefined; }
      if (!a) {
        a = { fig: takeFigure(team), buf: [], now: null };
        a.fig.root.visible = false;
        this.scene.add(a.fig.root);
        this.map.set(p.id, a);
      }
      a.buf.push({ tick, p });
      if (a.buf.length > 40) a.buf.shift();
    }
  }

  private remove(id: number): void {
    const a = this.map.get(id);
    if (a) releaseFigure(a.fig);
    this.map.delete(id);
  }
  keep(ids: Set<number>): void { for (const id of [...this.map.keys()]) if (!ids.has(id)) this.remove(id); }
  get(id: number): Actor | undefined { return this.map.get(id); }
  /** Forget history so a respawned player does not slide across the map. */
  reset(id: number): void { const a = this.map.get(id); if (a) { a.buf = []; a.now = null; } }

  update(tick: number, dt: number): void {
    for (const a of this.map.values()) {
      const b = a.buf;
      while (b.length > 2 && b[1].tick <= tick) b.shift();
      a.now = null;
      if (b.length && tick >= b[0].tick - 4 && tick - b[b.length - 1].tick < 12) {
        const p = b[0], q = b[1] ?? p, t = q === p ? 0 : Math.min(1.25, Math.max(0, (tick - p.tick) / (q.tick - p.tick)));
        const far = Math.hypot(q.p.pos.x - p.p.pos.x, q.p.pos.z - p.p.pos.z) > 300;
        a.now = {
          ...(t < 0.5 ? p.p : q.p), pos: far ? q.p.pos : lerpV(p.p.pos, q.p.pos, t), vel: lerpV(p.p.vel, q.p.vel, t),
          yaw: p.p.yaw + angDelta(p.p.yaw, q.p.yaw) * t, pitch: lerp(p.p.pitch, q.p.pitch, t),
        };
        a.fig.pose(a.now, dt);
      }
      // A freshly spawned player blinks while protected.
      a.fig.root.visible = a.now !== null && !(a.now.flags & FLAG.SHIELD && performance.now() % 200 < 80);
    }
    this.debris = this.debris.filter(d => {
      d.life -= dt;
      if (d.life <= 0) { this.scene.remove(d.m); spare.push(d.m); return false; }
      d.v.y -= 800 * dt;
      const from = d.m.position, to = from.clone().addScaledVector(d.v, dt), t = this.world.trace(from, to, 3, 3, SOLID);
      if (t.frac < 1 && !t.startSolid) {
        const n = new THREE.Vector3(t.normal.x, t.normal.y, t.normal.z);
        d.v.addScaledVector(n, -1.45 * d.v.dot(n)).multiplyScalar(0.7);
        d.w.multiplyScalar(0.6);
        d.m.position.set(t.end.x, t.end.y, t.end.z);
      } else if (!t.startSolid) d.m.position.copy(to);
      const w = d.w.length();
      if (w > 0.05) d.m.rotateOnWorldAxis(d.w.clone().divideScalar(w), w * dt);
      if (d.life < 0.5) d.m.scale.setScalar(d.life * 2);
      return true;
    });
  }

  clear(): void { for (const d of this.debris) d.life = 0; }

  shatter(fig: Figure, push: Vec3): void {
    const r = () => Math.random() - 0.5;
    for (const m of fig.shatter()) {
      m.receiveShadow = false;
      this.scene.add(m);
      this.debris.push({ m, life: 4 + Math.random(), v: new THREE.Vector3(push.x * 0.7 + r() * 260, Math.max(120, push.y * 0.8) + Math.random() * 220, push.z * 0.7 + r() * 260), w: new THREE.Vector3(r() * 16, r() * 16, r() * 16) });
    }
  }

  /** Nearest visible player crossed by the segment. Cosmetic only: the server decides real hits. */
  hit(a: Vec3, b: Vec3, skipTeam: number, skipId = 0): { id: number; frac: number; p: NetPlayer; team: number } | null {
    let best: { id: number; frac: number; p: NetPlayer; team: number } | null = null;
    for (const [id, x] of this.map) {
      if (!x.now || id === skipId || x.fig.team === skipTeam) continue;
      const q = x.now.pos, h = x.now.flags & FLAG.DUCK ? DUCK_H : HULL_H;
      const f = rayBox(a, b, v3(q.x - 19, q.y, q.z - 19), v3(q.x + 19, q.y + h, q.z + 19));
      if (f < (best?.frac ?? 1)) best = { id, frac: f, p: x.now, team: x.fig.team };
    }
    return best;
  }
}
