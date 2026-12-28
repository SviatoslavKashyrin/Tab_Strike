import * as THREE from 'three/webgpu';
import { float, mix, mx_noise_float, normalView, normalWorld, positionViewDirection, positionWorld, texture, uv, vec3, vertexColor } from 'three/tsl';

/**
 * Illustrative shading: a half-Lambert term looked up in a warm-to-cool ramp with a soft terminator,
 * plus a rim light that favours surfaces facing the sky, so silhouettes read against any background.
 */
const ramp = (() => {
  const n = 64, d = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    const x = i / (n - 1);
    const s = THREE.MathUtils.smoothstep(x, 0.42, 0.62);
    const v = 0.1 + 0.2 * x + 0.62 * s + 0.08 * THREE.MathUtils.smoothstep(x, 0.8, 1);
    d.set([v * 255, v * 255, v * 255, 255], i * 4);
  }
  const t = new THREE.DataTexture(d, n, 1);
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
})();

const rim = (power: number, strength: number) => {
  const f = float(1).sub(normalView.dot(positionViewDirection).clamp(0, 1)).pow(power);
  return f.mul(normalWorld.y.mul(0.5).add(0.5)).mul(strength);
};

/** Shared by every character, weapon and prop: colours live in the vertices, so everything batches. */
export const figureMat = (() => {
  const m = new THREE.MeshToonNodeMaterial({ vertexColors: true, gradientMap: ramp });
  m.emissiveNode = vec3(1, 0.93, 0.8).mul(rim(3.2, 0.42));
  return m;
})();

export const puffMat = new THREE.MeshToonNodeMaterial({ gradientMap: ramp });
export const glowMat = new THREE.MeshBasicNodeMaterial();

// ---- hand-painted style tiling textures, drawn at start-up ----

type Ctx = CanvasRenderingContext2D;
const S = 512;
let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const grey = (v: number, a = 1) => `rgba(${v},${v},${v},${a})`;

/** Broad translucent strokes that wrap around the tile edges. */
function strokes(c: Ctx, n: number, w: number, l: number, lo: number, hi: number, a: number, angle = 0, jitter = 0.5): void {
  for (let i = 0; i < n; i++) {
    const x = rnd() * S, y = rnd() * S, r = angle + (rnd() - 0.5) * jitter, col = grey(lo + rnd() * (hi - lo), a);
    for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) {
      if (x + ox < -l || x + ox > S + l || y + oy < -l || y + oy > S + l) continue;
      c.save();
      c.translate(x + ox, y + oy);
      c.rotate(r);
      c.fillStyle = col;
      c.beginPath();
      c.ellipse(0, 0, l * (0.5 + rnd() * 0.01), w * 0.5, 0, 0, 7);
      c.fill();
      c.restore();
    }
  }
}

const painters: Record<string, (c: Ctx) => void> = {
  planks(c) {
    const rows = 8, h = S / rows;
    for (let i = 0; i < rows; i++) {
      c.fillStyle = grey(196 + rnd() * 44);
      c.fillRect(0, i * h, S, h);
      for (let k = 0; k < 14; k++) {
        c.fillStyle = grey(rnd() < 0.5 ? 140 : 255, 0.1);
        c.fillRect(0, i * h + rnd() * h, S, 1 + rnd() * 4);
      }
      c.fillStyle = grey(70, 0.75);
      c.fillRect(0, i * h, S, 4);
      c.fillStyle = grey(255, 0.35);
      c.fillRect(0, i * h + 4, S, 3);
      const x = Math.floor(rnd() * 8) * 64;
      c.fillStyle = grey(70, 0.7);
      c.fillRect(x, i * h, 4, h);
      for (const dx of [-12, 14]) for (const dy of [16, h - 14]) { c.beginPath(); c.arc((x + dx + S) % S, i * h + dy, 2.6, 0, 7); c.fill(); }
    }
  },
  concrete(c) {
    c.fillStyle = grey(214); c.fillRect(0, 0, S, S);
    strokes(c, 130, 60, 130, 170, 255, 0.12, 0, 3);
    c.strokeStyle = grey(110, 0.6); c.lineWidth = 4; c.strokeRect(0, 0, S, S);
    for (let i = 0; i < 6; i++) {
      let x = rnd() * S, y = rnd() * S;
      c.strokeStyle = grey(100, 0.35); c.lineWidth = 2; c.beginPath(); c.moveTo(x, y);
      for (let k = 0; k < 5; k++) c.lineTo(x += (rnd() - 0.5) * 70, y += rnd() * 40);
      c.stroke();
    }
  },
  dirt(c) {
    c.fillStyle = grey(208); c.fillRect(0, 0, S, S);
    strokes(c, 260, 34, 110, 150, 255, 0.12, 0.3, 1.2);
    strokes(c, 70, 7, 10, 110, 170, 0.45, 0, 3);
    strokes(c, 50, 5, 8, 235, 255, 0.5, 0, 3);
  },
  rock(c) {
    c.fillStyle = grey(196); c.fillRect(0, 0, S, S);
    strokes(c, 110, 34, 220, 130, 250, 0.22, 0.05, 0.25);
    strokes(c, 26, 5, 170, 70, 110, 0.4, 0.05, 0.3);
  },
  metal(c) {
    for (let i = 0; i < 16; i++) {
      const x = (i * S) / 16, g = c.createLinearGradient(x, 0, x + S / 16, 0);
      g.addColorStop(0, grey(150)); g.addColorStop(0.35, grey(250)); g.addColorStop(0.7, grey(205)); g.addColorStop(1, grey(130));
      c.fillStyle = g; c.fillRect(x, 0, S / 16, S);
    }
    strokes(c, 40, 22, 60, 90, 170, 0.12, 1.57, 0.2);
    c.fillStyle = grey(80, 0.6); c.fillRect(0, 0, S, 10);
  },
  roof(c) {
    const rows = 8, h = S / rows, w = S / 8;
    for (let i = 0; i < rows; i++) for (let k = -1; k < 8; k++) {
      const x = k * w + (i % 2) * (w / 2);
      c.fillStyle = grey(180 + rnd() * 65); c.fillRect(x, i * h, w, h);
      c.fillStyle = grey(60, 0.55); c.fillRect(x, i * h, w, 7); c.fillRect(x, i * h, 4, h);
    }
  },
  crate(c) {
    painters.planks(c);
    c.fillStyle = grey(170); for (const [x, y, w, h] of [[0, 0, S, 60], [0, S - 60, S, 60], [0, 0, 60, S], [S - 60, 0, 60, S]]) c.fillRect(x, y, w, h);
    c.save(); c.translate(S / 2, S / 2); c.rotate(Math.PI / 4); c.fillRect(-S * 0.62, -28, S * 1.24, 56); c.restore();
    c.fillRect(0, 0, 60, S); c.fillRect(S - 60, 0, 60, S);
    c.strokeStyle = grey(70, 0.7); c.lineWidth = 5; c.strokeRect(60, 60, S - 120, S - 120); c.strokeRect(2, 2, S - 4, S - 4);
    c.fillStyle = grey(60, 0.8);
    for (const x of [30, S - 30]) for (const y of [30, S - 30]) { c.beginPath(); c.arc(x, y, 9, 0, 7); c.fill(); }
  },
};

