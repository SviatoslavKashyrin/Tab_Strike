import { type Vec3, cross, dot, norm, sub, v3 } from './math.ts';

/** Contents bits, as in Source: a trace only hits brushes whose mask overlaps its own. */
export const SOLID = 1;
export const PLAYERCLIP = 8;
export const TEAM_BLOCK = [2, 4] as const; // blocks team 0 / blocks team 1
export const playerMask = (team: number): number => SOLID | PLAYERCLIP | TEAM_BLOCK[team as 0 | 1];
export const shotMask = (team: number): number => SOLID | TEAM_BLOCK[team as 0 | 1];

export interface Brush {
  faces: Vec3[][];
  /** nx, ny, nz, d per plane; faces plus the axial bevels needed for box sweeps. */
  planes: Float64Array;
  mins: Vec3;
  maxs: Vec3;
  mask: number;
  mat: string;
}

export interface Trace {
  frac: number;
  end: Vec3;
  normal: Vec3;
  startSolid: boolean;
  brush: Brush | null;
}

const EPS = 0.03125;
/** Touching a plane (or sinking in by float error) still counts as outside. */
const TOUCH = -0.001;

export function makeBrush(faces: Vec3[][], mat: string, mask = SOLID): Brush {
  const mins = v3(Infinity, Infinity, Infinity), maxs = v3(-Infinity, -Infinity, -Infinity), c = v3();
  let n = 0;
  for (const f of faces) for (const p of f) {
    for (const k of ['x', 'y', 'z'] as const) {
      mins[k] = Math.min(mins[k], p[k]);
      maxs[k] = Math.max(maxs[k], p[k]);
      c[k] += p[k];
    }
    n++;
  }
  c.x /= n; c.y /= n; c.z /= n;
  const planes: number[][] = [];
  const push = (nx: number, ny: number, nz: number, d: number) => {
    if (!planes.some(p => p[0] * nx + p[1] * ny + p[2] * nz > 0.9999)) planes.push([nx, ny, nz, d]);
  };
  const out = faces.map(f => {
    let nn = norm(cross(sub(f[1], f[0]), sub(f[2], f[0])));
    let g = f;
    if (dot(nn, sub(f[0], c)) < 0) { g = [...f].reverse(); nn = v3(-nn.x, -nn.y, -nn.z); }
    push(nn.x, nn.y, nn.z, dot(nn, g[0]));
    return g;
  });
  push(1, 0, 0, maxs.x); push(-1, 0, 0, -mins.x);
  push(0, 1, 0, maxs.y); push(0, -1, 0, -mins.y);
  push(0, 0, 1, maxs.z); push(0, 0, -1, -mins.z);
  return { faces: out, planes: new Float64Array(planes.flat()), mins, maxs, mask, mat };
}

/** Convex polygon extruded along an axis. Every map brush is one of these, so axial bevels are sufficient. */
export function extrude(poly: [number, number][], axis: 'x' | 'y' | 'z', a: number, b: number, mat: string, mask = SOLID): Brush {
  const at = (p: [number, number], t: number): Vec3 =>
    axis === 'x' ? v3(t, p[1], p[0]) : axis === 'y' ? v3(p[0], t, p[1]) : v3(p[0], p[1], t);
  const faces: Vec3[][] = [poly.map(p => at(p, a)), poly.map(p => at(p, b))];
  poly.forEach((p, i) => {
    const q = poly[(i + 1) % poly.length];
    faces.push([at(p, a), at(q, a), at(q, b), at(p, b)]);
  });
  return makeBrush(faces, mat, mask);
}

const GRID = 256;
const GRID_N = 64; // cells per side, centred on the origin
const cell = (x: number): number => Math.max(0, Math.min(GRID_N - 1, Math.floor(x / GRID) + GRID_N / 2));

export class World {
  brushes: Brush[];
  /** Brushes per XZ cell: player moves are tiny, so nearly every trace stays in one cell. */
  private grid: Brush[][] = Array.from({ length: GRID_N * GRID_N }, () => []);

