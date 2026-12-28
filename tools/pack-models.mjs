// Packs Quaternius' Toon Shooter Game Kit (CC0, https://quaternius.com/packs/toonshootergamekit.html) into one small GLB.
// Usage: node tools/pack-models.mjs <folder with the unpacked kit>
// Every model becomes one mesh with its colours in the vertices, so the game draws them all with a single material.
// Parts that take the team's (or container's) colour are stored as pure magenta and recoloured when loaded.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import * as THREE from 'three';

const files = d => readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? files(join(d, e.name)) : /\.gltf$/.test(e.name) ? [join(d, e.name)] : []));
const found = new Map(files(process.argv[2]).map(f => [basename(f, '.gltf'), f]));
const STATIC = ['AK', 'GrenadeLauncher', 'Knife_1', 'Knife_2', 'Pistol', 'Revolver', 'Revolver_Small', 'RocketLauncher', 'SMG', 'ShortCannon', 'Shotgun', 'Shovel', 'Sniper', 'Sniper_2', 'Grenade',
  'Crate', 'ExplodingBarrel', 'Container_Long', 'Health', 'SackTrench', 'WaterTank_Platform', 'Tree_2', 'Tree_4'];
const PEOPLE = ['Soldier', 'Enemy', 'Hazmat'];
const CLIPS = ['Idle', 'Run_Shoot', 'Jump_Idle', 'Duck', 'Death'];
const TINT = { Soldier: 'Character_Main', Enemy: 'Enemy_Red', Hazmat: 'Hazmat_Main', Container_Long: 'Red' };
const GUNS = new Set(STATIC.slice(0, 14));

const SIZE = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }, TYPE = { 5126: Float32Array, 5123: Uint16Array, 5121: Uint8Array, 5125: Uint32Array };
function load(name) {
  const j = JSON.parse(readFileSync(found.get(name), 'utf8')), bin = j.buffers.map(b => Buffer.from(b.uri.split(',')[1], 'base64'));
  const read = i => {
    const a = j.accessors[i], v = j.bufferViews[a.bufferView], T = TYPE[a.componentType], o = bin[v.buffer].byteOffset + (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
    return new T(bin[v.buffer].buffer.slice(o, o + a.count * SIZE[a.type] * T.BYTES_PER_ELEMENT));
  };
  const local = n => new THREE.Matrix4().compose(new THREE.Vector3(...(n.translation ?? [0, 0, 0])), new THREE.Quaternion(...(n.rotation ?? [0, 0, 0, 1])), new THREE.Vector3(...(n.scale ?? [1, 1, 1])));
  const parent = new Map();
  j.nodes.forEach((n, i) => n.children?.forEach(c => parent.set(c, i)));
  const world = i => { const m = local(j.nodes[i]); for (let p = parent.get(i); p !== undefined; p = parent.get(p)) m.premultiply(local(j.nodes[p])); return m; };
  return { j, read, local, parent, world };
}

// ---- GLB writer ----
const out = { asset: { version: '2.0', generator: 'tab-strike pack-models' }, extensionsUsed: ['KHR_mesh_quantization'], extensionsRequired: ['KHR_mesh_quantization'], scene: 0, scenes: [{ nodes: [] }], nodes: [], meshes: [], accessors: [], bufferViews: [], materials: [{ name: 'kit' }], buffers: [{}] };
const chunks = [];
let length = 0;
function put(arr, comp, type, extra = {}, stride) {
  const b = Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength), n = stride ? b.length / stride : arr.length / SIZE[type];
  out.bufferViews.push({ buffer: 0, byteOffset: length, byteLength: b.length, ...(stride ? { byteStride: stride } : {}) });
  chunks.push(b);
  length += b.length;
  const pad = -length & 3;
  if (pad) { chunks.push(Buffer.alloc(pad)); length += pad; }
  out.accessors.push({ bufferView: out.bufferViews.length - 1, componentType: comp, count: n, type, ...extra });
  return out.accessors.length - 1;
}