function paint(name: string): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  painters[name](cv.getContext('2d')!);
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Map surface name → texture, tint, world units per tile (0 stretches one tile over the whole face). */
export const SURFACES: Record<string, { tex: string; color: number; size: number }> = {
  dirt: { tex: 'dirt', color: 0xd9a877, size: 420 },
  rock: { tex: 'rock', color: 0xc98d66, size: 380 },
  rockGrey: { tex: 'rock', color: 0x8a8890, size: 380 },
  rockIce: { tex: 'rock', color: 0xafbecb, size: 380 },
  rockMoss: { tex: 'rock', color: 0x99a06c, size: 380 },
  asphalt: { tex: 'concrete', color: 0x8d9099, size: 300 },
  snow: { tex: 'dirt', color: 0xf0f5fb, size: 420 },
  grass: { tex: 'dirt', color: 0x93ac5e, size: 420 },
  stone: { tex: 'concrete', color: 0xdcc896, size: 190 },
  containerGreen: { tex: 'metal', color: 0x6b9468, size: 180 },
  containerYellow: { tex: 'metal', color: 0xd3a24a, size: 180 },
  planks: { tex: 'planks', color: 0xc79a68, size: 150 },
  beam: { tex: 'planks', color: 0x8d6a4b, size: 150 },
  concrete: { tex: 'concrete', color: 0xcdc5b4, size: 190 },
  crate: { tex: 'crate', color: 0xd0a263, size: 0 },
  barrel: { tex: 'metal', color: 0x9a968a, size: 90 },
  wallRed: { tex: 'planks', color: 0xc8786a, size: 170 },
  wallBlu: { tex: 'planks', color: 0x86a9c0, size: 170 },
  trimRed: { tex: 'concrete', color: 0x8c4236, size: 190 },
  trimBlu: { tex: 'concrete', color: 0x46657d, size: 190 },
  roofRed: { tex: 'roof', color: 0x8a5247, size: 190 },
  roofBlu: { tex: 'roof', color: 0x56707f, size: 190 },
  roofNeutral: { tex: 'metal', color: 0xb9b19c, size: 260 },
  containerRed: { tex: 'metal', color: 0xc05a45, size: 180 },
  containerBlu: { tex: 'metal', color: 0x4f86ab, size: 180 },
};

const texCache = new Map<string, THREE.Texture>(), matCache = new Map<string, THREE.Material>();
export function surfaceMat(tex: string): THREE.Material {
  let m = matCache.get(tex);
  if (!m) {
    if (!texCache.has(tex)) texCache.set(tex, paint(tex));
    const t = new THREE.MeshToonNodeMaterial({ gradientMap: ramp });
    // Large soft blotches break up tiling, and a gradient grounds walls where they meet the floor.
    const blotch = mx_noise_float(positionWorld.mul(0.0042)).mul(0.13).add(1);
    const contact = mix(float(0.78), float(1), normalWorld.y.greaterThan(0.5).select(float(1), positionWorld.y.div(70).clamp(0, 1)));
    t.colorNode = texture(texCache.get(tex)!, uv()).rgb.mul(vertexColor().rgb).mul(blotch).mul(contact);
    t.emissiveNode = vec3(1, 0.93, 0.8).mul(rim(5, 0.05));
    matCache.set(tex, m = t);
  }
  return m;
}

export const TEAM_COLOR = [0xb8453a, 0x4d82ab] as const;
export const TEAM_CSS = ['#c4513f', '#5a92bb'] as const;
