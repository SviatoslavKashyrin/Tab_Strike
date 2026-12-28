import { clamp, lerp, rng } from './math.ts';
import { HERO, type WeaponDef } from './defs.ts';

/**
 * Recoil works as in Counter-Strike: every shot of a burst moves the next one along the weapon's own fixed pattern,
 * so a spray can be learned and pulled back. On top of it each shot has a random error that depends on how the
 * shooter moves. All of it follows from the player's state and the command number, so client and server agree.
 */
export interface Recoil {
  /** Where each shot of a burst lands relative to the first aim: degrees right and up. The last leg repeats. */
  path: [number, number][];
  /** Step in the path that sprays longer than it return to. */
  loop: number;
  /** Seconds that scale how fast the weapon settles after the trigger is released. */
  calm: number;
  /** Random error in degrees: standing still, extra at full running speed, extra in the air, extra per shot of a burst. */
  still: number;
  run: number;
  air: number;
  grow: number;
  /** Scoped weapons: error without the scope. */
  hip?: number;
  /** How hard the weapon model jumps in the hands: back, muzzle up, sideways twist. */
  jolt: [number, number, number];
}

const R = (path: [number, number][], loop: number, calm: number, still: number, run: number, air: number, grow: number, jolt: [number, number, number], hip?: number): Recoil =>
  ({ path, loop, calm, still, run, air, grow, jolt, hip });

const TABLE: Record<number, Recoil> = {
  // Sawed-off: a huge kick, the pellets themselves spread wide.
  0: R([[0, 0], [0.6, 5], [-0.6, 8]], 1, 0.3, 0, 0.6, 1.5, 0, [4.5, 0.3, 0.06]),
  // Pistol: light and quick to settle.
  1: R([[0, 0], [0.15, 0.7], [-0.15, 1.4], [0.25, 2], [-0.2, 2.5], [0.2, 2.9]], 4, 0.2, 0.45, 0.7, 2.5, 0.08, [1.3, 0.1, 0.02]),
  // Rocket launcher: heavy push, but rockets fly true even while rocket jumping.
  3: R([[0, 0], [0.3, 2.4], [-0.3, 4]], 1, 0.3, 0, 0, 0, 0, [5, 0.14, 0.04]),
  // Shotgun: one strong kick per shell.
  4: R([[0, 0], [0.4, 3.6], [-0.5, 6]], 1, 0.28, 0, 0.5, 1.2, 0, [3.6, 0.22, 0.04]),
  // Bolt-action rifles: perfect through the scope, hopeless from the hip or on the run.
  8: R([[0, 0], [0.5, 3.6]], 1, 0.35, 0, 3, 7, 0, [4, 0.2, 0.05], 2.2),
  38: R([[0, 0], [0.8, 5.4]], 1, 0.45, 0, 4, 9, 0, [5.5, 0.28, 0.07], 3.4),
  // Submachine gun: gentle S-shaped climb and made for shooting on the move.
  9: R([[0, 0], [0.05, 0.45], [-0.1, 1.1], [0.1, 1.9], [0.45, 2.7], [0.9, 3.3], [1.2, 3.8], [1, 4.2], [0.4, 4.5], [-0.4, 4.7], [-1.1, 4.8], [-1.6, 4.9],
    [-1.7, 5], [-1.3, 5.1], [-0.6, 5.1], [0.3, 5.2], [1, 5.2], [1.4, 5.2]], 7, 0.12, 0.6, 0.55, 2, 0.03, [0.9, 0.035, 0.02]),
  // Golden pistol: one careful shot at a time.
  11: R([[0, 0], [0.3, 2.4], [-0.3, 4.2]], 1, 0.26, 0.15, 1.2, 4, 0.1, [2.2, 0.2, 0.03]),
  // Revolver: precise first shot, big flip.
  13: R([[0, 0], [0.5, 3.2], [-0.5, 5.8], [0.4, 7.4]], 2, 0.5, 0.2, 2.2, 6, 0.3, [2.8, 0.34, 0.05]),
  // Two pistols: the hands kick in turn, so shots walk left and right.
  14: R([[-0.35, 0], [0.45, 0.5], [-0.55, 1], [0.65, 1.5], [-0.75, 1.9], [0.8, 2.3], [-0.8, 2.6], [0.8, 2.8]], 5, 0.17, 0.75, 0.6, 2.2, 0.05, [1.2, 0.08, 0.05]),
  // Heavy pistol: in the spirit of the Desert Eagle.
  15: R([[0, 0], [0.4, 2.9], [-0.6, 5.2], [0.5, 6.8], [-0.4, 7.6]], 3, 0.4, 0.25, 2.6, 7, 0.35, [2.6, 0.32, 0.05]),
  // Assault rifle: straight up, drift left, long sweep right, back left.
  18: R([[0, 0], [0.05, 0.6], [-0.1, 1.5], [0, 2.7], [0.1, 3.9], [-0.1, 5.1], [-0.5, 6.1], [-1.1, 6.8], [-1.7, 7.2], [-1.6, 7.6], [-0.7, 7.9], [0.5, 8], [1.6, 8], [2.4, 8.1], [2.9, 8.2],
    [2.8, 8.4], [3, 8.5], [3.2, 8.4], [2.6, 8.5], [1.4, 8.7], [0, 8.8], [-1.2, 8.8], [-2.1, 8.7], [-2.6, 8.7], [-2.5, 8.8], [-2.8, 8.8], [-2.4, 8.9], [-1.4, 9], [-0.3, 9], [0.6, 9]], 12, 0.15, 0.3, 2.4, 5, 0.03, [1.5, 0.05, 0.025]),
  // Grenade launcher: a dull thump; the arc does the rest.
  28: R([[0, 0], [0.2, 2], [-0.2, 3.4]], 1, 0.3, 0.3, 0.4, 0.8, 0, [3.4, 0.2, 0.03]),
};
const CALM = R([[0, 0]], 0, 0.1, 0, 0, 0, 0, [0, 0, 0]);
/** Weapons without an entry of their own keep their plain spread and get a mild kick. */
export const recoilOf = (w: WeaponDef): Recoil =>
  (w.kind === 'melee' ? CALM : (TABLE[w.id] ??= R([[0, 0], [0.2, 1], [-0.2, 1.8], [0.2, 2.4]], 2, 0.2, w.pellets > 1 ? 0 : (w.spread * 180) / Math.PI, 0.8, 2, 0.03, [1.5, 0.08, 0.02])));

