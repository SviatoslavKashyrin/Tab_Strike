import { type GameMap, BOUNDS } from '../shared/map.ts';
import { playerMask } from '../shared/collision.ts';
import { HULL_H, HULL_W } from '../shared/defs.ts';
import { dist, type Vec3, v3 } from '../shared/math.ts';

const CELL = 64;

export interface NavNode { pos: Vec3; links: { to: number; cost: number; jump: boolean }[] }

/** Walkable graph generated from the collision geometry, so map edits never need hand-placed waypoints. */
export class Nav {
  nodes: NavNode[] = [];
  private cols = new Map<string, number[]>();
  private waves: Float64Array;
  /** Every spot a player can walk to. */
  walkable: Vec3[] = [];

  constructor(map: GameMap) {
    const w = map.world, h = HULL_H / 2, mask = playerMask(0) & playerMask(1);
    const sweep = (a: Vec3, b: Vec3) => w.trace(v3(a.x, a.y + h, a.z), v3(b.x, b.y + h, b.z), HULL_W, h, mask);
    const nx = Math.floor(BOUNDS.x / CELL), nz = Math.floor(BOUNDS.z / CELL);
    for (let i = -nx; i < nx; i++) for (let k = -nz; k < nz; k++) {
      const x = i * CELL + CELL / 2, z = k * CELL + CELL / 2, list: number[] = [];
      // Capped below roof height: roofs are reachable only by rocket jumping.
      for (let y = 250; y > -1;) {
        const t = sweep(v3(x, y, z), v3(x, -8, z));
        if (t.startSolid) { y -= 16; continue; }
        if (t.frac === 1) break;
        const fy = t.end.y - h;
        if (t.normal.y >= 0.7) { list.push(this.nodes.length); this.nodes.push({ pos: v3(x, fy, z), links: [] }); }
        y = fy - 16;
      }
      this.cols.set(`${i},${k}`, list);
    }
    for (let i = -nx; i < nx; i++) for (let k = -nz; k < nz; k++) for (const ai of this.cols.get(`${i},${k}`)!) {
      const a = this.nodes[ai];
      for (let di = -1; di <= 1; di++) for (let dk = -1; dk <= 1; dk++) {
        if (!di && !dk) continue;
        for (const bi of this.cols.get(`${i + di},${k + dk}`) ?? []) {
          const b = this.nodes[bi], dy = b.pos.y - a.pos.y;
          if (dy > 48 || dy < -260) continue;
          const hi = Math.max(a.pos.y, b.pos.y);
          // Low clearance first (ramps under ceilings), then a higher arc that clears lips and railings.
          const top = [hi + 2, hi + 19].find(y => {
            const at = v3(a.pos.x, y, a.pos.z), up = sweep(a.pos, at), over = sweep(at, v3(b.pos.x, y, b.pos.z));
            return !up.startSolid && up.frac === 1 && !over.startSolid && over.frac === 1;
          });
          if (top === undefined) continue;
          // The way down must actually lead to b, not to a floor above it.
          if (Math.abs(sweep(v3(b.pos.x, top, b.pos.z), v3(b.pos.x, -8, b.pos.z)).end.y - h - b.pos.y) > 1) continue;
          const mid = sweep(v3((a.pos.x + b.pos.x) / 2, top, (a.pos.z + b.pos.z) / 2), v3((a.pos.x + b.pos.x) / 2, -8, (a.pos.z + b.pos.z) / 2));
          const jump = dy > 18 && Math.abs(mid.end.y - h - (a.pos.y + b.pos.y) / 2) > 10;
          a.links.push({ to: bi, jump, cost: dist(a.pos, b.pos) + (jump ? 80 : 0) + (dy < -60 ? 100 : 0) });
        }
      }
    }
    // Forget spots nobody can walk to (window sills, sealed gaps), or `nearest` could return them.
    const seen = new Set<number>(), stack = map.spawns.flat().map(p => this.nearest(p));
    while (stack.length) {
      const n = stack.pop()!;
      if (n < 0 || seen.has(n)) continue;
      seen.add(n);
      for (const l of this.nodes[n].links) stack.push(l.to);
    }
    for (const [key, list] of this.cols) this.cols.set(key, list.filter(n => seen.has(n)));
    this.walkable = [...seen].map(n => this.nodes[n].pos);
    this.waves = new Float64Array(this.nodes.flatMap(({ pos: q }) => [Math.sin(q.x * 0.004), Math.cos(q.x * 0.004), Math.sin(q.z * 0.003), Math.cos(q.z * 0.003)]));
  }

