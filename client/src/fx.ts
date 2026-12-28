import * as THREE from 'three/webgpu';
import { type Vec3 } from '../../shared/math.ts';
import type { WeaponDef } from '../../shared/defs.ts';
import { figureMat, glowMat, puffMat } from './materials.ts';
import { projGeo } from './models.ts';

interface Blob { p: THREE.Vector3; v: THREE.Vector3; life: number; max: number; size: number; grow: number; drag: number; grav: number; stretch?: THREE.Quaternion; len?: number }

const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), Sc = new THREE.Vector3(), FWD = new THREE.Vector3(0, 0, 1), C = new THREE.Color();
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const AHEAD = new THREE.Vector3(0, 0, -1), ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

/** Solid cartoon blobs that shrink away, so there is no transparency to sort. One draw call per pool. */
class Pool {
  mesh: THREE.InstancedMesh;
  private items: (Blob | null)[];
  private next = 0;
  constructor(scene: THREE.Scene, geo: THREE.BufferGeometry, mat: THREE.Material, n: number) {
    this.mesh = new THREE.InstancedMesh(geo, mat, n);
    this.mesh.frustumCulled = false;
    this.items = Array(n).fill(null);
    for (let i = 0; i < n; i++) { this.mesh.setMatrixAt(i, ZERO); this.mesh.setColorAt(i, C.set(0xffffff)); }
    scene.add(this.mesh);
  }
  add(b: Blob, color: number): void {
    const i = this.next;
    this.next = (i + 1) % this.items.length;
    this.items[i] = b;
    this.mesh.setColorAt(i, C.set(color));
    this.mesh.instanceColor!.needsUpdate = true;
  }
  update(dt: number): void {
    let dirty = false;
    this.items.forEach((b, i) => {
      if (!b) return;
      dirty = true;
      b.life -= dt;
      if (b.life <= 0) { this.items[i] = null; this.mesh.setMatrixAt(i, ZERO); return; }
      b.v.multiplyScalar(Math.exp(-b.drag * dt));
      b.v.y -= b.grav * dt;
      b.p.addScaledVector(b.v, dt);
      const t = 1 - b.life / b.max;
      const s = b.size * (1 + b.grow * t) * (b.stretch ? 1 : Math.min(1, t * 12) * Math.sqrt(1 - t));
      if (b.stretch) M.compose(b.p, b.stretch, Sc.set(s, s, b.len!));
      else M.compose(b.p, Q.identity(), Sc.setScalar(s));
      this.mesh.setMatrixAt(i, M);
    });
    if (dirty) this.mesh.instanceMatrix.needsUpdate = true;
  }
}

export interface RocketFx { id: number; owner: number; seq: number; w: WeaponDef; mesh: THREE.Mesh; v: THREE.Vector3; smoke: number; age: number; done: boolean }

