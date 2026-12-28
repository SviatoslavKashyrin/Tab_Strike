import * as THREE from 'three/webgpu';
import { float, mix, uniform, mx_fractal_noise_float, positionLocal, smoothstep, time, vec3, color, uv } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { type GameMap, loadMap, POINT_H } from '../../shared/map.ts';
import { kitGeo } from './kit.ts';
import { figureMat, SURFACES, surfaceMat, TEAM_COLOR } from './materials.ts';
import { ammoGeo, medkitGeo, Sculpt } from './models.ts';
import { settings } from './settings.ts';

export interface SceneView {
  /** Switch the scenery. Each map is built once and then only hidden, so returning to it is instant. */
  setMap(i: number): void;
  pickup(i: number, up: boolean): void;
  /** The point marker only means something in King of the Hill. */
  showPoint(on: boolean): void;
  update(t: number, focus: THREE.Vector3): void;
  setPoint(owner: number, capTeam: number, prog: number, locked: boolean): void;
}

export function buildScene(scene: THREE.Scene): SceneView {
  // --- light: a warm low sun against cool sky fill
  const sun = new THREE.DirectionalLight(0xffe2b8, 3.3);
  sun.castShadow = true;
  const res = settings.quality === 'high' ? 4096 : 2048;
  sun.shadow.mapSize.set(res, res);
  sun.shadow.radius = 1.6;
  const cam = sun.shadow.camera;
  cam.left = cam.bottom = -1150; cam.right = cam.top = 1150; cam.near = 100; cam.far = 5200;
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 2;
  const fill = new THREE.HemisphereLight(0xffffff, 0xffffff, 2.5), fog = scene.fog = new THREE.Fog(0xffffff, 2600, 11000);
  scene.add(sun, sun.target, fill);
  const horizon = uniform(new THREE.Color()), zenith = uniform(new THREE.Color());

  // --- sky: painted gradient with slow stylised clouds
  const skyMat = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, fog: false, depthWrite: false });
  const d = positionLocal.normalize(), h = d.y.max(0);
  const base = mix(horizon, zenith, smoothstep(0, 0.45, h));
  const p = d.xz.div(h.add(0.16)).mul(1.5).add(time.mul(0.004));
  const n = mx_fractal_noise_float(vec3(p, 0), 4);
  const cloud = smoothstep(0.02, 0.3, n).mul(smoothstep(0.03, 0.22, h));
  const sunDir = vec3(0.45, 0.5, 0.35).normalize();
  const glow = d.dot(sunDir).max(0).pow(24).mul(0.45);
  skyMat.colorNode = mix(base, mix(color(0xe9c7a6), color(0xfff6e4), smoothstep(0.1, 0.5, n)), cloud.mul(0.85)).add(vec3(1, 0.85, 0.6).mul(glow));
  const sky = new THREE.Mesh(new THREE.SphereGeometry(12000, 32, 20), skyMat);
  sky.frustumCulled = false;
  scene.add(sky);

  // --- control point marker
  const ringMat = new THREE.MeshBasicNodeMaterial(), fillMat = new THREE.MeshBasicNodeMaterial(), marker = new THREE.Group();
  const ring = new THREE.Mesh(new THREE.RingGeometry(150, 162, 48).rotateX(-Math.PI / 2), ringMat);
  ring.position.y = POINT_H + 0.8;
  const disc = new THREE.Mesh(new THREE.RingGeometry(120, 146, 48), fillMat);
  disc.visible = false;
  disc.position.y = POINT_H + 1;
  const orb = new THREE.Mesh(new THREE.OctahedronGeometry(16, 0), ringMat);
  orb.position.y = POINT_H + 172;
  marker.add(ring, disc, orb);
  marker.visible = false;
  scene.add(marker);
  let lastProg = -1;

  interface Place { map: GameMap; root: THREE.Group; pickups: THREE.Mesh[] }
  const places: Place[] = [];
  let here!: Place;

  return {
    setMap(i) {
      if (here) here.root.visible = false;
      here = places[i] ??= buildPlace(loadMap(i));
      scene.add(here.root);
      here.root.visible = true;
      const t = here.map.theme;
      horizon.value.set(t.horizon);
      zenith.value.set(t.zenith);
      fog.color.set(t.horizon);
      sun.color.set(t.sun);
      sun.intensity = t.sunPower;
      fill.color.set(t.sky);
      fill.groundColor.set(t.bounce);
      fill.intensity = t.fill;
      for (const m of here.pickups) m.visible = true;
    },
    pickup(i, up) { const m = here.pickups[i]; if (m) m.visible = up; },
    showPoint(on) { marker.visible = on; },
    update(t, focus) {
      sky.position.set(focus.x, 0, focus.z);
      // Snap to whole shadow texels so edges do not crawl as the player moves.
      const step = 2300 / 2048 * 8, x = Math.round(focus.x / step) * step, z = Math.round(focus.z / step) * step;
      sun.target.position.set(x, 0, z);
      sun.position.set(x + 0.45 * 2600, 0.8 * 2600, z + 0.35 * 2600);
      here.pickups.forEach((m, k) => { m.rotation.y = t * 1.6 + k; m.position.y = here.map.pickups[k].pos.y + 17 + Math.sin(t * 2.2 + k) * 2.5; });
      orb.rotation.y = t;
    },
    setPoint(owner, capTeam, prog, locked) {
      ringMat.color.set(locked ? 0x8a8478 : owner < 0 ? 0xf3e6c8 : TEAM_COLOR[owner]);
      fillMat.color.set(capTeam < 0 ? 0xffffff : TEAM_COLOR[capTeam]);
      const q = Math.round(prog * 60) / 60;
      if (q === lastProg) return;
      lastProg = q;
      disc.geometry.dispose();
      disc.geometry = new THREE.RingGeometry(120, 146, 48, 1, 0, Math.max(0.001, q * Math.PI * 2)).rotateX(-Math.PI / 2);
      disc.visible = q > 0;
    },
  };
}

