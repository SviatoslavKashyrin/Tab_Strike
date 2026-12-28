import { type Brush, extrude, PLAYERCLIP, SOLID, TEAM_BLOCK, World } from './collision.ts';
import { type Vec3, v3 } from './math.ts';

export interface Pickup { kind: 'health' | 'ammo'; frac: number; pos: Vec3 }
export interface Box { mins: Vec3; maxs: Vec3 }
export interface GameMap {
  world: World;
  spawns: [Vec3[], Vec3[]];
  spawnRooms: [Box, Box];
  pickups: Pickup[];
  point: Box;
  /** Good sniping spots, per team. */
  perches: [Vec3[], Vec3[]];
}

export const BOUNDS = { x: 1400, z: 2600 };
export const POINT_H = 56;

type Pt = [number, number];
interface Hole { a: number; b: number; y0: number; y1: number }

const rect = (x0: number, z0: number, x1: number, z1: number): Pt[] => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
export const ngon = (cx: number, cz: number, r: number, n = 8): Pt[] =>
  Array.from({ length: n }, (_, i) => {
    const a = ((i + 0.5) / n) * Math.PI * 2;
    return [cx + Math.cos(a) * r, cz + Math.sin(a) * r];
  });

/** Builds one half of the map; side = -1 rotates everything 180° for the other team. */
class Half {
  out: Brush[];
  s: number;
  constructor(out: Brush[], s: number) { this.out = out; this.s = s; }

  p(x: number, y: number, z: number): Vec3 { return v3(x * this.s, y, z * this.s); }

  prism(poly: Pt[], y0: number, y1: number, mat: string, mask = SOLID): void {
    this.out.push(extrude(poly.map(([x, z]): Pt => [x * this.s, z * this.s]), 'y', y0, y1, mat, mask));
  }
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, mat: string, mask = SOLID): void {
    this.prism(rect(x0, z0, x1, z1), y0, y1, mat, mask);
  }
  /** Profile in (z, y), extruded along x. */
  alongX(profile: Pt[], x0: number, x1: number, mat: string): void {
    this.out.push(extrude(profile.map(([z, y]): Pt => [z * this.s, y]), 'x', x0 * this.s, x1 * this.s, mat));
  }
  /** Profile in (x, y), extruded along z. */
  alongZ(profile: Pt[], z0: number, z1: number, mat: string): void {
    this.out.push(extrude(profile.map(([x, y]): Pt => [x * this.s, y]), 'z', z0 * this.s, z1 * this.s, mat));
  }
  /** Wall along x or z with rectangular openings (sorted along the wall). */
  wall(axis: 'x' | 'z', c: number, a: number, b: number, y0: number, y1: number, mat: string, holes: Hole[] = []): void {
    const t = 8;
    const put = (p: number, q: number, lo: number, hi: number) => {
      if (q - p < 0.5 || hi - lo < 0.5) return;
      if (axis === 'x') this.box(p, lo, c - t, q, hi, c + t, mat);
      else this.box(c - t, lo, p, c + t, hi, q, mat);
    };
    let at = a;
    for (const h of holes) {
      put(at, h.a, y0, y1);
      put(h.a, h.b, y0, h.y0);
      put(h.a, h.b, h.y1, y1);
      at = h.b;
    }
    put(at, b, y0, y1);
  }
}

