import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { TEAM_COLOR } from './materials.ts';

type V = [number, number, number];

/** Collects coloured primitives and merges them into one vertex-coloured geometry. */
export class Sculpt {
  private list: THREE.BufferGeometry[] = [];

  add(g: THREE.BufferGeometry, color: number, p: V = [0, 0, 0], r: V = [0, 0, 0], s: V = [1, 1, 1]): this {
    const q = g.index ? g.toNonIndexed() : g;
    q.deleteAttribute('uv');
    q.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...p), new THREE.Quaternion().setFromEuler(new THREE.Euler(...r)), new THREE.Vector3(...s)));
    const n = q.attributes.position.count, c = new THREE.Color(color), a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
    q.setAttribute('color', new THREE.BufferAttribute(a, 3));
    this.list.push(q);
    return this;
  }
  box(color: number, p: V, size: V, r: V = [0, 0, 0], round = 0.18): this {
    return this.add(new RoundedBoxGeometry(...size, 2, Math.min(...size) * round), color, p, r);
  }
  ball(color: number, p: V, r: number, s: V = [1, 1, 1], rot: V = [0, 0, 0]): this {
    return this.add(new THREE.SphereGeometry(r, 18, 13), color, p, rot, s);
  }
  /** Cylinder along Z (barrels). */
  tube(color: number, p: V, r: number, l: number, r2 = r): this {
    return this.add(new THREE.CylinderGeometry(r2, r, l, 14), color, p, [-Math.PI / 2, 0, 0]);
  }
  cyl(color: number, p: V, r: number, h: number, r2 = r, rot: V = [0, 0, 0]): this {
    return this.add(new THREE.CylinderGeometry(r2, r, h, 16), color, p, rot);
  }
  limb(color: number, a: V, b: V, r: number, r2 = r): this {
    const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A), l = d.length();
    const g = new THREE.CylinderGeometry(r2, r, l, 12);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
    const m = A.add(B).multiplyScalar(0.5);
    return this.add(g, color, [m.x, m.y, m.z]).ball(color, a, r).ball(color, b, r2);
  }
  build(): THREE.BufferGeometry {
    const g = mergeGeometries(this.list);
    g.computeBoundingSphere();
    return g;
  }
}

const STEEL = 0x5b5f63, DARK = 0x33343a, WOOD = 0x9a6238, BRASS = 0xd8a640, LIGHT = 0xa7aaa8;

interface GunShape { len: number; r?: number; body?: number; wood?: number; body_len?: number; mag?: [number, number]; drum?: number; stock?: number; scope?: boolean; twin?: number; flare?: number; pump?: boolean }
/** Most guns are variations on one toy silhouette: receiver, barrel, grip and optional extras. */
function gun(s: Sculpt, g: GunShape): Sculpt {
  const body = g.body ?? STEEL, wood = g.wood ?? WOOD, bl = g.body_len ?? 14, r = g.r ?? 1.1;
  const front = -bl / 2 - 3;
  for (const x of g.twin ? [-g.twin, g.twin] : [0]) s.tube(DARK, [x, 2.4, front - g.len / 2], r, g.len, g.flare ?? r);
  s.box(body, [0, 2, -3], [3.2, 4.2, bl]).box(wood, [0, -2.4, 2], [2.2, 6, 3], [0.25, 0, 0]);
  if (g.mag) s.box(DARK, [0, -g.mag[1] / 2, -5], [1.9, g.mag[1], g.mag[0]], [-0.15, 0, 0]);
  if (g.drum) s.cyl(DARK, [0, -2.6, -6], g.drum, 3, g.drum, [Math.PI / 2, 0, 0]);
  if (g.stock) s.box(wood, [0, 0.6, bl / 2 - 3 + g.stock / 2], [2.2, 4.2, g.stock], [0.14, 0, 0]);
  if (g.pump) s.box(wood, [0, 0.4, front - g.len * 0.45], [3.4, 3, 7]);
  if (g.scope) s.tube(DARK, [0, 6.2, -4], 1.6, 13).tube(0x8fd0e8, [0, 6.2, -10.8], 1.7, 0.4);
  return s;
}
const bow = (s: Sculpt, color: number) => { for (const d of [-1, 1]) s.limb(color, [0, 1, -8], [0, 1 + d * 11, -5], 1.2, 0.9).limb(color, [0, 1 + d * 11, -5], [0, 1 + d * 16, 0], 0.9, 0.5).limb(0xf4eee0, [0, 1 + d * 16, 0], [0, 1, 3], 0.2); return s.tube(WOOD, [0, 1, -6], 0.4, 20); };
const GOLD = 0xffc62e, RAINBOW = [0xe0503b, 0xf0a840, 0x5da05a, 0x4a7ea6];