/** Collect primitives, bake a matrix into each and weld identical vertices. */
class Bake {
  verts = new Map(); pos = []; nor = []; col = []; jnt = []; wgt = []; idx = [];
  add(m, mesh, matrix, tint, joints) {
    const nm = new THREE.Matrix3().getNormalMatrix(matrix), flip = matrix.determinant() < 0;
    for (const p of mesh.primitives) {
      const P = m.read(p.attributes.POSITION), N = m.read(p.attributes.NORMAL), I = m.read(p.indices), mat = m.j.materials[p.material];
      const f = mat.pbrMetallicRoughness?.baseColorFactor ?? [0.8, 0.8, 0.8], c = mat.name === tint ? [255, 0, 255] : f.slice(0, 3).map(x => Math.round(x * 255));
      const J = joints === undefined ? m.read(p.attributes.JOINTS_0) : null, W = J && m.read(p.attributes.WEIGHTS_0), wide = W && !(W instanceof Float32Array) ? (W instanceof Uint16Array ? 65535 : 255) : 1;
      const map = [];
      for (let i = 0; i < P.length / 3; i++) {
        const v = new THREE.Vector3(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]).applyMatrix4(matrix), n = new THREE.Vector3(N[i * 3], N[i * 3 + 1], N[i * 3 + 2]).applyMatrix3(nm).normalize();
        const q = n.toArray().map(x => Math.round(x * 127));
        let j = [0, 0, 0, 0], w = [255, 0, 0, 0];
        if (J) {
          j = [...J.slice(i * 4, i * 4 + 4)];
          w = [...W.slice(i * 4, i * 4 + 4)].map(x => Math.round((x / wide) * 255));
          w[w.indexOf(Math.max(...w))] += 255 - w.reduce((a, b) => a + b);
          j = j.map((x, k) => (w[k] ? x : 0));
        } else j[0] = joints ?? 0;
        const key = `${v.toArray().map(x => x.toFixed(4))}|${q}|${c}|${j}|${w}`;
        let id = this.verts.get(key);
        if (id === undefined) {
          this.verts.set(key, id = this.pos.length / 3);
          this.pos.push(...v.toArray()); this.nor.push(...q, 0); this.col.push(...c, 255); this.jnt.push(...j); this.wgt.push(...w);
        }
        map.push(id);
      }
      for (let i = 0; i < I.length; i += 3) this.idx.push(map[I[i]], map[I[i + (flip ? 2 : 1)]], map[I[i + (flip ? 1 : 2)]]);
    }
  }
  mesh(name, skinned) {
    const P = new Float32Array(this.pos), at = k => P.filter((_, i) => i % 3 === k);
    const attributes = {
      POSITION: put(P, 5126, 'VEC3', { min: [0, 1, 2].map(k => at(k).reduce((a, b) => Math.min(a, b))), max: [0, 1, 2].map(k => at(k).reduce((a, b) => Math.max(a, b))) }),
      NORMAL: put(new Int8Array(this.nor), 5120, 'VEC3', { normalized: true }, 4),
      COLOR_0: put(new Uint8Array(this.col), 5121, 'VEC4', { normalized: true }),
    };
    if (skinned) { attributes.JOINTS_0 = put(new Uint8Array(this.jnt), 5121, 'VEC4'); attributes.WEIGHTS_0 = put(new Uint8Array(this.wgt), 5121, 'VEC4', { normalized: true }); }
    out.meshes.push({ name, primitives: [{ attributes, indices: put(new Uint16Array(this.idx), 5123, 'SCALAR'), material: 0 }] });
    console.log(name.padEnd(20), 'tris', String(this.idx.length / 3).padStart(5), 'verts', String(this.pos.length / 3).padStart(5), skinned ? '' : [0, 1, 2].map(k => `${out.accessors[attributes.POSITION].min[k].toFixed(2)}..${out.accessors[attributes.POSITION].max[k].toFixed(2)}`).join('  '));
    return out.meshes.length - 1;
  }
}

