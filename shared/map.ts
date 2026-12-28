import { type Brush, extrude, PLAYERCLIP, SOLID, TEAM_BLOCK, World } from './collision.ts';
import { type Vec3, v3 } from './math.ts';

export interface Pickup { kind: 'health' | 'ammo'; frac: number; pos: Vec3 }
export interface Box { mins: Vec3; maxs: Vec3 }
/** Colours of the light, sky and surroundings. */
export interface Theme { horizon: number; zenith: number; sun: number; sunPower: number; sky: number; bounce: number; fill: number; rock: number; mesa: [number, number]; pines: number[] }
export interface GameMap {
  id: string;
  bounds: { x: number; z: number };
  /** Height of the cliffs around the edge. */
  rim: number;
  theme: Theme;
  /** Fast modes spawn players within this distance of the centre line. */
  field: number;
  world: World;
  spawns: [Vec3[], Vec3[]];
  spawnRooms: [Box, Box];
  pickups: Pickup[];
  point: Box;
  /** Good sniping spots, per team. */
  perches: [Vec3[], Vec3[]];
}

const BOUNDS = { x: 1400, z: 2600 };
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

function canyon(): GameMap {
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
    id: 'canyon', bounds: BOUNDS, rim: 340, field: 1700,
    theme: { horizon: 0xf3d9b1, zenith: 0x5f9fc9, sun: 0xffe2b8, sunPower: 3.3, sky: 0xc9dcf2, bounce: 0xc2a28c, fill: 2.5, rock: 0xc08a63, mesa: [0xcf9a72, 0xd9a981], pines: [0x5d7a45, 0x6a864b, 0x52703f] },
    world: new World(b), spawns, pickups, perches,
    spawnRooms: [
      { mins: v3(-480, -10, -Z), maxs: v3(480, 200, -2168) },
      { mins: v3(-480, -10, 2168), maxs: v3(480, 200, Z) },
    ],
    point: { mins: v3(-230, POINT_H - 6, -230), maxs: v3(230, POINT_H + 150, 230) },
  };
}

/** Shared frame of the compact maps: ground, cliffs with a clip above them, two mirrored halves. */
function arena(id: string, x: number, z: number, ground: string, rock: string, theme: Theme, half: (h: Half, team: 0 | 1) => void,
  common: (b: Brush[]) => void, items: [Pickup['kind'], number, number, number, number][]): GameMap {
  const b: Brush[] = [], rim = 260;
  b.push(extrude(rect(-x - 100, -z - 100, x + 100, z + 100), 'y', -64, 0, ground));
  b.push(extrude(rect(-x - 100, -z - 100, x + 100, z + 100), 'y', 2400, 2464, 'clip', PLAYERCLIP));
  common(b);
  for (const team of [0, 1] as const) {
    const h = new Half(b, team === 1 ? 1 : -1);
    h.box(x, 0, -z, x + 100, rim, z, rock);
    h.box(x, rim, -z, x + 100, 2400, z, 'clip', PLAYERCLIP);
    h.box(-x - 100, 0, z, x + 100, rim, z + 100, rock);
    h.box(-x - 100, rim, z, x + 100, 2400, z + 100, 'clip', PLAYERCLIP);
    half(h, team);
  }
  const pickups = items.flatMap(([kind, frac, px, y, pz]): Pickup[] => [{ kind, frac, pos: v3(-px, y, -pz) }, { kind, frac, pos: v3(px, y, pz) }]);
  const none: Box = { mins: v3(), maxs: v3() };
  return {
    id, bounds: { x, z }, rim, theme, field: Infinity, world: new World(b), pickups, point: none, spawnRooms: [none, none], perches: [[], []],
    spawns: [[v3(0, 1, -z + 60)], [v3(0, 1, z - 60)]],
  };
}