/** Weapons point along -Z with the grip near the origin. Sizes are hammer units. */
const weaponBuilders: ((s: Sculpt, team: number) => void)[] = [
  s => s.tube(STEEL, [-1.6, 2, -13], 1.7, 22).tube(STEEL, [1.6, 2, -13], 1.7, 22).tube(DARK, [-1.6, 2, -24.2], 1.2, 0.4).tube(DARK, [1.6, 2, -24.2], 1.2, 0.4)
    .box(WOOD, [0, 0.2, -13], [5, 3.2, 9]).box(LIGHT, [0, 1.6, 0], [4.6, 5, 7]).box(WOOD, [0, -2.4, 5], [3, 4.4, 9], [0.5, 0, 0]),
  s => s.box(STEEL, [0, 2, -4], [2.4, 3, 12]).tube(DARK, [0, 2.2, -10.4], 0.8, 1).box(WOOD, [0, -2.2, 1], [2.2, 6, 3.4], [0.25, 0, 0]).box(LIGHT, [0, 3.7, -4], [1, 0.6, 9]),
  s => s.cyl(0xd6b27a, [0, 11, -4], 1.1, 26, 2.3, [-0.3, 0, 0]).cyl(DARK, [0, 0, -0.5], 1.4, 8, 1.4, [-0.3, 0, 0]),
  (s, t) => s.tube(0x6f7452, [0, 4, -4], 4, 40).tube(TEAM_COLOR[t], [0, 4, -20], 4.4, 4).tube(DARK, [0, 4, -24.2], 3.4, 0.6).tube(0x6f7452, [0, 4, 18], 5.6, 6, 4)
    .box(WOOD, [0, -1.5, -8], [2.4, 6, 3]).box(DARK, [0, -1.5, 2], [2.4, 6, 3], [0.2, 0, 0]).box(STEEL, [-4.4, 6.5, -8], [1, 4, 5]),
  s => s.tube(STEEL, [0, 2.4, -16], 1.5, 28).tube(DARK, [0, 0, -14], 1.2, 22).box(WOOD, [0, 0, -13], [3.6, 3.4, 8]).box(DARK, [0, 1.6, 0], [3.4, 5, 10]).box(WOOD, [0, -1.6, 9], [2.8, 5, 12], [0.22, 0, 0]),
  s => s.cyl(WOOD, [0, 5, -2], 1.1, 24, 1.1, [-0.25, 0, 0]).box(LIGHT, [0, 20, -6], [8.5, 11, 1], [-0.25, 0, 0]).box(DARK, [0, -7, 1], [5, 1.8, 1.8]),
  (s, t) => {
    s.tube(TEAM_COLOR[t], [0, 0, 0], 6.2, 14).tube(LIGHT, [0, 0, 8], 4.8, 5)
      .cyl(0x6f7452, [0, -9, 2], 6.5, 9, 6.5, [0, 0, Math.PI / 2]).box(DARK, [0, 8, 1], [2, 2, 10]).box(DARK, [0, 6, -3], [2, 5, 2]);
  },
  (s, t) => s.ball(TEAM_COLOR[t], [0, 0, -3], 5.4, [1, 0.95, 1.1]),
  s => s.tube(STEEL, [0, 2, -24], 1.1, 36).tube(DARK, [0, 2, -43], 1.6, 4).box(WOOD, [0, 0.8, -8], [3, 3.6, 22]).box(WOOD, [0, -1.6, 10], [2.8, 5.6, 14], [0.2, 0, 0])
    .tube(DARK, [0, 6.2, -4], 1.7, 15).tube(DARK, [0, 6.2, -12], 2.5, 4).tube(0x8fd0e8, [0, 6.2, -14.1], 2, 0.3).box(BRASS, [2.4, 2.6, 2], [3, 1, 1]),
  s => s.box(STEEL, [0, 2, -5], [3, 4, 17]).tube(DARK, [0, 2.4, -16], 1.1, 7).box(DARK, [0, -4.4, -6], [2, 10, 3], [-0.15, 0, 0]).box(WOOD, [0, -2.4, 2], [2.2, 6, 3], [0.25, 0, 0]).box(DARK, [0, 1.6, 8], [1.6, 2, 9]),
  s => s.box(LIGHT, [0, 13, -4], [0.8, 20, 4.4], [-0.28, 0, 0], 0.4).cyl(WOOD, [0, 0, -0.5], 1.4, 8, 1.4, [-0.28, 0, 0]).box(BRASS, [0, 4, -1.6], [2.4, 1, 5], [-0.28, 0, 0]),
  s => gun(s, { len: 6, r: 1.3, body: GOLD, wood: 0xfff1d6, body_len: 13 }).box(GOLD, [0, 4.4, -4], [1.2, 1, 11]),
  s => s.box(GOLD, [0, 9, -3], [0.9, 14, 3.6], [-0.28, 0, 0], 0.4).cyl(0x6d2f25, [0, 0, -0.5], 1.4, 8, 1.4, [-0.28, 0, 0]).box(GOLD, [0, 3.4, -1.4], [5, 1.2, 2], [-0.28, 0, 0]),
  s => gun(s, { len: 9, r: 1.2, body: LIGHT, body_len: 8 }).cyl(DARK, [0, 2, -3], 2.6, 5, 2.6, [Math.PI / 2, 0, 0]),
  s => { for (const x of [-9, 0]) s.box(LIGHT, [x, 2, -4], [2.2, 3, 12]).tube(DARK, [x, 2.2, -10.6], 0.8, 1.4).box(DARK, [x, -2.2, 1], [2, 6, 3.2], [0.25, 0, 0]); },
  s => gun(s, { len: 4, r: 1.5, body: 0x8b8f92, wood: DARK, body_len: 15 }).box(DARK, [0, 4.5, -4], [1.4, 0.8, 13]),
  s => gun(s, { len: 3, body: DARK, wood: DARK, body_len: 12, mag: [2.4, 9] }),
  s => gun(s, { len: 5, body: DARK, wood: 0x4a4b52, body_len: 14, mag: [2.6, 11], stock: 7 }),
  s => gun(s, { len: 13, body: 0x5d6245, wood: 0x4a4b3c, body_len: 19, mag: [3.4, 10], stock: 10 }).box(DARK, [0, 5, -4], [1.4, 1.6, 9]),
  s => gun(s, { len: 17, r: 1.5, body: 0x4c5150, wood: DARK, body_len: 21, stock: 10 }).box(0x6f7452, [0, -3.6, -6], [7, 7, 7]).limb(DARK, [0, 0, -26], [-4, -7, -28], 0.6).limb(DARK, [0, 0, -26], [4, -7, -28], 0.6),
  s => gun(s, { len: 11, r: 1.4, body_len: 16, drum: 5, stock: 10 }).box(WOOD, [0, -1.4, -14], [2, 5, 2.4]),
  s => gun(s, { len: 15, body: WOOD, body_len: 20, mag: [3, 6], stock: 11 }),
  s => gun(s, { len: 20, r: 1.6, body: DARK, body_len: 14, stock: 11, pump: true }),
  s => gun(s, { len: 13, r: 1.7, body: DARK, wood: DARK, body_len: 18, drum: 5.4, stock: 9 }),
  s => gun(s, { len: 15, r: 1.6, flare: 4, body: BRASS, body_len: 10, stock: 8 }),
  s => { gun(s, { len: 24, r: 0.8, body: 0xe9e4d6, wood: DARK, body_len: 20, stock: 9, twin: 1.7 }); for (let i = 0; i < 5; i++) s.box(0x59d5e8, [0, 2.4, -16 - i * 4.4], [5.4, 3.4, 1.4]); },
  s => gun(s, { len: 19, body: 0x5d6245, wood: 0x4a4b3c, body_len: 21, mag: [3, 6], stock: 11, scope: true }),
  s => gun(s, { len: 32, r: 1.4, body: WOOD, body_len: 14, stock: 14 }).box(BRASS, [1.8, 4, 1], [1, 3, 3]),
  s => gun(s, { len: 12, r: 3, body: 0x6f7452, body_len: 9, stock: 9 }).cyl(DARK, [0, 1, -5], 4.6, 7, 4.6, [Math.PI / 2, 0, 0]),
  s => gun(s, { len: 11, r: 2, flare: 4, body: 0x7a5aa8, wood: DARK, body_len: 16, stock: 8 }).ball(0xd9a2ff, [0, 5.2, -4], 3),
  s => gun(s, { len: 6, body: WOOD, body_len: 24, stock: 8 }).limb(DARK, [0, 3, -17], [-13, 3, -11], 1).limb(DARK, [0, 3, -17], [13, 3, -11], 1).limb(0xf4eee0, [-13, 3, -11], [13, 3, -11], 0.2).tube(BRASS, [0, 4.6, -10], 0.5, 20),
  s => bow(s, GOLD).box(DARK, [0, -5, -5], [3, 8, 4]),
  s => { s.box(0x6d2f5a, [0, 3, -5], [13, 2, 16], [0.5, 0, 0]).box(0xfff1d6, [0, 4.4, -5.6], [12, 1.8, 14.6], [0.5, 0, 0]).box(BRASS, [0, 5.4, -6], [1, 1, 15], [0.5, 0, 0]).ball(0xff9a3a, [0, 13, -10], 3.2).ball(0xffe08a, [0, 14.6, -10], 1.9); },
  s => s.ball(0xf4f8fc, [0, 3, -3], 5).ball(0xdfeaf4, [1.5, 5, -4.5], 3),
  s => { gun(s, { len: 7, r: 2.2, flare: 1.4, body: 0xe9e4d6, wood: 0x4a7ea6, body_len: 18, stock: 7 }); for (let i = 0; i < 3; i++) s.box(0x8df06a, [0, 4.6, -1 - i * 4], [2.4, 1.4, 2.4]); },
  s => { s.tube(0x4a7ea6, [0, 4, -4], 3.6, 30); for (let i = 0; i < 4; i++) s.tube(RAINBOW[i], [0, 4, -17 + i * 8], 4, 3); s.box(DARK, [0, -1.5, 0], [2.4, 7, 3], [0.2, 0, 0]); },
  s => s.cyl(0xf0a840, [0, 7, -2.5], 1.2, 26, 1.2, [-0.28, 0, 0]).tube(0xe0503b, [0, 20, -6], 5.4, 16).tube(0xfff1d6, [0, 20, -14.6], 5.9, 2).tube(0xfff1d6, [0, 20, 2.6], 5.9, 2),
  s => bow(s, WOOD),
  s => gun(s, { len: 34, r: 1.6, body: 0x4c5150, wood: 0x5d6245, body_len: 22, mag: [4, 7], stock: 12, scope: true }).box(DARK, [0, 2.4, -48], [5, 3.4, 5]),
  s => gun(s, { len: 3, body: 0xc05a45, wood: DARK, body_len: 10, mag: [2.4, 12] }),
];

