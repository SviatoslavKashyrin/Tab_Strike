import * as THREE from 'three/webgpu';
import { rayBox, SOLID, type World } from '../../shared/collision.ts';
import { DUCK_H, HULL_H, WEAPONS } from '../../shared/defs.ts';
import { angDelta, lerp, lerpV, type Vec3, v3 } from '../../shared/math.ts';
import { FLAG, type NetPlayer } from '../../shared/protocol.ts';
import { figureMat } from './materials.ts';
import { clips, newPuppet, skinGeo } from './kit.ts';
import { barrelGeo, MINIGUN, MUZZLE, weaponGeo } from './models.ts';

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
export function takeFigure(team: number, skin: number): Figure {
  const f = figures.pop() ?? new Figure();
  f.dress(team, skin);
  return f;
}
export function releaseFigure(f: Figure): void {
  f.root.removeFromParent();
  figures.push(f);
}

/** Kit units to hammer units. The helmet ends at the top of the collision hull. */
const SIZE = 42;
/** The kit's heads are huge; smaller ones match the head hitbox. */
const HEAD = 0.7;
const UP = new THREE.Vector3(0, 1, 0), RIGHT = new THREE.Vector3(1, 0, 0);
const A = new THREE.Vector3(), B = new THREE.Vector3(), D = new THREE.Vector3(), E = new THREE.Vector3(), G = new THREE.Vector3(), P = new THREE.Vector3();
const Q = new THREE.Quaternion(), R = new THREE.Quaternion(), W = new THREE.Quaternion();

/** Apply a rotation given in world space to a bone. */
function turn(b: THREE.Object3D, q: THREE.Quaternion): void {
  b.parent!.getWorldQuaternion(W);
  b.quaternion.premultiply(R.copy(W).invert().multiply(q).multiply(W));
  b.updateWorldMatrix(false, true);
}

interface Arm { upper: THREE.Object3D; lower: THREE.Object3D; palm: THREE.Object3D }
/** Two-bone reach: put the palm on the target with the elbow bent towards the pole. */
function reach(arm: Arm, target: THREE.Vector3, pole: THREE.Vector3): void {
  arm.upper.getWorldPosition(A);
  arm.lower.getWorldPosition(E);
  arm.palm.getWorldPosition(P);
  const l1 = A.distanceTo(E), l2 = E.distanceTo(P), to = D.copy(target).sub(A), d = THREE.MathUtils.clamp(to.length(), Math.abs(l1 - l2) + 0.1, l1 + l2 - 0.1);
  to.normalize();
  const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d), out = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  const elbow = G.copy(pole).addScaledVector(to, -pole.dot(to)).normalize().multiplyScalar(out).addScaledVector(to, along).normalize();
  turn(arm.upper, Q.setFromUnitVectors(E.sub(A).normalize(), elbow));
  arm.lower.getWorldPosition(E);
  arm.palm.getWorldPosition(P);
  turn(arm.lower, Q.setFromUnitVectors(P.sub(E).normalize(), B.copy(target).sub(E).normalize()));
}

export class Figure {
  root = new THREE.Group();
  private puppet: THREE.Group;
  private body: THREE.SkinnedMesh;
  private mixer: THREE.AnimationMixer;
  private act: Record<'Idle' | 'Run_Shoot' | 'Jump_Idle' | 'Duck' | 'Death', THREE.AnimationAction>;
  /** Holds the weapon in front of the chest, turned to where the player aims. */
  private aim = new THREE.Group();
  weapon: THREE.Mesh;
  private barrels = mesh(barrelGeo());
  private bones: Record<'Abdomen' | 'Torso' | 'Neck' | 'Head', THREE.Object3D>;
  private left: Arm;
  private right: Arm;
  /** Bones adjusted after the animation, with the pose the animation gave them. */
  private posed: { b: THREE.Object3D; q: THREE.Quaternion }[];
  private bodyYaw = 0;
  private crouch = 0;
  private air = 0;
  private run = 0;
  private kick = 0;
  private held = -1;
  private dead = false;
  team = 0;
  skin = 0;