/** Container yard: a high walkway across the middle and rooftop routes on both flanks. */
const port = () => arena('port', 900, 1100, 'asphalt', 'rockGrey',
  { horizon: 0xf0a878, zenith: 0x4a5f8c, sun: 0xffb27a, sunPower: 3.4, sky: 0xb9c4ea, bounce: 0x9a8a92, fill: 2.3, rock: 0x7c7a80, mesa: [0x6f7088, 0x81809a], pines: [0x44604f, 0x4d6a58, 0x3b5547] },
  (h, team) => {
    const own = team ? 'containerBlu' : 'containerRed';
    h.alongZ([[260, 0], [500, 0], [260, 112]], -70, 70, 'planks');
    h.box(-620, 0, 220, -480, 112, 620, own);
    h.alongX([[620, 0], [860, 0], [620, 112]], -620, -480, 'planks');
    h.box(-480, 96, 390, -160, 112, 490, 'planks');
    h.box(-160, 0, 360, 130, 112, 500, 'containerGreen');
    h.box(360, 0, 300, 500, 112, 720, 'containerYellow');
    h.box(360, 112, 500, 500, 224, 720, own);
    h.box(290, 0, 330, 360, 64, 400, 'crate');
    h.box(236, 0, 340, 290, 34, 394, 'crate');
    h.box(700, 0, -60, 840, 112, 240, own);
    h.box(640, 0, 60, 700, 50, 120, 'crate');
    h.box(-240, 0, 820, 240, 112, 940, 'containerGreen');
    h.box(240, 0, 830, 300, 50, 890, 'crate');
    h.box(620, 0, 880, 700, 70, 960, 'crate');
    h.box(-780, 0, 920, -710, 70, 990, 'crate');
    h.box(-60, 0, 640, 100, 46, 664, 'concrete');
    for (const [x, z] of [[200, 200], [240, 180], [-330, 640], [800, 560], [-820, 420]]) h.prism(ngon(x, z, 22), 0, 58, 'barrel');
  },
  b => { b.push(extrude(rect(-260, -70, 260, 70), 'y', 0, 112, 'containerYellow')); },
  [['health', 0.5, 0, 112, 0], ['health', 0.5, 770, 0, 420], ['ammo', 0.5, -300, 0, 720], ['ammo', 0.5, -40, 112, 430], ['health', 0.2, -760, 0, 160]]);

/** Snowy village: houses to fight through, flat roofs with ramps, a fountain square between them. */
const village = () => arena('village', 1000, 950, 'snow', 'rockIce',
  { horizon: 0xe6edf4, zenith: 0x7ba6cf, sun: 0xfff0dc, sunPower: 3, sky: 0xdbe8fa, bounce: 0xb9c2d0, fill: 2.5, rock: 0xa9b6c2, mesa: [0xb4c2d0, 0xc6d2de], pines: [0x5f7f72, 0xe8eef4, 0x547367] },
  (h, team) => {
    const wall = team ? 'wallBlu' : 'wallRed';
    const house = (x0: number, x1: number, z0: number, z1: number, front: Hole[], back: Hole[], left: Hole[], right: Hole[]) => {
      h.wall('x', z0 + 8, x0, x1, 0, 150, wall, front);
      h.wall('x', z1 - 8, x0, x1, 0, 150, wall, back);
      h.wall('z', x0 + 8, z0 + 16, z1 - 16, 0, 150, wall, left);
      h.wall('z', x1 - 8, z0 + 16, z1 - 16, 0, 150, wall, right);
      h.box(x0 - 14, 150, z0 - 14, x1 + 14, 166, z1 + 14, 'snow');
    };
    const door = (a: number): Hole => ({ a, b: a + 120, y0: 0, y1: 120 }), window = (a: number): Hole => ({ a, b: a + 120, y0: 44, y1: 120 });
    house(-700, -300, 250, 610, [door(-560)], [window(-540)], [window(370)], [door(370)]);
    h.alongX([[624, 0], [890, 0], [624, 166]], -700, -580, 'planks');
    house(340, 780, 330, 660, [door(500)], [door(420)], [door(400)], [window(430)]);
    h.alongZ([[326, 0], [60, 0], [326, 166]], 564, 660, 'planks');
    h.box(-560, 0, 420, -480, 48, 500, 'crate');
    h.box(620, 0, 480, 690, 70, 550, 'crate');
    h.box(-150, 0, 330, 150, 50, 354, 'rockIce');
    h.box(-120, 0, 760, -40, 70, 840, 'crate');
    h.box(-40, 0, 780, 14, 44, 834, 'crate');
    h.box(560, 0, 60, 584, 52, 260, 'rockIce');
    h.box(860, 0, -40, 940, 70, 60, 'crate');
    h.box(-930, 0, 420, -860, 48, 490, 'crate');
    h.box(700, 0, 800, 900, 50, 824, 'rockIce');
    for (const [x, z] of [[-240, 200], [250, 250], [-820, 760], [870, 560]]) h.prism(ngon(x, z, 22), 0, 58, 'barrel');
  },
  b => { b.push(extrude(ngon(0, 0, 120), 'y', 0, 40, 'concrete'), extrude(ngon(0, 0, 36), 'y', 40, 150, 'concrete')); },
  [['health', 0.5, -420, 0, 540], ['ammo', 0.5, 440, 0, 400], ['health', 0.2, 180, 0, 100], ['health', 0.5, 560, 166, 500], ['ammo', 0.5, -500, 166, 420]]);