  nearest(p: Vec3): number {
    const ci = Math.floor(p.x / CELL), ck = Math.floor(p.z / CELL);
    let best = -1, bd = Infinity;
    for (let r = 0; r < 4 && best < 0; r++) for (let i = ci - r; i <= ci + r; i++) for (let k = ck - r; k <= ck + r; k++) {
      for (const n of this.cols.get(`${i},${k}`) ?? []) {
        const q = this.nodes[n].pos, d = Math.hypot(q.x - p.x, q.z - p.z) + Math.abs(q.y - p.y) * 3;
        if (d < bd) { bd = d; best = n; }
      }
    }
    return best;
  }

  /** A* with a binary heap. `noise` varies routes between bots so they do not all march in one line. */
  path(from: Vec3, to: Vec3, noise = 0): { pos: Vec3; jump: boolean }[] {
    const s = this.nearest(from), g = this.nearest(to);
    if (s < 0 || g < 0) return [];
    const N = this.nodes.length, cost = new Float64Array(N).fill(Infinity), prev = new Int32Array(N).fill(-1);
    const jumped = new Uint8Array(N), heap: [number, number][] = [[0, s]], goal = this.nodes[g].pos;
    const sa = Math.sin(noise), ca = Math.cos(noise), sb = Math.sin(noise * 1.7), cb = Math.cos(noise * 1.7);
    cost[s] = 0;
    while (heap.length) {
      const [f, n] = pop(heap);
      if (n === g) break;
      if (f > cost[n] + dist(this.nodes[n].pos, goal) + 1e-6) continue;
      for (const l of this.nodes[n].links) {
        const q = this.nodes[l.to].pos;
        const o = l.to * 4, wv = this.waves;
        const wobble = noise ? 1.3 + 0.3 * (wv[o] * ca + wv[o + 1] * sa) * (wv[o + 3] * cb - wv[o + 2] * sb) : 1;
        const c = cost[n] + l.cost * wobble;
        if (c >= cost[l.to]) continue;
        cost[l.to] = c;
        prev[l.to] = n;
        jumped[l.to] = l.jump ? 1 : 0;
        push(heap, [c + dist(q, goal), l.to]);
      }
    }
    if (prev[g] < 0 && g !== s) return [];
    const out: { pos: Vec3; jump: boolean }[] = [];
    for (let n = g; n !== s && n >= 0; n = prev[n]) out.push({ pos: this.nodes[n].pos, jump: jumped[n] === 1 });
    return out.reverse();
  }
}

function push(h: [number, number][], e: [number, number]): void {
  let i = h.push(e) - 1;
  while (i > 0) {
    const p = (i - 1) >> 1;
    if (h[p][0] <= h[i][0]) break;
    [h[p], h[i]] = [h[i], h[p]];
    i = p;
  }
}
function pop(h: [number, number][]): [number, number] {
  const top = h[0], last = h.pop()!;
  if (h.length) {
    h[0] = last;
    for (let i = 0; ;) {
      let m = i;
      const l = 2 * i + 1;
      if (l < h.length && h[l][0] < h[m][0]) m = l;
      if (l + 1 < h.length && h[l + 1][0] < h[m][0]) m = l + 1;
      if (m === i) break;
      [h[m], h[i]] = [h[i], h[m]];
      i = m;
    }
  }
  return top;
}