  constructor() {
    const p = newPuppet(), bone = (n: string) => p.root.getObjectByName(n)!;
    this.puppet = p.root;
    this.body = p.body;
    p.root.scale.setScalar(SIZE);
    p.root.rotation.y = Math.PI; // the kit looks along +Z
    p.root.position.z = 5; // it leans forward: bring the head over the middle of the hitbox
    this.weapon = mesh(weaponGeo(0, 0));
    this.weapon.add(this.barrels);
    this.aim.add(this.weapon);
    this.root.add(p.root, this.aim);
    this.bones = { Abdomen: bone('Abdomen'), Torso: bone('Torso'), Neck: bone('Neck'), Head: bone('Head') };
    this.bones.Head.scale.setScalar(HEAD);
    this.left = { upper: bone('UpperArmL'), lower: bone('LowerArmL'), palm: bone('Middle1L') };
    this.right = { upper: bone('UpperArmR'), lower: bone('LowerArmR'), palm: bone('Middle1R') };
    this.posed = [this.bones.Abdomen, this.bones.Torso, this.bones.Head, this.left.upper, this.left.lower, this.right.upper, this.right.lower].map(b => ({ b, q: b.quaternion.clone() }));
    this.mixer = new THREE.AnimationMixer(p.root);
    this.act = Object.fromEntries(clips.map(c => [c.name, this.mixer.clipAction(c)])) as typeof this.act;
    this.act.Death.setLoop(THREE.LoopOnce, 1).clampWhenFinished = true;
  }

  dress(team: number, skin: number): void {
    this.team = team;
    this.skin = skin;
    this.body.geometry = skinGeo(skin, team);
    this.dead = false;
    this.held = -1;
    this.crouch = this.air = this.run = this.kick = 0;
    this.weapon.visible = true;
    this.mixer.stopAllAction();
    for (const [k, a] of Object.entries(this.act)) if (k !== 'Death') a.reset().play().setEffectiveWeight(k === 'Idle' ? 1 : 0);
    // The deepest moment of the crouch, held still.
    this.act.Duck.time = 0.8;
    this.act.Duck.timeScale = 0;
  }

  shoot(): void { this.kick = 1; }

  /** Advance the animation. Undo last frame's adjustments first: the mixer skips bones whose animation stands still. */
  private animate(dt: number): void {
    for (const p of this.posed) p.b.quaternion.copy(p.q);
    this.mixer.update(dt);
    for (const p of this.posed) p.q.copy(p.b.quaternion);
  }