// ---- people: one skeleton and one set of clips, three skins ----
const base = load('Character_Soldier'), skin = base.j.skins[0], names = skin.joints.map(i => base.j.nodes[i].name);
const keep = new Map();
const copy = i => {
  const { mesh, children, skin: _, ...n } = base.j.nodes[i], id = out.nodes.push(n) - 1;
  keep.set(i, id);
  const kids = (children ?? []).filter(c => base.j.nodes[c].mesh === undefined).map(copy);
  if (kids.length) n.children = kids;
  return id;
};
out.scenes[0].nodes.push(copy(base.j.scenes[0].nodes[0]));
out.skins = [{ joints: skin.joints.map(i => keep.get(i)), inverseBindMatrices: put(base.read(skin.inverseBindMatrices), 5126, 'MAT4') }];
for (const who of PEOPLE) {
  const m = load(`Character_${who}`), b = new Bake(), ibm = m.read(m.j.skins[0].inverseBindMatrices);
  m.j.nodes.forEach((n, i) => {
    if (n.mesh === undefined || GUNS.has(n.name)) return;
    if (n.skin !== undefined) { b.add(m, m.j.meshes[n.mesh], new THREE.Matrix4(), TINT[who]); return; }
    // A rigid part (helmet, shoulder pad) hangs on one bone: move it into bind space and weight it fully to that bone.
    const k = m.j.skins[0].joints.indexOf(m.parent.get(i)), bind = new THREE.Matrix4().fromArray(ibm, k * 16).invert();
    b.add(m, m.j.meshes[n.mesh], bind.multiply(m.local(n)), TINT[who], k);
  });
  out.scenes[0].nodes.push(out.nodes.push({ name: who, mesh: b.mesh(who, true), skin: 0 }) - 1);
}
out.animations = CLIPS.map(name => {
  const a = base.j.animations.find(x => x.name === name), samplers = [], channels = [];
  for (const c of a.channels) {
    if (!keep.has(c.target.node) || c.target.path === 'scale') continue;
    const s = a.samplers[c.sampler], t = base.read(s.input), v = base.read(s.output), n = v.length / t.length;
    // Channels that never change need a single key.
    const still = v.every((x, i) => Math.abs(x - v[i % n]) < 1e-4), T = still ? t.slice(0, 1) : t, V = still ? v.slice(0, n) : v;
    samplers.push({ input: put(T, 5126, 'SCALAR', { min: [T[0]], max: [T.at(-1)] }), output: put(V, 5126, n === 4 ? 'VEC4' : 'VEC3'), interpolation: s.interpolation ?? 'LINEAR' });
    channels.push({ sampler: samplers.length - 1, target: { node: keep.get(c.target.node), path: c.target.path } });
  }
  return { name, samplers, channels };
});

for (const name of STATIC) {
  const m = load(name), b = new Bake();
  m.j.nodes.forEach((n, i) => { if (n.mesh !== undefined) b.add(m, m.j.meshes[n.mesh], m.world(i), TINT[name], 0); });
  out.scenes[0].nodes.push(out.nodes.push({ name, mesh: b.mesh(name, false) }) - 1);
}

out.buffers[0].byteLength = length;
let json = Buffer.from(JSON.stringify(out));
json = Buffer.concat([json, Buffer.alloc(-json.length & 3, 32)]);
const head = Buffer.alloc(20), bh = Buffer.alloc(8);
head.write('glTF', 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + json.length + length, 8); head.writeUInt32LE(json.length, 12); head.writeUInt32LE(0x4e4f534a, 16);
bh.writeUInt32LE(length, 0); bh.writeUInt32LE(0x004e4942, 4);
writeFileSync(new URL('../client/src/assets/kit.glb', import.meta.url), Buffer.concat([head, json, bh, ...chunks]));
console.log('joints', names.length, 'total KB', ((28 + json.length + length) / 1024).toFixed(0));