const cache = new Map<string, THREE.BufferGeometry>();
const memo = (k: string, f: () => THREE.BufferGeometry) => cache.get(k) ?? (cache.set(k, f()), cache.get(k)!);

export const weaponGeo = (id: number, team: number) => memo(`w${id}.${team}`, () => { const s = new Sculpt(); weaponBuilders[id](s, team); return s.build(); });

export const MINIGUN = 6;
/** The rotating part of the minigun, separate so the body and handle stay still. */
export const barrelGeo = () => memo('barrels', () => {
  const s = new Sculpt();
  for (let i = 0; i < 6; i++) { const a = (i / 6) * 6.283; s.tube(STEEL, [Math.cos(a) * 3, Math.sin(a) * 3, -21], 1.15, 30); }
  return s.tube(DARK, [0, 0, -12], 5, 3).tube(DARK, [0, 0, -33], 4.6, 2.4).build();
});

/** Distance from grip to muzzle. */
export const MUZZLE: number[] = [25, 11, 0, 25, 31, 0, 36, 0, 45, 20, 0,
  16, 0, 16, 12, 15, 12, 15, 26, 31, 22, 28, 30, 25, 23, 37, 33, 42, 20, 22, 21, 16, 12, 8, 19, 20, 0, 16, 51, 11];