/** Overgrown ziggurat: everybody wants the top, and everybody can see it. */
const temple = () => arena('temple', 850, 850, 'grass', 'rockMoss',
  { horizon: 0xe9e3b4, zenith: 0x4f9fa8, sun: 0xfff0b8, sunPower: 3.4, sky: 0xcfe8dc, bounce: 0x9fa678, fill: 2.4, rock: 0x8d9264, mesa: [0x7f9468, 0x93a478], pines: [0x4c7a3c, 0x5c8c45, 0x3f6b38] },
  h => {
    h.alongX([[330, 0], [520, 0], [330, 44]], -90, 90, 'stone');
    h.alongX([[210, 44], [326, 44], [210, 88]], -90, 90, 'stone');
    h.alongX([[100, 88], [206, 88], [100, 132]], -90, 90, 'stone');
    for (const x of [-90, 90]) h.prism(ngon(x, 86, 14), 132, 262, 'stone');
    h.box(560, 0, 500, 850, 96, 850, 'stone');
    h.alongZ([[560, 0], [370, 0], [560, 96]], 600, 760, 'stone');
    h.box(560, 96, 500, 584, 140, 590, 'stone');
    h.box(-850, 0, 520, -600, 64, 850, 'stone');
    h.alongX([[520, 0], [370, 0], [520, 64]], -800, -680, 'stone');
    for (const [x, z, t] of [[480, 260, 220], [-460, 300, 220], [660, 60, 150], [-340, 640, 220], [250, 640, 90]]) h.prism(ngon(x, z, 34), 0, t, 'stone');
    h.box(500, 0, 380, 760, 56, 410, 'stone');
    h.box(-740, 0, 150, -560, 90, 180, 'stone');
    h.box(-160, 0, 610, 130, 56, 640, 'stone');
    h.box(-520, 0, 700, -450, 60, 770, 'crate');
  },
  b => {
    for (const [i, r] of [330, 210, 100].entries()) b.push(extrude(rect(-r, -r, r, r), 'y', i * 44, i * 44 + 44, 'stone'));
    b.push(extrude(rect(-130, -130, 130, 130), 'y', 262, 286, 'stone'));
  },
  [['health', 0.5, 0, 132, 0], ['health', 0.5, 740, 96, 700], ['ammo', 0.5, -720, 64, 700], ['ammo', 0.5, 620, 0, 220], ['health', 0.2, -440, 0, 120]]);

export interface MapInfo { id: string; name: string; info: string; build: () => GameMap }
export const MAPS: MapInfo[] = [
  { id: 'canyon', name: 'Каньон', info: 'Большая карта с амбарами', build: canyon },
  { id: 'port', name: 'Порт', info: 'Контейнеры, мостики и закат', build: port },
  { id: 'village', name: 'Деревня', info: 'Заснеженные дома и крыши', build: village },
  { id: 'temple', name: 'Храм', info: 'Маленькая арена вокруг пирамиды', build: temple },
];
/** King of the Hill needs a point and bases, which only the canyon has. */
export const KOTH_MAP = 0;
const built: GameMap[] = [];
/** Geometry never changes, so every match and room shares one copy. */
export const loadMap = (i: number): GameMap => (built[i] ??= MAPS[i].build());

export const inBox = (p: Vec3, b: Box): boolean =>
  p.x > b.mins.x && p.x < b.maxs.x && p.y > b.mins.y && p.y < b.maxs.y && p.z > b.mins.z && p.z < b.maxs.z;