  pose(p: NetPlayer, dt: number): void {
    const melee = WEAPONS[p.weapon].kind === 'melee';
    if (p.weapon !== this.held) {
      this.held = p.weapon;
      this.barrels.visible = p.weapon === MINIGUN;
      this.weapon.geometry = weaponGeo(p.weapon, this.team);
      // Toy hands are big, so the weapons are too.
      this.weapon.scale.setScalar(p.weapon === MINIGUN || p.weapon === 3 ? 1 : 1.35);
    }
    const ground = (p.flags & FLAG.GROUND) !== 0, duck = (p.flags & FLAG.DUCK) !== 0;
    const speed = Math.hypot(p.vel.x, p.vel.z), k = 1 - Math.exp(-14 * dt);
    this.crouch = lerp(this.crouch, duck ? 1 : 0, k);
    this.air = lerp(this.air, ground ? 0 : 1, k);
    this.run = lerp(this.run, Math.min(1, speed / 170), k);
    this.kick *= Math.exp(-14 * dt);

    // Legs face the direction of travel while the torso keeps aiming.
    let want = p.yaw, rev = 1;
    if (speed > 20) {
      const move = Math.atan2(-p.vel.x, -p.vel.z), d = angDelta(p.yaw, move);
      if (Math.abs(d) > 1.75) { rev = -1; want = p.yaw + angDelta(0, d + Math.PI); } else want = p.yaw + d;
    }
    this.bodyYaw += angDelta(this.bodyYaw, want) * Math.min(1, dt * 11);
    this.root.position.set(p.pos.x, p.pos.y, p.pos.z);
    this.root.rotation.y = this.bodyYaw;

    // Crouch-walking keeps some of the stride so the feet still move.
    const air = this.air * (1 - this.crouch), low = this.crouch * (1 - this.run * 0.35), run = this.run * (1 - air) * (1 - low);
    this.act.Jump_Idle.setEffectiveWeight(air);
    this.act.Duck.setEffectiveWeight(low * (1 - air));
    this.act.Run_Shoot.setEffectiveWeight(run);
    this.act.Idle.setEffectiveWeight(Math.max(0, 1 - air - low * (1 - air) - run));
    this.act.Run_Shoot.setEffectiveTimeScale(rev * Math.max(0.5, speed / 270));
    this.puppet.position.y = -0.5 * SIZE * air; // the jump clip lifts the body itself
    this.animate(dt);
    this.root.updateWorldMatrix(true, true);

    // Upper body: turn to the aim, lean with the pitch.
    const twist = angDelta(this.bodyYaw, p.yaw), side = P.copy(RIGHT).applyAxisAngle(UP, p.yaw).clone();
    turn(this.bones.Abdomen, Q.setFromAxisAngle(UP, twist * 0.5));
    turn(this.bones.Torso, Q.setFromAxisAngle(UP, twist * 0.5));
    turn(this.bones.Torso, Q.setFromAxisAngle(side, p.pitch * 0.3 + this.crouch * 0.35));
    turn(this.bones.Head, Q.setFromAxisAngle(side, p.pitch * 0.4 + this.crouch * 0.3));

    // The weapon hangs at the right shoulder; both hands reach for it.
    this.right.upper.getWorldPosition(A);
    this.left.upper.getWorldPosition(B);
    this.aim.position.copy(this.root.worldToLocal(A.add(B).multiplyScalar(0.5)));
    this.aim.rotation.set(p.pitch + this.kick * (melee ? -1.1 : 0.14), twist, 0, 'YXZ');
    const heavy = p.weapon === MINIGUN, launcher = p.weapon === 3;
    this.weapon.position.set(melee ? 8 : 5, heavy ? -10 : launcher ? -4 : -4.5, (melee ? -15 : heavy ? -10 : -13) + (melee ? 0 : this.kick * 2.4));
    if (p.flags & FLAG.SPIN) this.barrels.rotation.z += dt * 26;
    this.aim.updateWorldMatrix(false, true);
    const pole = new THREE.Vector3(1, -1.2, 0.4).applyAxisAngle(UP, p.yaw);
    reach(this.right, this.weapon.localToWorld(new THREE.Vector3(0, heavy ? 6 : -3, 1.5)), pole);
    if (!melee) {
      const twin = p.weapon === 14, len = MUZZLE[p.weapon];
      const at = twin ? new THREE.Vector3(-9, -3, 1.5) : len < 19 ? new THREE.Vector3(-1.5, -4, 0) : new THREE.Vector3(-1, heavy ? 2 : -2.5, -Math.min(10, len * 0.45));
      reach(this.left, this.weapon.localToWorld(at), pole.set(-1, -1.2, 0.4).applyAxisAngle(UP, p.yaw));
    }
  }

  /** Fall over; the weapon is dropped separately. */
  die(): void {
    this.dead = true;
    this.puppet.position.y = 0;
    this.weapon.visible = false;
    for (const [k, a] of Object.entries(this.act)) if (k !== 'Death') a.stop();
    this.act.Death.reset().setEffectiveWeight(1).play();
  }
  fall(dt: number): void { if (this.dead) this.animate(dt); }