/** Body proportions. */
const BODY = { hip: 32, shoulder: 55, w: 10.5, belly: 9, arm: 3.2, leg: 4.2, head: 7.6, skin: 0xdca27b };
const GLOVE = 0x55483c;

export interface BodyParts { torso: THREE.BufferGeometry; head: THREE.BufferGeometry; arms: THREE.BufferGeometry; thigh: THREE.BufferGeometry; shin: THREE.BufferGeometry; hip: number; shoulder: number; legX: number }

const bodies: BodyParts[] = [];
export function bodyParts(team: number): BodyParts {
  let b = bodies[team];
  if (b) return b;
  const h = BODY, T = TEAM_COLOR[team], D = new THREE.Color(T).multiplyScalar(0.55).getHex();
  const PANTS = 0x6d5c4c, BOOT = 0x3a2e28;
  const mid = (h.shoulder - h.hip) / 2;

  // Torso, origin at the hips.
  const torso = new Sculpt();
  torso.ball(T, [0, mid + 1, 0], h.w, [1, (mid + 6) / h.w, 0.72]).ball(T, [0, mid * 0.6, 0], h.belly, [1, 0.95, 0.86]);
  torso.cyl(BOOT, [0, 1.5, 0], h.belly * 0.95, 3.2, h.belly * 0.97).box(BRASS, [0, 1.5, -h.belly * 0.94], [4, 3, 1.4]);
  torso.box(D, [0, mid + 1, -7], [15, 13, 3.6]).box(0x6f7452, [0, mid, 9], [15, 15, 6]);
  for (const x of [-5, 0, 5]) torso.ball(0x6b7050, [x, 5, -9.4], 2, [1, 1.35, 1]);

  // Head, origin at the eyes.
  const head = new Sculpt(), r = h.head;
  head.ball(h.skin, [0, 0, 0], r, [0.92, 1.12, 1]).ball(h.skin, [0, -r * 0.62, -r * 0.35], r * 0.62, [1.12, 0.75, 0.95]).cyl(h.skin, [0, -r - 2, 1], r * 0.5, 7);
  head.ball(h.skin, [0, -1.4, -r - 0.4], 1.6, [0.8, 1.1, 1.2]);
  for (const x of [-1, 1]) {
    head.ball(0xfff8ec, [x * 2.7, 0.6, -r * 0.86], 1.75, [1, 1.15, 0.6]).ball(0x2b2320, [x * 2.6, 0.5, -r * 0.86 - 1], 0.75, [1, 1.1, 0.5]);
    head.box(0x4a3325, [x * 2.9, 3.1, -r * 0.93], [3.8, 1.1, 1.3], [0, 0, x * -0.22]).ball(h.skin, [x * r * 0.92, -0.4, 0.6], 1.7, [0.6, 1.1, 0.9]);
  }
  head.box(0x7a3b30, [0, -r * 0.62, -r * 0.93], [4, 0.9, 0.8]);
  head.add(new THREE.SphereGeometry(r * 1.28, 18, 9, 0, Math.PI * 2, 0, Math.PI / 2), 0x6f7452, [0, 4.4, 0.4], [0, 0, 0], [1, 0.8, 1.05]).cyl(0x5d6245, [0, 4.4, 0.2], r * 1.46, 1.3, r * 1.34).box(T, [0, 7.6, -r * 1.08], [5, 3.6, 2], [0.45, 0, 0]);

  // Arms, origin at shoulder height, already gripping a weapon held in front of the chest.
  const arms = new Sculpt(), sh = h.w + h.arm * 0.4, g = -h.w * 0.7 - 6;
  const sleeve = T, glove = GLOVE;
  const elbowR: V = [sh + 3, -10, -1], handR: V = [6, -9.5, g], elbowL: V = [-sh - 2, -10, g * 0.55], handL: V = [2.5, -9, g - 11];
  arms.ball(sleeve, [sh, 0, 0], h.arm * 1.35).ball(sleeve, [-sh, 0, 0], h.arm * 1.35);
  arms.limb(sleeve, [sh, 0, 0], elbowR, h.arm * 1.12, h.arm).limb(h.skin, elbowR, handR, h.arm * 0.92, h.arm * 0.75).ball(glove, handR, h.arm * 1.25);
  arms.limb(sleeve, [-sh, 0, 0], elbowL, h.arm * 1.12, h.arm).limb(h.skin, elbowL, handL, h.arm * 0.92, h.arm * 0.75).ball(glove, handL, h.arm * 1.25);

  const half = (h.hip - 3) / 2, legX = h.belly * 0.52;
  const thigh = new Sculpt().limb(PANTS, [0, 0, 0], [0, -half, 0], h.leg * 1.25, h.leg);
  const shin = new Sculpt().limb(PANTS, [0, 0, 0], [0, -half + 5, 0], h.leg, h.leg * 0.85).cyl(BOOT, [0, -half + 4.5, 0], h.leg * 1.12, 7, h.leg * 1.2).box(BOOT, [0, -half + 0.4, -2.4], [h.leg * 2.1, 5, h.leg * 2 + 6]);
  b = { torso: torso.build(), head: head.build(), arms: arms.build(), thigh: thigh.build(), shin: shin.build(), hip: h.hip, shoulder: h.shoulder, legX };
  bodies[team] = b;
  return b;
}