function buildHalf(out: Brush[], team: 0 | 1): void {
  const h = new Half(out, team === 1 ? 1 : -1);
  const wall = team === 0 ? 'wallRed' : 'wallBlu';
  const trim = team === 0 ? 'trimRed' : 'trimBlu';
  const { x: X, z: Z } = BOUNDS;

  // Cliffs around the playable area, with an invisible clip above them.
  h.box(X, 0, -Z, X + 100, 340, Z, 'rock');
  h.box(X, 340, -Z, X + 100, 2400, Z, 'clip', PLAYERCLIP);
  h.box(-X - 100, 0, Z, X + 100, 340, Z + 100, 'rock');
  h.box(-X - 100, 340, Z, X + 100, 2400, Z + 100, 'clip', PLAYERCLIP);

  // --- Control point: ramp up from this team's side, steps on one flank, roof posts.
  h.alongX([[250, 0], [430, 0], [250, POINT_H]], -96, 96, 'planks');
  for (let i = 0; i < 3; i++) h.box(260, 0, -80, 344 - i * 28, 14 * (i + 1), 80, 'concrete');
  h.box(158, POINT_H, 158, 182, 260, 182, 'beam');
  h.box(-182, POINT_H, 158, -158, 260, 182, 'beam');

  // --- Mid cover.
  h.box(500, 0, -70, 730, 112, 70, team === 0 ? 'containerRed' : 'containerBlu');
  h.box(500, 0, 74, 550, 48, 124, 'crate');
  h.box(-620, 0, 330, -550, 70, 400, 'crate');
  h.box(-550, 0, 350, -505, 45, 395, 'crate');
  h.box(240, 0, 560, 420, 44, 584, 'concrete');
  h.box(-420, 0, 640, -240, 44, 664, 'concrete');
  h.prism(ngon(180, 600, 22), 0, 58, 'barrel');
  h.prism(ngon(-190, 700, 22), 0, 58, 'barrel');

  // --- Side plateaus: ramps from this half and cover on top.
  for (const d of [1, -1]) {
    h.alongX([[380, 0], [700, 0], [380, 112]], d > 0 ? 1080 : -1320, d > 0 ? 1320 : -1080, 'dirt');
    h.box(d > 0 ? 1000 : -1080, 0, 380, d > 0 ? 1080 : -1000, 150, 460, 'rock');
    h.box(d > 0 ? 1320 : -1400, 0, 380, d > 0 ? 1400 : -1320, 150, 460, 'rock');
  }
  h.box(1000, 112, 120, 1024, 156, 380, 'planks');
  h.box(-1024, 112, 40, -1000, 156, 240, 'planks');
  h.box(1180, 112, -40, 1260, 168, 40, 'crate');

  // --- Barn: two floors, an inside ramp, windows and a deck overlooking the point.
  const F = 160, F2 = 176, T = 330;
  h.wall('x', 908, -420, 420, 0, F, wall, [{ a: -64, b: 64, y0: 0, y1: 124 }]);
  h.wall('x', 908, -420, 420, F2, T, wall, [
    { a: -300, b: -170, y0: F2 + 40, y1: 300 }, { a: -64, b: 64, y0: F2, y1: 300 }, { a: 170, b: 300, y0: F2 + 40, y1: 300 }]);
  h.wall('x', 1352, -420, 420, 0, F, wall, [{ a: -300, b: -170, y0: 0, y1: 124 }, { a: 170, b: 300, y0: 0, y1: 124 }]);
  h.wall('x', 1352, -420, 420, F2, T, wall, [{ a: -60, b: 60, y0: F2 + 40, y1: 300 }]);
  h.wall('z', 412, 916, 1344, 0, F, wall, [{ a: 1080, b: 1200, y0: 0, y1: 124 }]);
  h.wall('z', 412, 916, 1344, F2, T, wall, [{ a: 1080, b: 1200, y0: F2, y1: 300 }]);
  h.wall('z', -412, 916, 1344, 0, F, wall);
  h.wall('z', -412, 916, 1344, F2, T, wall, [{ a: 1060, b: 1200, y0: F2 + 40, y1: 300 }]);
  h.box(-300, F, 900, 420, F2, 1360, 'planks');
  h.box(-420, F, 900, -300, F2, 1000, 'planks');
  h.box(-420, F, 1230, -300, F2, 1360, 'planks');
  h.alongX([[1000, 0], [1250, 0], [1000, F2]], -404, -308, 'planks');
  h.box(-304, F2, 1060, -296, F2 + 36, 1230, 'planks');
  h.box(-140, F, 800, 140, F2, 900, 'planks'); // front deck
  h.box(-140, 0, 800, -124, F, 816, 'beam');
  h.box(124, 0, 800, 140, F, 816, 'beam');
  h.box(420, F, 1040, 560, F2, 1240, 'planks'); // side deck
  h.box(544, 0, 1040, 560, F, 1056, 'beam');
  h.box(544, 0, 1224, 560, F, 1240, 'beam');
  h.alongZ([[-460, T], [460, T], [0, T + 130]], 870, 1390, team === 0 ? 'roofRed' : 'roofBlu');
  h.box(60, 0, 1010, 150, 70, 1100, 'crate');
  h.box(-160, 0, 1190, -100, 48, 1250, 'crate');
  h.box(200, F2, 1240, 270, F2 + 56, 1310, 'crate');

  // --- Flanks beside the barn.
  h.box(780, 0, 1080, 1040, 130, 1320, 'concrete');
  h.box(764, 130, 1064, 1056, 142, 1336, trim);
  h.box(724, 0, 1090, 780, 48, 1146, 'crate');
  h.box(700, 0, 1150, 780, 96, 1230, 'crate');
  h.prism(ngon(-880, 1100, 130, 7), 0, 170, 'rock');
  h.prism(ngon(-770, 1210, 70, 6), 0, 90, 'rock');
  h.box(-1200, 0, 800, -1130, 70, 870, 'crate');
  h.box(1120, 0, 820, 1300, 44, 844, 'concrete');

  // --- Yard in front of the base.
  h.box(-110, 0, 1680, 110, 100, 1790, team === 0 ? 'containerRed' : 'containerBlu');
  h.box(114, 0, 1700, 164, 48, 1750, 'crate');
  h.box(-760, 0, 1560, -520, 50, 1584, 'concrete');
  h.box(520, 0, 1640, 760, 50, 1664, 'concrete');
  h.box(-1220, 0, 1720, -1110, 110, 1830, 'crate');
  h.box(1100, 0, 1780, 1210, 110, 1890, 'crate');
  h.box(1050, 0, 1800, 1100, 48, 1850, 'crate');
  h.prism(ngon(-430, 1420, 22), 0, 58, 'barrel');
  h.prism(ngon(440, 1440, 22), 0, 58, 'barrel');
  h.prism(ngon(486, 1420, 22), 0, 58, 'barrel');

  // --- Spawn building with one-way team doors.
  const doors: Hole[] = [{ a: -360, b: -232, y0: 0, y1: 128 }, { a: 232, b: 360, y0: 0, y1: 128 }];
  h.wall('x', 2168, -480, 480, 0, 200, wall, doors);
  for (const d of doors) h.box(d.a, 0, 2164, d.b, 128, 2172, team === 0 ? 'fieldRed' : 'fieldBlu', TEAM_BLOCK[team === 0 ? 1 : 0]);
  h.wall('z', 472, 2176, Z, 0, 200, wall);
  h.wall('z', -472, 2176, Z, 0, 200, wall);
  h.box(-500, 200, 2130, 500, 216, Z, trim);
  h.alongX([[2140, 216], [2560, 216], [2350, 330]], -460, 460, team === 0 ? 'roofRed' : 'roofBlu');
}

