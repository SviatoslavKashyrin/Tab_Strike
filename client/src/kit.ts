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