/** Where the weapon sits relative to the shoulder origin. */
export const holdPoint = (weapon: number): V => [6, weapon === MINIGUN ? -12 : -8, -BODY.w * 0.7 - 6];

/** First-person forearms. */
export const viewArms = (team: number, melee: boolean) => memo(`v${team}.${melee}`, () => {
  const h = BODY, sleeve = TEAM_COLOR[team], glove = GLOVE, r = Math.max(2.3, h.arm);
  const s = new Sculpt().limb(h.skin, [3, -8, 14], [0.4, -2.4, 2], r, r * 0.8).ball(glove, [0, -1.8, 1], r * 1.15).limb(sleeve, [5, -12, 24], [3, -8, 14], r * 1.35, r * 1.2);
  if (!melee) s.limb(h.skin, [-9, -9, 4], [-1.4, -1.8, -10], r, r * 0.8).ball(glove, [-1, -1.4, -11], r * 1.15).limb(sleeve, [-14, -14, 14], [-9, -9, 4], r * 1.35, r * 1.2);
  return s.build();
});

export const rocketGeo = (team: number) => memo(`r${team}`, () => new Sculpt().tube(0x6f7452, [0, 0, 0], 2, 13).add(new THREE.ConeGeometry(2.4, 6, 12), TEAM_COLOR[team], [0, 0, -9], [-Math.PI / 2, 0, 0])
  .box(DARK, [0, 0, 6], [8, 0.7, 4]).box(DARK, [0, 0, 6], [0.7, 8, 4]).build());