  constructor(brushes: Brush[]) {
    this.brushes = brushes;
    for (const b of brushes) {
      for (let i = cell(b.mins.x); i <= cell(b.maxs.x); i++) for (let k = cell(b.mins.z); k <= cell(b.maxs.z); k++) this.grid[i * GRID_N + k].push(b);
    }
  }

  private near(x0: number, x1: number, z0: number, z1: number): Brush[] {
    const i = cell(x0), k = cell(z0), i1 = cell(x1), k1 = cell(z1);
    if (i === i1 && k === k1) return this.grid[i * GRID_N + k];
    if ((i1 - i + 1) * (k1 - k + 1) > 4) return this.brushes;
    const out = new Set<Brush>();
    for (let a = i; a <= i1; a++) for (let c = k; c <= k1; c++) for (const b of this.grid[a * GRID_N + c]) out.add(b);
    return [...out];
  }

  /** Sweep a box (half extents hw/hh/hw, centred on start) through the world. Zero extents = ray. */
  trace(start: Vec3, end: Vec3, hw: number, hh: number, mask: number): Trace {
    const dx = end.x - start.x, dy = end.y - start.y, dz = end.z - start.z;
    const x0 = Math.min(start.x, end.x) - hw - 1, x1 = Math.max(start.x, end.x) + hw + 1;
    const y0 = Math.min(start.y, end.y) - hh - 1, y1 = Math.max(start.y, end.y) + hh + 1;
    const z0 = Math.min(start.z, end.z) - hw - 1, z1 = Math.max(start.z, end.z) + hw + 1;
    let best = 1, startSolid = false, hit: Brush | null = null, bx = 0, by = 0, bz = 0;

    for (const b of this.near(x0, x1, z0, z1)) {
      if (!(b.mask & mask) || b.mins.x > x1 || b.maxs.x < x0 || b.mins.y > y1 || b.maxs.y < y0 || b.mins.z > z1 || b.maxs.z < z0) continue;
      const p = b.planes;
      let enter = -1, leave = 1, startsOut = false, miss = false, nx = 0, ny = 0, nz = 0;
      for (let i = 0; i < p.length; i += 4) {
        const a = p[i], e = p[i + 1], c = p[i + 2];
        const d = p[i + 3] + Math.abs(a) * hw + Math.abs(e) * hh + Math.abs(c) * hw;
        const d1 = a * start.x + e * start.y + c * start.z - d;
        const d2 = d1 + a * dx + e * dy + c * dz;
        if (d1 > TOUCH) startsOut = true;
        if (d1 > TOUCH && (d2 >= EPS || d2 >= d1)) { miss = true; break; }
        if (d1 <= TOUCH && d2 <= 0) continue;
        if (d1 > d2) {
          const f = Math.max(0, (d1 - EPS) / (d1 - d2));
          if (f > enter) { enter = f; nx = a; ny = e; nz = c; }
        } else {
          leave = Math.min(leave, (d1 + EPS) / (d1 - d2));
        }
      }
      if (miss) continue;
      if (!startsOut) { startSolid = true; best = 0; hit = b; continue; }
      if (enter < leave && enter > -1 && enter < best) { best = enter; hit = b; bx = nx; by = ny; bz = nz; }
    }
    return {
      frac: best, startSolid, brush: hit, normal: v3(bx, by, bz),
      end: v3(start.x + dx * best, start.y + dy * best, start.z + dz * best),
    };
  }

  ray(a: Vec3, b: Vec3, mask: number): Trace { return this.trace(a, b, 0, 0, mask); }
}

/** Ray against an axis-aligned box. Returns the entry fraction along a→b, or Infinity on a miss. */
export function rayBox(a: Vec3, b: Vec3, mins: Vec3, maxs: Vec3): number {
  let t0 = 0, t1 = 1;
  for (const k of ['x', 'y', 'z'] as const) {
    const d = b[k] - a[k];
    if (Math.abs(d) < 1e-9) {
      if (a[k] < mins[k] || a[k] > maxs[k]) return Infinity;
      continue;
    }
    let n = (mins[k] - a[k]) / d, f = (maxs[k] - a[k]) / d;
    if (n > f) [n, f] = [f, n];
    t0 = Math.max(t0, n);
    t1 = Math.min(t1, f);
    if (t0 > t1) return Infinity;
  }
  return t0;
}