const RAD = Math.PI / 180;
/** Offset of the next shot after `heat` shots, in radians right and up. */
export function kickAt(w: WeaponDef, heat: number): { x: number; y: number } {
  const { path, loop } = recoilOf(w), n = path.length, at = (i: number) => path[i < n ? i : loop + ((i - loop) % (n - loop))];
  const i = Math.floor(heat), a = at(i), b = at(i + 1), t = heat - i;
  return { x: lerp(a[0], b[0], t) * RAD, y: lerp(a[1], b[1], t) * RAD };
}

export interface Stance { vel: { x: number; z: number }; ground: boolean; ducked: boolean; zoom: boolean; heat: number }
/** Largest random error of a shot fired now, in radians. */
export function errorOf(w: WeaponDef, s: Stance): number {
  const r = recoilOf(w), speed = clamp((Math.hypot(s.vel.x, s.vel.z) / HERO.speed - 0.25) / 0.75, 0, 1); // creeping costs nothing
  let e = w.scope && !s.zoom ? r.hip ?? r.still : r.still;
  e += r.grow * Math.min(s.heat, 12);
  if (s.ground && s.ducked) e *= 0.65;
  return (e + (s.ground ? r.run * speed : r.air)) * RAD;
}

/** Where the barrel really points for this shot. */
export function shotAim(w: WeaponDef, s: Stance, seq: number, yaw: number, pitch: number): { yaw: number; pitch: number } {
  const k = kickAt(w, s.heat), e = errorOf(w, s), rand = rng(seq ^ 0x5bd1e995), a = rand() * Math.PI * 2, d = Math.sqrt(rand()) * e;
  const up = clamp(pitch + k.y + Math.sin(a) * d, -1.56, 1.56);
  return { yaw: yaw - (k.x + Math.cos(a) * d) / Math.max(0.2, Math.cos(up)), pitch: up };
}

/** One tick without a shot. */
export const cool = (w: WeaponDef, heat: number, dt: number): number => Math.max(0, heat - ((heat + 1) * dt) / recoilOf(w).calm);