/** What flies out of each projectile weapon. */
export const projGeo = (look: string, team: number) => (look === 'rocket' ? rocketGeo(team) : memo(`p${look}`, () => {
  const s = new Sculpt();
  if (look === 'arrow') return s.tube(WOOD, [0, 0, 0], 0.5, 22).add(new THREE.ConeGeometry(1.4, 4, 8), LIGHT, [0, 0, -13], [-Math.PI / 2, 0, 0]).box(0xe0503b, [0, 0, 9], [4, 0.4, 5]).box(0xe0503b, [0, 0, 9], [0.4, 4, 5]).build();
  if (look === 'snow') return s.ball(0xf4f8fc, [0, 0, 0], 4.4).build();
  if (look === 'plasma') return s.ball(0x8df06a, [0, 0, 0], 2.4, [1, 1, 2.6]).build();
  if (look === 'orb') return s.ball(0xffb050, [0, 0, 0], 5).ball(0xd9a2ff, [0, 0, -2], 4).build();
  return s.ball(0x5d6245, [0, 0, 0], 4).box(BRASS, [0, 0, 0], [8.4, 1.6, 8.4]).build();
}));

export const medkitGeo = (big: boolean) => memo(`m${big}`, () => {
  const k = big ? 1.35 : 1;
  return new Sculpt().box(0xf4eee0, [0, 0, 0], [22 * k, 14 * k, 9 * k]).box(0x5da05a, [0, 0, -4.7 * k], [9 * k, 3 * k, 1]).box(0x5da05a, [0, 0, -4.7 * k], [3 * k, 9 * k, 1])
    .box(0x5da05a, [0, 0, 4.7 * k], [9 * k, 3 * k, 1]).box(0x5da05a, [0, 0, 4.7 * k], [3 * k, 9 * k, 1]).box(0xb08a55, [0, 8.2 * k, 0], [8 * k, 2.4, 2.4]).build();
});
export const ammoGeo = (big: boolean) => memo(`a${big}`, () => {
  const k = big ? 1.35 : 1, s = new Sculpt().box(0x77805a, [0, -1, 0], [20 * k, 12 * k, 12 * k]).box(BRASS, [0, -1, 0], [20.6 * k, 3, 12.6 * k]);
  for (const x of [-6, -2, 2, 6]) s.cyl(BRASS, [x * k, 6 * k, 0], 1.5 * k, 7 * k, 1.5 * k).ball(0xb5673c, [x * k, 9.6 * k, 0], 1.5 * k);
  return s.build();
});