export function buildMap(): GameMap {
  const b: Brush[] = [];
  const { x: X, z: Z } = BOUNDS;
  b.push(extrude(rect(-X - 100, -Z - 100, X + 100, Z + 100), 'y', -64, 0, 'dirt'));
  b.push(extrude(rect(-X - 100, -Z - 100, X + 100, Z + 100), 'y', 2400, 2464, 'clip', PLAYERCLIP));
  b.push(extrude(ngon(0, 0, 290), 'y', 0, POINT_H, 'concrete'));
  b.push(extrude([[-250, 260], [250, 260], [0, 360]], 'z', -250, 250, 'roofNeutral'));
  b.push(extrude(rect(1000, -380, X, 380), 'y', 0, 112, 'dirt'));
  b.push(extrude(rect(-X, -380, -1000, 380), 'y', 0, 112, 'dirt'));
  buildHalf(b, 0);
  buildHalf(b, 1);

  const both = (x: number, y: number, z: number): [Vec3, Vec3] => [v3(-x, y, -z), v3(x, y, z)];
  const spawns: [Vec3[], Vec3[]] = [[], []];
  for (const z of [2280, 2380, 2480]) for (const x of [-300, -100, 100, 300]) {
    const [r, l] = both(x, 1, z);
    spawns[0].push(r);
    spawns[1].push(l);
  }
  const pickups: Pickup[] = [];
  const pick = (kind: Pickup['kind'], frac: number, x: number, y: number, z: number) =>
    both(x, y, z).forEach(pos => pickups.push({ kind, frac, pos }));
  pick('health', 0.5, -1240, 112, 130);
  pick('ammo', 0.5, -1140, 112, 130);
  pick('health', 0.2, 0, 0, 1280);
  pick('ammo', 1, 0, 176, 1240);
  pick('ammo', 0.5, 620, 0, 150);
  pick('health', 0.5, 900, 0, 1400);
  pick('ammo', 0.5, -960, 0, 1400);
  pick('health', 0.2, 300, 0, 720);

  const perches: [Vec3[], Vec3[]] = [[], []];
  for (const [x, y, z] of [[-235, 176, 950], [235, 176, 950], [60, 176, 850], [-1200, 112, 330]]) {
    const [r, l] = both(x, y, z);
    perches[0].push(r);
    perches[1].push(l);
  }
  return {
    world: new World(b), spawns, pickups, perches,
    spawnRooms: [
      { mins: v3(-480, -10, -Z), maxs: v3(480, 200, -2168) },
      { mins: v3(-480, -10, 2168), maxs: v3(480, 200, Z) },
    ],
    point: { mins: v3(-230, POINT_H - 6, -230), maxs: v3(230, POINT_H + 150, 230) },
  };
}

export const inBox = (p: Vec3, b: Box): boolean =>
  p.x > b.mins.x && p.x < b.maxs.x && p.y > b.mins.y && p.y < b.maxs.y && p.z > b.mins.z && p.z < b.maxs.z;