  muzzle(): Vec3 {
    const v = new THREE.Vector3(0, 2, -MUZZLE[Math.max(0, this.held)]);
    this.root.updateWorldMatrix(true, true);
    this.weapon.localToWorld(v);
    return v3(v.x, v.y, v.z);
  }

  /** A loose copy of the weapon in the hands. */
  drop(): THREE.Mesh {
    this.root.updateWorldMatrix(true, true);
    const m = spare.pop() ?? mesh(this.weapon.geometry);
    m.geometry = this.weapon.geometry;
    this.weapon.matrixWorld.decompose(m.position, m.quaternion, m.scale);
    return m;
  }
}

interface Actor { fig: Figure; buf: { tick: number; p: NetPlayer }[]; now: NetPlayer | null }
interface Corpse { fig: Figure; v: THREE.Vector3; life: number }
interface Debris { m: THREE.Mesh; v: THREE.Vector3; w: THREE.Vector3; life: number }

/** Remote players: buffered snapshots replayed slightly in the past, which hides jitter. */
export class Actors {
  private map = new Map<number, Actor>();
  private debris: Debris[] = [];
  private corpses: Corpse[] = [];
  /** Which character a player chose; filled from the roster. */
  skins = new Map<number, number>();
  private scene: THREE.Scene;
  /** Solid ground for debris; changes with the map. */
  world!: World;
  constructor(scene: THREE.Scene) { this.scene = scene; }

  push(tick: number, players: NetPlayer[]): void {
    for (const p of players) {
      const team = p.flags & FLAG.TEAM ? 1 : 0, skin = this.skins.get(p.id) ?? 0;
      let a = this.map.get(p.id);
      if (a && (a.fig.team !== team || a.fig.skin !== skin)) { this.remove(p.id); a = undefined; }
      if (!a) {
        a = { fig: takeFigure(team, skin), buf: [], now: null };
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
    this.corpses = this.corpses.filter(c => {
      c.life -= dt;
      const p = c.fig.root.position;
      if (c.life <= 0) { releaseFigure(c.fig); return false; }
      c.fig.fall(dt);
      if (c.life < 0.7) { p.y -= 45 * dt; return true; } // sink into the ground at the end
      c.v.y -= 800 * dt;
      const t = this.world.trace(v3(p.x, p.y + 7, p.z), v3(p.x + c.v.x * dt, p.y + 7 + c.v.y * dt, p.z + c.v.z * dt), 5, 6, SOLID);
      if (!t.startSolid) p.set(t.end.x, t.end.y - 7, t.end.z);
      if (t.frac < 1) { const n = t.normal; c.v.addScaledVector(G.set(n.x, n.y, n.z), -c.v.dot(G)).multiplyScalar(Math.exp(-7 * dt)); }
      return true;
    });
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

  clear(): void { for (const d of [...this.debris, ...this.corpses]) d.life = 0; }

  /** Take over a posed figure: it falls where the push sends it, and its weapon flies off. */
  private topple(fig: Figure, push: Vec3): void {
    const r = () => Math.random() - 0.5, m = fig.drop();
    this.scene.add(m, fig.root);
    this.debris.push({ m, life: 4, v: new THREE.Vector3(push.x * 0.6 + r() * 160, 180 + Math.random() * 120, push.z * 0.6 + r() * 160), w: new THREE.Vector3(r() * 12, r() * 12, r() * 12) });
    fig.root.visible = true;
    fig.die();
    this.corpses.push({ fig, life: 4, v: new THREE.Vector3(push.x * 0.8, Math.max(60, Math.min(500, push.y)), push.z * 0.8) });
  }
  /** A remote player dies; the next snapshot dresses a new figure. */
  kill(id: number, push: Vec3): void {
    const a = this.map.get(id);
    if (!a?.now) return;
    this.topple(a.fig, push);
    this.map.delete(id);
  }
  /** The local player has no figure until now. */
  killSelf(p: NetPlayer, team: number, skin: number, push: Vec3): void {
    const f = takeFigure(team, skin);
    f.pose(p, 1);
    this.topple(f, push);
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