export class Fx {
  private smoke: Pool;
  private glow: Pool;
  private tracers: Pool;
  private decals: THREE.InstancedMesh;
  private decalNext = 0;
  private flash: THREE.PointLight;
  rockets: RocketFx[] = [];
  private spare: THREE.Mesh[] = [];
  private scene: THREE.Scene;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    const ball = new THREE.IcosahedronGeometry(1, 2);
    this.smoke = new Pool(scene, ball, puffMat, 420);
    this.glow = new Pool(scene, new THREE.IcosahedronGeometry(1, 1), glowMat, 320);
    this.tracers = new Pool(scene, new THREE.BoxGeometry(1, 1, 1), glowMat, 160);
    this.decals = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 9), new THREE.MeshBasicNodeMaterial({ color: 0x2c211b, transparent: true, opacity: 0.55, polygonOffset: true, polygonOffsetFactor: -2, depthWrite: false }), 160);
    this.decals.frustumCulled = false;
    for (let i = 0; i < 160; i++) this.decals.setMatrixAt(i, ZERO);
    // One reusable light: adding lights at run time would recompile every shader.
    this.flash = new THREE.PointLight(0xffb060, 0, 520, 1.2);
    scene.add(this.decals, this.flash);
  }

  private puff(p: Vec3, color: number, size: number, life: number, vel: [number, number, number], grow = 0.8, drag = 3, grav = -30): void {
    this.smoke.add({ p: new THREE.Vector3(p.x, p.y, p.z), v: new THREE.Vector3(...vel), life, max: life, size, grow, drag, grav }, color);
  }
  private spark(p: Vec3, color: number, size: number, life: number, vel: [number, number, number], grav = 500, drag = 1): void {
    this.glow.add({ p: new THREE.Vector3(p.x, p.y, p.z), v: new THREE.Vector3(...vel), life, max: life, size, grow: 0, drag, grav }, color);
  }

  decal(p: Vec3, n: Vec3, r: number): void {
    Q.setFromUnitVectors(FWD, new THREE.Vector3(n.x, n.y, n.z));
    M.compose(new THREE.Vector3(p.x + n.x * 0.4, p.y + n.y * 0.4, p.z + n.z * 0.4), Q, Sc.setScalar(r));
    this.decals.setMatrixAt(this.decalNext, M);
    this.decalNext = (this.decalNext + 1) % 160;
    this.decals.instanceMatrix.needsUpdate = true;
  }

  /** New map: old bullet holes would float in the air. */
  clear(): void {
    for (const r of [...this.rockets]) this.removeRocket(r);
    for (let i = 0; i < 160; i++) this.decals.setMatrixAt(i, ZERO);
    this.decals.instanceMatrix.needsUpdate = true;
  }

  tracer(a: Vec3, b: Vec3, color: number, width = 0.5): void {
    const A = new THREE.Vector3(a.x, a.y, a.z), d = new THREE.Vector3(b.x, b.y, b.z).sub(A), l = d.length();
    if (l < 40) return;
    d.divideScalar(l);
    const len = Math.min(l * 0.6, 260), speed = 9000, life = Math.max(0.03, (l - len) / speed);
    this.tracers.add({ p: A.addScaledVector(d, len / 2), v: d.clone().multiplyScalar(speed), life, max: life, size: width, grow: 0, drag: 0, grav: 0, stretch: new THREE.Quaternion().setFromUnitVectors(FWD, d), len }, color);
  }

  /** A thick lingering beam for rifle shots. */
  beam(a: Vec3, b: Vec3, color: number): void {
    const A = new THREE.Vector3(a.x, a.y, a.z), d = new THREE.Vector3(b.x, b.y, b.z).sub(A), len = d.length();
    this.tracers.add({ p: A.addScaledVector(d, 0.5), v: new THREE.Vector3(), life: 0.14, max: 0.14, size: 0.9, grow: -0.9, drag: 0, grav: 0, stretch: new THREE.Quaternion().setFromUnitVectors(FWD, d.normalize()), len }, color);
  }

  impact(p: Vec3, n: Vec3): void {
    this.decal(p, n, rand(1.6, 2.4));
    for (let i = 0; i < 2; i++) this.puff(p, 0xd8c2a0, rand(1.5, 3), rand(0.25, 0.45), [n.x * 60 + rand(-25, 25), n.y * 60 + rand(-10, 40), n.z * 60 + rand(-25, 25)]);
    this.spark(p, 0xffc070, 0.7, 0.16, [n.x * 160 + rand(-90, 90), n.y * 160 + rand(-90, 90), n.z * 160 + rand(-90, 90)]);
  }

  /** Stuffing instead of blood. */
  hit(p: Vec3, color: number, n = 4): void {
    for (let i = 0; i < n; i++) this.puff(p, i % 2 ? color : 0xfff1d6, rand(1.4, 2.8), rand(0.3, 0.5), [rand(-90, 90), rand(-10, 120), rand(-90, 90)], 0, 1.5, 380);
  }

  muzzle(p: Vec3, dir: Vec3, k: number): void {
    for (let i = 0; i < 4; i++) this.spark({ x: p.x + dir.x * i * k, y: p.y + dir.y * i * k, z: p.z + dir.z * i * k }, i < 2 ? 0xfff0b8 : 0xffab4a, k * (1 - i * 0.18), 0.055, [0, 0, 0], 0);
    this.light(p, k * 70);
  }
  private light(p: Vec3, power: number): void {
    this.flash.position.set(p.x, p.y, p.z);
    this.flash.intensity = Math.max(this.flash.intensity, power * 5);
  }

  /** An arrow, snowball or plasma bolt reaching its target. */
  splat(p: Vec3, look: string): void {
    const c = look === 'snow' ? 0xf4f8fc : look === 'plasma' ? 0x8df06a : 0xd8c2a0;
    for (let i = 0; i < 6; i++) this.puff(p, c, rand(1.5, 3), rand(0.25, 0.5), [rand(-110, 110), rand(0, 140), rand(-110, 110)], 0, 2, 400);
  }

  explosion(p: Vec3): void {
    for (let i = 0; i < 16; i++) {
      const a = Math.random() * 6.283, u = rand(-0.4, 1), s = Math.sqrt(1 - u * u), v = rand(150, 420);
      this.spark(p, i % 3 ? 0xff9a3a : 0xffe08a, rand(9, 20), rand(0.12, 0.26), [Math.cos(a) * s * v, u * v, Math.sin(a) * s * v], 0, 6);
    }
    for (let i = 0; i < 18; i++) {
      const a = Math.random() * 6.283, u = rand(-0.2, 1), s = Math.sqrt(1 - u * u), v = rand(90, 330);
      this.puff(p, [0x6b5d54, 0x8d7c6e, 0xc9b295][i % 3], rand(9, 19), rand(0.5, 1), [Math.cos(a) * s * v, u * v, Math.sin(a) * s * v], 0.7, 4, -60);
    }
    for (let i = 0; i < 12; i++) this.spark(p, 0xffcf70, rand(1, 1.9), rand(0.35, 0.7), [rand(-420, 420), rand(80, 520), rand(-420, 420)], 900, 0.6);
    this.light({ x: p.x, y: p.y + 20, z: p.z }, 1400);
  }

  confetti(p: Vec3, color: number): void {
    for (let i = 0; i < 40; i++) this.puff(p, i % 3 ? color : 0xfff1d6, rand(1.5, 3.4), rand(1, 2), [rand(-220, 220), rand(200, 520), rand(-220, 220)], 0, 0.8, 500);
  }

  rocket(w: WeaponDef, id: number, owner: number, seq: number, team: number, o: Vec3, v: Vec3, visualFrom?: Vec3): RocketFx {
    const mesh = this.spare.pop() ?? new THREE.Mesh(projGeo(w.proj!.look, team), figureMat);
    mesh.geometry = projGeo(w.proj!.look, team);
    mesh.visible = true;
    mesh.position.set(o.x, o.y, o.z);
    if (visualFrom) mesh.position.set(visualFrom.x, visualFrom.y, visualFrom.z);
    const vel = new THREE.Vector3(v.x, v.y, v.z);
    if (visualFrom) vel.add(new THREE.Vector3(o.x, o.y, o.z).sub(mesh.position)).setLength(w.proj!.speed);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), vel.clone().normalize());
    this.scene.add(mesh);
    const r: RocketFx = { w, id, owner, seq, mesh, v: vel, smoke: 0, age: 0, done: false };
    this.rockets.push(r);
    return r;
  }
  removeRocket(r: RocketFx): void {
    this.scene.remove(r.mesh);
    if (this.rockets.includes(r)) this.spare.push(r.mesh);
    this.rockets = this.rockets.filter(x => x !== r);
  }

  update(dt: number, hitTest: (a: Vec3, b: Vec3, r: RocketFx) => Vec3 | null, onLocalHit: (r: RocketFx, at: Vec3) => void): void {
    this.flash.intensity *= Math.exp(-16 * dt);
    for (const r of [...this.rockets]) {
      r.age += dt;
      if (r.age > 6.5) { this.removeRocket(r); continue; }
      if (r.done) continue;
      const a = r.mesh.position.clone(), b = a.clone().addScaledVector(r.v, dt), at = hitTest(a, b, r);
      if (at) { r.done = true; r.mesh.visible = false; onLocalHit(r, at); continue; }
      r.mesh.position.copy(b);
      const p = r.w.proj!;
      if (p.grav) { r.v.y -= p.grav * dt; r.mesh.quaternion.setFromUnitVectors(AHEAD, r.v.clone().normalize()); }
      r.mesh.rotateZ(dt * 9);
      if (!p.radius) continue; // only explosives trail smoke
      for (r.smoke += dt; r.smoke > 0.014; r.smoke -= 0.014) {
        const back = b.clone().addScaledVector(r.v, -0.012);
        this.puff(back, 0xcfc4b4, rand(2.4, 4), rand(0.35, 0.6), [rand(-14, 14), rand(-8, 20), rand(-14, 14)], 1);
        this.spark(back, 0xffb050, 2.6, 0.05, [0, 0, 0], 0);
      }
    }
    this.smoke.update(dt);
    this.glow.update(dt);
    this.tracers.update(dt);
  }
}
