import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { WEAPONS } from '../../shared/defs.ts';
import { type Grip, handGeo, kitGeo } from './kit.ts';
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
  /** Add a ready model, keeping its own colours. */
  put(g: THREE.BufferGeometry, m: THREE.Matrix4): this {
    const q = g.toNonIndexed();
    for (const k of Object.keys(q.attributes)) if (!['position', 'normal', 'color'].includes(k)) q.deleteAttribute(k);
    this.list.push(q.applyMatrix4(m));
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

/** Weapons the kit has no model for. They point along -Z with the grip near the origin. Sizes are hammer units. */
const weaponBuilders: Record<number, (s: Sculpt, team: number) => void> = {
  2: s => s.cyl(0xd6b27a, [0, 11, -4], 1.1, 26, 2.3, [-0.3, 0, 0]).cyl(DARK, [0, 0, -0.5], 1.4, 8, 1.4, [-0.3, 0, 0]),
  6: (s, t) => {
    s.tube(TEAM_COLOR[t], [0, 0, 0], 6.2, 14).tube(LIGHT, [0, 0, 8], 4.8, 5)
      .cyl(0x6f7452, [0, -9, 2], 6.5, 9, 6.5, [0, 0, Math.PI / 2]).box(DARK, [0, 8, 1], [2, 2, 10]).box(DARK, [0, 6, -3], [2, 5, 2]);
  },
  7: s => s.ball(DARK, [0, -2, 0], 0.05), // fists: only the character's own hand shows
  16: s => gun(s, { len: 3, body: DARK, wood: DARK, body_len: 12, mag: [2.4, 9] }),
  17: s => gun(s, { len: 5, body: DARK, wood: 0x4a4b52, body_len: 14, mag: [2.6, 11], stock: 7 }),
  19: s => gun(s, { len: 17, r: 1.5, body: 0x4c5150, wood: DARK, body_len: 21, stock: 10 }).box(0x6f7452, [0, -3.6, -6], [7, 7, 7]).limb(DARK, [0, 0, -26], [-4, -7, -28], 0.6).limb(DARK, [0, 0, -26], [4, -7, -28], 0.6),
  20: s => gun(s, { len: 11, r: 1.4, body_len: 16, drum: 5, stock: 10 }).box(WOOD, [0, -1.4, -14], [2, 5, 2.4]),
  21: s => gun(s, { len: 15, body: WOOD, body_len: 20, mag: [3, 6], stock: 11 }),
  22: s => gun(s, { len: 20, r: 1.6, body: DARK, body_len: 14, stock: 11, pump: true }),
  23: s => gun(s, { len: 13, r: 1.7, body: DARK, wood: DARK, body_len: 18, drum: 5.4, stock: 9 }),
  24: s => gun(s, { len: 15, r: 1.6, flare: 4, body: BRASS, body_len: 10, stock: 8 }),
  25: s => { gun(s, { len: 24, r: 0.8, body: 0xe9e4d6, wood: DARK, body_len: 20, stock: 9, twin: 1.7 }); for (let i = 0; i < 5; i++) s.box(0x59d5e8, [0, 2.4, -16 - i * 4.4], [5.4, 3.4, 1.4]); },
  26: s => gun(s, { len: 19, body: 0x5d6245, wood: 0x4a4b3c, body_len: 21, mag: [3, 6], stock: 11, scope: true }),
  27: s => gun(s, { len: 32, r: 1.4, body: WOOD, body_len: 14, stock: 14 }).box(BRASS, [1.8, 4, 1], [1, 3, 3]),
  29: s => gun(s, { len: 11, r: 2, flare: 4, body: 0x7a5aa8, wood: DARK, body_len: 16, stock: 8 }).ball(0xd9a2ff, [0, 5.2, -4], 3),
  30: s => gun(s, { len: 6, body: WOOD, body_len: 24, stock: 8 }).limb(DARK, [0, 3, -17], [-13, 3, -11], 1).limb(DARK, [0, 3, -17], [13, 3, -11], 1).limb(0xf4eee0, [-13, 3, -11], [13, 3, -11], 0.2).tube(BRASS, [0, 4.6, -10], 0.5, 20),
  31: s => bow(s, GOLD).box(DARK, [0, -5, -5], [3, 8, 4]),
  32: s => { s.box(0x6d2f5a, [0, 3, -5], [13, 2, 16], [0.5, 0, 0]).box(0xfff1d6, [0, 4.4, -5.6], [12, 1.8, 14.6], [0.5, 0, 0]).box(BRASS, [0, 5.4, -6], [1, 1, 15], [0.5, 0, 0]).ball(0xff9a3a, [0, 13, -10], 3.2).ball(0xffe08a, [0, 14.6, -10], 1.9); },
  33: s => s.ball(0xf4f8fc, [0, 3, -3], 5).ball(0xdfeaf4, [1.5, 5, -4.5], 3),
  34: s => { gun(s, { len: 7, r: 2.2, flare: 1.4, body: 0xe9e4d6, wood: 0x4a7ea6, body_len: 18, stock: 7 }); for (let i = 0; i < 3; i++) s.box(0x8df06a, [0, 4.6, -1 - i * 4], [2.4, 1.4, 2.4]); },
  35: s => { s.tube(0x4a7ea6, [0, 4, -4], 3.6, 30); for (let i = 0; i < 4; i++) s.tube(RAINBOW[i], [0, 4, -17 + i * 8], 4, 3); s.box(DARK, [0, -1.5, 0], [2.4, 7, 3], [0.2, 0, 0]); },
  36: s => s.cyl(0xf0a840, [0, 7, -2.5], 1.2, 26, 1.2, [-0.28, 0, 0]).tube(0xe0503b, [0, 20, -6], 5.4, 16).tube(0xfff1d6, [0, 20, -14.6], 5.9, 2).tube(0xfff1d6, [0, 20, 2.6], 5.9, 2),
  37: s => bow(s, WOOD),
  39: s => gun(s, { len: 3, body: 0xc05a45, wood: DARK, body_len: 10, mag: [2.4, 12] }),
};

const cache = new Map<string, THREE.BufferGeometry>();
const memo = (k: string, f: () => THREE.BufferGeometry) => cache.get(k) ?? (cache.set(k, f()), cache.get(k)!);

/** Weapons that use a model from the kit: its name, length from grip to muzzle (or blade length), and extras. */
interface KitGun { name: string; len: number; gold?: boolean; twin?: boolean }
const KIT: Record<number, KitGun> = {
  0: { name: 'ShortCannon', len: 24 }, 1: { name: 'Pistol', len: 13 }, 3: { name: 'RocketLauncher', len: 25 }, 4: { name: 'Shotgun', len: 32 }, 5: { name: 'Shovel', len: 24 },
  8: { name: 'Sniper_2', len: 38 }, 9: { name: 'SMG', len: 21 }, 10: { name: 'Knife_1', len: 24 }, 11: { name: 'Pistol', len: 15, gold: true }, 12: { name: 'Knife_2', len: 19, gold: true },
  13: { name: 'Revolver', len: 17 }, 14: { name: 'Revolver_Small', len: 12, twin: true }, 15: { name: 'Pistol', len: 16 }, 18: { name: 'AK', len: 27 }, 28: { name: 'GrenadeLauncher', len: 20 }, 38: { name: 'Sniper', len: 46 },
};
function kitGun(k: KitGun, melee: boolean): THREE.BufferGeometry {
  const g = kitGeo(k.name, GOLD, k.gold), s = new Sculpt(), m = new THREE.Matrix4();
  g.computeBoundingBox();
  const b = g.boundingBox!;
  // Kit guns point along -X with the grip at the origin, blades along +Y.
  if (melee) return s.put(g, m.makeRotationX(-0.28).scale(new THREE.Vector3().setScalar(k.len / b.max.y))).build();
  m.makeRotationY(-Math.PI / 2).scale(new THREE.Vector3().setScalar(k.len / -b.min.x));
  if (k.twin) s.put(g, m.clone().setPosition(-9, 0, 0));
  return s.put(g, m).build();
}

export const weaponGeo = (id: number, team: number) => memo(`w${id}.${team}`, () => {
  if (KIT[id]) return kitGun(KIT[id], WEAPONS[id].kind === 'melee');
  const s = new Sculpt();
  weaponBuilders[id](s, team);
  return s.build();
});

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
for (const [id, k] of Object.entries(KIT)) if (WEAPONS[Number(id)].kind !== 'melee') MUZZLE[Number(id)] = k.len;

/** What the character stands on beside the start screen. */
export const standGeo = () => memo('stand', () => new Sculpt().cyl(0x5a4a42, [0, -4, 0], 40, 8, 38).cyl(TEAM_COLOR[0], [0, -1.6, 0], 40.5, 2, 40.5).build());

/**
 * One hand on a weapon, in the weapon's own space: the spot on its surface under the middle of the palm, which way the
 * palm faces, where the thumb side points and where the elbow is.
 */
export interface Palm { at: V; face: V; thumb: V; elbow: V; grip: Grip }
export interface Hold { right: Palm; left?: Palm }
/** Size of a hand in weapon units, half the thickness of a palm and its middle ahead of the wrist (in hand sizes). */
const HAND = 16, THICK = 0.1, MID = 0.12;
/** First-person hands of the chosen character. */
export const viewArms = (team: number, skin: number, weapon: number, h: Hold) => memo(`v${team}.${skin}.${weapon}`, () => {
  const s = new Sculpt();
  for (const side of ['R', 'L'] as const) {
    const p = side === 'R' ? h.right : h.left;
    if (!p) continue;
    const face = new THREE.Vector3(...p.face).normalize(), x = face.clone().multiplyScalar(side === 'R' ? -1 : 1);
    const y = new THREE.Vector3(...p.thumb).addScaledVector(x, -new THREE.Vector3(...p.thumb).dot(x)).normalize(), z = new THREE.Vector3().crossVectors(x, y);
    const wrist = new THREE.Vector3(...p.at).addScaledVector(face, -THICK * HAND).addScaledVector(z, MID * HAND);
    const turn = new THREE.Matrix4().makeBasis(x, y, z), fore = new THREE.Vector3(...p.elbow).sub(wrist).applyMatrix4(turn.clone().invert());
    s.put(handGeo(skin, team, side, p.grip, fore), turn.scale(new THREE.Vector3().setScalar(HAND)).setPosition(wrist));
  }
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
  return s.put(kitGeo('Grenade'), new THREE.Matrix4().makeScale(16, 16, 16)).build();
}));

export const medkitGeo = (big: boolean) => memo(`m${big}`, () => {
  const k = big ? 34 : 25;
  return new Sculpt().put(kitGeo('Health'), new THREE.Matrix4().makeScale(k, k, k).setPosition(0, -0.36 * k, 0)).build();
});
export const ammoGeo = (big: boolean) => memo(`a${big}`, () => {
  const k = big ? 1.35 : 1, s = new Sculpt().box(0x77805a, [0, -1, 0], [20 * k, 12 * k, 12 * k]).box(BRASS, [0, -1, 0], [20.6 * k, 3, 12.6 * k]);
  for (const x of [-6, -2, 2, 6]) s.cyl(BRASS, [x * k, 6 * k, 0], 1.5 * k, 7 * k, 1.5 * k).ball(0xb5673c, [x * k, 9.6 * k, 0], 1.5 * k);
  return s.build();
});
