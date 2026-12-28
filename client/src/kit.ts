import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { figureMat, TEAM_COLOR } from './materials.ts';

/**
 * Models from Quaternius' Toon Shooter Game Kit (CC0), packed by tools/pack-models.mjs.
 * Colours live in the vertices; magenta marks the parts that take a team's or container's colour.
 */
export const SKINS = ['Soldier', 'Enemy', 'Hazmat'] as const;

const shapes = new Map<string, THREE.BufferGeometry>();
export let clips: THREE.AnimationClip[] = [];
let puppet!: THREE.Group;

export async function loadKit(): Promise<void> {
  const g = await new GLTFLoader().loadAsync(new URL('./assets/kit.glb', import.meta.url).href);
  g.scene.traverse(o => { if (o instanceof THREE.Mesh) shapes.set(o.name, unpack(o.geometry)); });
  clips = g.animations;
  // One skeleton with one skin is enough: the others only swap the geometry.
  puppet = g.scene;
  for (const o of [...puppet.children]) if (o instanceof THREE.Mesh && o.name !== SKINS[0]) puppet.remove(o);
  const body = puppet.getObjectByName(SKINS[0]) as THREE.SkinnedMesh;
  body.material = figureMat;
  body.castShadow = body.receiveShadow = true;
}

/** Same attribute layout as the sculpted models, so everything shares one material and can be merged. */
function unpack(g: THREE.BufferGeometry): THREE.BufferGeometry {
  for (const name of ['normal', 'color']) {
    const a = g.attributes[name], out = new Float32Array(a.count * 3);
    for (let i = 0; i < a.count; i++) out.set([a.getX(i), a.getY(i), a.getZ(i)], i * 3);
    g.setAttribute(name, new THREE.BufferAttribute(out, 3));
  }
  return g;
}

/** A copy with the marked parts, or everything, recoloured. */
export function kitGeo(name: string, tint = 0xffffff, all = false): THREE.BufferGeometry {
  const src = shapes.get(name)!, g = new THREE.BufferGeometry(), c = src.attributes.color.clone(), t = new THREE.Color(tint);
  for (let i = 0; i < c.count; i++) {
    const r = c.getX(i), gr = c.getY(i), b = c.getZ(i);
    if (r > 0.99 && b > 0.99 && gr < 0.01) c.setXYZ(i, t.r, t.g, t.b);
    else if (all) { const v = 0.45 + Math.min(1, (r + gr + b) * 1.1) * 0.55; c.setXYZ(i, t.r * v, t.g * v, t.b * v); }
  }
  for (const [k, a] of Object.entries(src.attributes)) g.setAttribute(k, a);
  g.setAttribute('color', c);
  g.setIndex(src.index);
  return g;
}

const bodies = new Map<string, THREE.BufferGeometry>();
export function skinGeo(skin: number, team: number): THREE.BufferGeometry {
  const key = `${skin}.${team}`;
  let g = bodies.get(key);
  if (!g) {
    bodies.set(key, g = kitGeo(SKINS[skin], TEAM_COLOR[team]));
    // The pose moves far from the rest shape (a body lying down), so use a generous fixed bound.
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1, 0), 2.4);
  }
  return g;
}
export function newPuppet(): { root: THREE.Group; body: THREE.SkinnedMesh } {
  const root = clone(puppet) as THREE.Group, body = root.getObjectByName(SKINS[0]) as THREE.SkinnedMesh;
  body.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1, 0), 2.4);
  return { root, body };
}

/** How a hand closes: each finger's two joints and the thumb's two, as angles in radians towards the palm. */
export interface Grip { bend: [number, number]; thumb: [number, number]; index?: [number, number] }

/**
 * A character's own hand and sleeve as a plain mesh for the first-person view, closed around something.
 * The wrist sits at the origin, the hand points along -Z with the thumb on top (+Y); the right palm faces -X, the left +X.
 * `fore` is where the forearm goes from the wrist, in the same space.
 */