/** Collision brushes become render meshes, one per texture, plus decoration and pickups. */
function buildPlace(map: GameMap): { map: GameMap; root: THREE.Group; pickups: THREE.Mesh[] } {
  const root = new THREE.Group();
  const groups = new Map<string, { pos: number[]; nor: number[]; uv: number[]; col: number[] }>();
  const fields: THREE.Mesh[] = [], kit = new Sculpt();
  let i = 0;
  for (const b of map.world.brushes) {
    i++;
    if (b.mat === 'clip') continue;
    if (b.mat.startsWith('field')) { fields.push(field(b.mat === 'fieldRed' ? 0 : 1, b.mins, b.maxs)); continue; }
    if (dressed(kit, b)) continue;
    const s = SURFACES[b.mat];
    let g = groups.get(s.tex);
    if (!g) groups.set(s.tex, g = { pos: [], nor: [], uv: [], col: [] });
    const c = new THREE.Color(s.color).multiplyScalar(0.94 + ((i * 37) % 13) / 100);
    for (const f of b.faces) {
      const [a, q, r] = f.slice(0, 3).map(v => new THREE.Vector3(v.x, v.y, v.z));
      const nn = q.clone().sub(a).cross(r.clone().sub(a)).normalize();
      if (nn.y < -0.9 && b.mins.y <= 0) continue;
      const ax = Math.abs(nn.x), ay = Math.abs(nn.y), az = Math.abs(nn.z);
      const proj = (v: { x: number; y: number; z: number }): [number, number] => (ay > ax && ay > az ? [v.x, v.z] : ax > az ? [v.z, v.y] : [v.x, v.y]);
      const uvs = f.map(proj);
      const u0 = Math.min(...uvs.map(e => e[0])), v0 = Math.min(...uvs.map(e => e[1]));
      const du = Math.max(...uvs.map(e => e[0])) - u0 || 1, dv = Math.max(...uvs.map(e => e[1])) - v0 || 1;
      for (let k = 1; k < f.length - 1; k++) for (const j of [0, k, k + 1]) {
        g.pos.push(f[j].x, f[j].y, f[j].z);
        g.nor.push(nn.x, nn.y, nn.z);
        g.col.push(c.r, c.g, c.b);
        if (s.size) g.uv.push(uvs[j][0] / s.size, uvs[j][1] / s.size);
        else g.uv.push((uvs[j][0] - u0) / du, (uvs[j][1] - v0) / dv);
      }
    }
  }
  for (const [tex, g] of groups) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(g.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(g.nor, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(g.uv, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(g.col, 3));
    const m = new THREE.Mesh(geo, surfaceMat(tex));
    m.castShadow = m.receiveShadow = true;
    root.add(m);
  }
  for (const f of fields) root.add(f);

  for (const g of [decor(map), kit.build()]) {
    const props = new THREE.Mesh(g, figureMat);
    props.castShadow = props.receiveShadow = true;
    root.add(props);
  }

  const pickups = map.pickups.map(k => {
    const big = k.frac >= 0.5, m = new THREE.Mesh(k.kind === 'health' ? medkitGeo(big) : ammoGeo(big), figureMat);
    m.position.set(k.pos.x, k.pos.y + 16, k.pos.z);
    m.castShadow = true;
    root.add(m);
    return m;
  });

  return { map, root, pickups };
}

/** Draw a crate, barrel, container or sandbag wall as a kit model stretched to the exact size of its collision box. */
function dressed(out: Sculpt, b: { mat: string; mins: { x: number; y: number; z: number }; maxs: { x: number; y: number; z: number } }): boolean {
  const w = b.maxs.x - b.mins.x, h = b.maxs.y - b.mins.y, d = b.maxs.z - b.mins.z, thin = Math.min(w, d), long = Math.max(w, d);
  const name = b.mat === 'crate' ? 'Crate' : b.mat === 'barrel' ? 'ExplodingBarrel' : b.mat.startsWith('container') ? 'Container_Long' : b.mat === 'concrete' && thin < 30 && long > 100 && h > 43 && h < 60 ? 'SackTrench' : '';
  if (!name) return false;
  const g = kitGeo(name, SURFACES[b.mat].color);
  // The long side of the kit's containers and sandbags runs along X.
  if (d > w && long > thin * 1.2) g.setAttribute('position', g.attributes.position.clone()).setAttribute('normal', g.attributes.normal.clone()).rotateY(Math.PI / 2);
  g.computeBoundingBox();
  const { min, max } = g.boundingBox!, s = new THREE.Vector3(w / (max.x - min.x), h / (max.y - min.y), d / (max.z - min.z));
  out.put(g, new THREE.Matrix4().compose(new THREE.Vector3(b.mins.x, b.mins.y, b.mins.z).sub(min.clone().multiply(s)), new THREE.Quaternion(), s));
  return true;
}

function field(team: number, a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }): THREE.Mesh {
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, side: THREE.DoubleSide, depthWrite: false });
  const bands = uv().y.mul(9).sub(time.mul(0.8)).fract().greaterThan(0.45).select(float(1), float(0));
  m.colorNode = color(TEAM_COLOR[team]).mul(1.3);
  m.opacityNode = float(0.2).add(bands.mul(0.16));
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(b.x - a.x, b.y - a.y), m);
  mesh.position.set((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  return mesh;
}

/** Everything without collision: building trim, trees, distant mesas, water towers. */
function decor(map: GameMap): THREE.BufferGeometry {
  let sd = 42;
  const r = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
  const out: THREE.BufferGeometry[] = [];

  if (map.id === 'canyon') for (const team of [0, 1] as const) {
    const s = new Sculpt(), T = TEAM_COLOR[team], CREAM = 0xe8d9b5, BEAM = 0x6d4f39;
    const flat = (c: number, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => s.add(new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0), c, [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2]);
    // Barn corner boards, floor band and opening frames.
    for (const x of [-420, 420]) for (const z of [900, 1360]) flat(CREAM, x - 7, 0, z - 7, x + 7, 330, z + 7);
    for (const [z, o] of [[900, -1], [1360, 1]]) {
      const a = Math.min(z, z + o * 4), b = Math.max(z, z + o * 4);
      if (z === 900) { flat(BEAM, -413, 158, a, -140, 178, b); flat(BEAM, 140, 158, a, 413, 178, b); } else flat(BEAM, -413, 158, a, 413, 178, b);
      const holes: [number, number, number, number][] = z === 900 ? [[-64, 64, 0, 124], [-300, -170, 216, 300], [170, 300, 216, 300], [-64, 64, 178, 300]] : [[-300, -170, 0, 124], [170, 300, 0, 124], [-60, 60, 216, 300]];
      for (const [x0, x1, y0, y1] of holes) {
        flat(CREAM, x0 - 10, y0, a, x0, y1 + 10, b); flat(CREAM, x1, y0, a, x1 + 10, y1 + 10, b); flat(CREAM, x0, y1, a, x1, y1 + 10, b);
        if (y0 > 200) flat(CREAM, x0 - 14, y0 - 10, Math.min(z, z + o * 9), x1 + 14, y0, Math.max(z, z + o * 9));
      }
    }
    // Team emblem on the gable: a star in a disc, the same on both sides.
    for (const [z, ry] of [[868, Math.PI], [1392, 0]]) {
      s.cyl(CREAM, [0, 385, z], 36, 4, 36, [Math.PI / 2, 0, 0]);
      const star = new THREE.Shape();
      for (let i = 0; i < 10; i++) { const a = (i / 10) * 6.283 + Math.PI / 2, q = i % 2 ? 12 : 28; star[i ? 'lineTo' : 'moveTo'](Math.cos(a) * q, Math.sin(a) * q); }
      s.add(new THREE.ExtrudeGeometry(star, { depth: 3, bevelEnabled: false }), T, [0, 385, z + (ry ? -1 : 1)], [0, ry, 0]);
    }
    // Spawn building: door frames, stripe, sign.
    for (const c of [-296, 296]) { flat(CREAM, c - 76, 0, 2154, c - 64, 140, 2160); flat(CREAM, c + 64, 0, 2154, c + 76, 140, 2160); flat(CREAM, c - 64, 128, 2154, c + 64, 140, 2160); }
    flat(T, -200, 60, 2156, 200, 150, 2160); flat(CREAM, -190, 68, 2154, 190, 142, 2157);
    for (let i = -2; i <= 2; i++) s.add(new THREE.BoxGeometry(26, 74, 3), T, [i * 66, 105, 2153], [0, 0, -0.45]);
    // Water tower behind the base.
    const W: [number, number, number] = [900, 0, 2900];
    for (const x of [-70, 70]) for (const z of [-70, 70]) s.limb(BEAM, [W[0] + x, 0, W[2] + z], [W[0] + x * 0.8, 620, W[2] + z * 0.8], 9);
    s.cyl(0xc9a06c, [W[0], 720, W[2]], 130, 200, 130).cyl(T, [W[0], 720, W[2]], 132, 40, 132).add(new THREE.ConeGeometry(160, 110, 20), BEAM, [W[0], 872, W[2]]);
    // Lamp posts along the yard.
    for (const [x, z] of [[-640, 1900], [640, 1900], [-560, 900], [600, 760]]) s.cyl(0x4b4540, [x, 95, z], 4, 190, 3).limb(0x4b4540, [x, 188, z], [x, 188, z - 34], 2.4).add(new THREE.ConeGeometry(13, 12, 14), T, [x, 186, z - 36]).ball(0xffe9b0, [x, 179, z - 36], 6);
    const g = s.build();
    if (team === 0) g.rotateY(Math.PI);
    out.push(g);
  }

  // Pines and boulders on top of the cliffs, mesas beyond.
  const s = new Sculpt();
  const pine = (x: number, y: number, z: number, k: number) => {
    s.cyl(0x6d4f39, [x, y + 25 * k, z], 9 * k, 60 * k, 7 * k);
    const c = map.theme.pines[Math.floor(r() * 3)];
    for (let i = 0; i < 4; i++) s.add(new THREE.ConeGeometry((74 - i * 15) * k, 90 * k, 9), new THREE.Color(c).multiplyScalar(0.85 + i * 0.1).getHex(), [x + (r() - 0.5) * 6, y + (80 + i * 50) * k, z], [0, r() * 6, 0]);
  };
  const leafy = map.id === 'temple' || map.id === 'port', trees = [kitGeo('Tree_2'), kitGeo('Tree_4')];
  const tree = (x: number, y: number, z: number, k: number) => {
    if (!leafy) { pine(x, y, z, k); return; }
    s.put(trees[r() < 0.5 ? 0 : 1], new THREE.Matrix4().makeRotationY(r() * 6).scale(new THREE.Vector3().setScalar(46 * k)).setPosition(x, y, z));
  };
  const boulder = (x: number, y: number, z: number, k: number, c = map.theme.rock) => {
    const g = new THREE.IcosahedronGeometry(k, 1);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const f = 1 + 0.16 * Math.sin(p.getX(i) * 9.1 / k + p.getY(i) * 7.3 / k + p.getZ(i) * 5.7 / k); p.setXYZ(i, p.getX(i) * f, p.getY(i) * f, p.getZ(i) * f); }
    g.computeVertexNormals();
    s.add(g, c, [x, y, z], [0, r() * 6, 0], [1, 0.75, 1]);
  };
  const { x: X, z: Z } = map.bounds, top = map.rim, rock = map.theme.rock;
  for (const d of [-1, 1]) {
    for (let z = -Z; z <= Z; z += 190) {
      if (r() < 0.75) tree(d * (X + 60 + r() * 260), top - 40, z + r() * 120, 0.8 + r() * 0.7);
      boulder(d * (X + 30 + r() * 40), top - 10, z + r() * 100, 45 + r() * 55);
    }
    for (let x = -X; x <= X; x += 200) {
      if (r() < 0.7) tree(x + r() * 100, top - 40, d * (Z + 70 + r() * 200), 0.8 + r() * 0.7);
      boulder(x + r() * 100, top - 10, d * (Z + 40), 50 + r() * 50);
    }
    s.box(rock, [d * (X + 450), top - 240, 0], [700, 420, Z * 2 + 1400], [0, 0, 0], 0.1).box(rock, [0, top - 240, d * (Z + 450)], [X * 2 + 900, 420, 700], [0, 0, 0], 0.1);
  }
  if (map.id === 'port') for (const [x, z, a] of [[X + 90, -400, 1.6], [-X - 90, 400, -1.6], [-500, Z + 110, 0], [500, -Z - 110, 3.1]]) {
    s.put(kitGeo('WaterTank_Platform'), new THREE.Matrix4().makeRotationY(a).scale(new THREE.Vector3().setScalar(75)).setPosition(x, top - 5, z));
  }
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * 6.283 + r() * 0.2, q = 6800 + r() * 2200, w = 700 + r() * 900, ht = 900 + r() * 1100;
    s.cyl(map.theme.mesa[i % 2], [Math.cos(a) * q, ht / 2 - 200, Math.sin(a) * q], w, ht, w * 0.72, [0, r() * 6, 0]);
  }
  out.push(s.build());
  return mergeGeometries(out);
}