export function handGeo(skin: number, team: number, side: 'L' | 'R', grip: Grip, fore: THREE.Vector3): THREE.BufferGeometry {
  const { root, body } = newPuppet(), mixer = new THREE.AnimationMixer(root), src = skinGeo(skin, team);
  body.geometry = src;
  mixer.clipAction(clips.find(c => c.name === 'Idle')!).play();
  mixer.update(0);
  root.updateMatrixWorld(true);
  const bone = (n: string) => root.getObjectByName(n + side) as THREE.Bone, V = THREE.Vector3;
  const at = (n: string) => bone(n).getWorldPosition(new V());
  const wrist = at('Middle1'), z = wrist.clone().sub(at('Middle2')).normalize(), up = at('Index2').sub(at('Pinky2'));
  up.addScaledVector(z, -up.dot(z)).normalize();
  const toHand = new THREE.Matrix4().makeBasis(new V().crossVectors(up, z), up, z).setPosition(wrist).invert();

  // Pose the bones right in hand space: skinning only looks at their world matrices.
  const hand = new Set<number>(), arm = bone('LowerArm'), bones = body.skeleton.bones;
  arm.traverse(b => { if (b !== arm) hand.add(bones.indexOf(b as THREE.Bone)); });
  const poses = bones.map(b => toHand.clone().multiply(b.matrixWorld));
  const posOf = (m: THREE.Matrix4) => new V().setFromMatrixPosition(m);
  const swing = (ids: number[], pivot: THREE.Vector3, q: THREE.Quaternion) => {
    const m = new THREE.Matrix4().makeTranslation(pivot).multiply(new THREE.Matrix4().makeRotationFromQuaternion(q)).multiply(new THREE.Matrix4().makeTranslation(pivot.clone().negate()));
    for (const j of ids) poses[j].premultiply(m);
  };
  const palm = side === 'R' ? -1 : 1, id = (n: string) => bones.indexOf(bone(n));
  const point = (names: string[], dir: THREE.Vector3) => {
    const ids = names.map(id), m = poses[ids[0]], along = new V().setFromMatrixColumn(m, 1).normalize();
    swing(ids, posOf(m), new THREE.Quaternion().setFromUnitVectors(along, dir.normalize()));
  };
  const curl = (a: number, lift = 0) => new V(palm * Math.sin(a), lift, -Math.cos(a));
  for (const [f, lift] of [['Index', 0.08], ['Middle', 0], ['Pinky', -0.06]] as const) {
    const [a, b] = (f === 'Index' && grip.index) || grip.bend;
    point([f + '2', f + '3'], curl(a, lift));
    point([f + '3'], curl(b, lift));
  }
  point(['Thumb1', 'Thumb2'], curl(grip.thumb[0], 0.75));
  point(['Thumb2'], curl(grip.thumb[1], 0.12));
  const elbow = posOf(poses[bones.indexOf(arm)]).normalize(), rest = bones.map((_, j) => j).filter(j => !hand.has(j));
  swing(rest, new V(), new THREE.Quaternion().setFromUnitVectors(elbow, fore.clone().normalize()));
  bones.forEach((b, j) => b.matrixWorld.copy(poses[j]));
  body.matrixWorld.identity();
  body.bindMatrixInverse.identity();

  // Keep the triangles that belong to the forearm and the fingers.
  const mine = new Set([...hand, bones.indexOf(arm)]), f = fore.clone().normalize();
  const { position, color, skinIndex, skinWeight } = src.attributes, index = src.index!;
  const ours = (v: number) => { let w = 0; for (let n = 0; n < 4; n++) if (mine.has(skinIndex.getComponent(v, n))) w += skinWeight.getComponent(v, n); return w > 0.5; };
  const spots = new Map<number, THREE.Vector3>(), ids: number[] = [];
  for (let n = 0; n < index.count; n += 3) {
    const t = [index.getX(n), index.getX(n + 1), index.getX(n + 2)];
    if (!t.every(ours)) continue;
    for (const v of t) if (!spots.has(v)) {
      const p = body.applyBoneTransform(v, new V().fromBufferAttribute(position, v)), far = p.dot(f) - 0.12;
      if (far > 0) p.addScaledVector(f, far * 5); // a longer sleeve, so its end stays out of view
      spots.set(v, p);
    }
    ids.push(...t);
  }
  const order = [...spots.keys()], slot = new Map(order.map((v, n) => [v, n])), g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(order.flatMap(v => spots.get(v)!.toArray()), 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(order.flatMap(v => [color.getX(v), color.getY(v), color.getZ(v)]), 3));
  g.setIndex(ids.map(v => slot.get(v)!));
  g.computeVertexNormals();
  body.skeleton.dispose();
  return g;
}
