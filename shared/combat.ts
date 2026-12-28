import { type Trace, shotMask, type World } from './collision.ts';
import { rng, rightDir, viewDir, mad, norm, sub, type Vec3, v3, dist, add } from './math.ts';
import type { WeaponDef } from './defs.ts';
import { ROCKET_SPEED } from './defs.ts';

export const SHOT_RANGE = 8192;

/** Pellet directions. The first pellet of a shotgun blast is always dead centre. */
export function pelletDirs(w: WeaponDef, seq: number, yaw: number, pitch: number): Vec3[] {
  const f = viewDir(yaw, pitch), r = rightDir(yaw), u = viewDir(yaw, pitch + Math.PI / 2);
  const rand = rng(seq);
  return Array.from({ length: w.pellets }, (_, i) => {
    if (w.spread === 0 || (i === 0 && w.pellets > 4)) return f;
    const a = rand() * Math.PI * 2, d = Math.sqrt(rand()) * w.spread;
    return norm(add(f, add(mad(v3(), r, Math.cos(a) * d), mad(v3(), u, Math.sin(a) * d))));
  });
}

/** Rockets leave from the right shoulder and converge on whatever is under the crosshair. */
export function rocketLaunch(world: World, eye: Vec3, yaw: number, pitch: number, team: number): { o: Vec3; v: Vec3 } {
  const f = viewDir(yaw, pitch), r = rightDir(yaw), u = viewDir(yaw, pitch + Math.PI / 2);
  const aim: Trace = world.ray(eye, mad(eye, f, 2000), shotMask(team));
  const want = mad(mad(mad(eye, f, 23), r, 12), u, -3);
  const o = world.trace(eye, want, 2, 2, shotMask(team)).end;
  const d = dist(eye, aim.end) > 40 ? norm(sub(aim.end, o)) : f;
  return { o, v: v3(d.x * ROCKET_SPEED, d.y * ROCKET_SPEED, d.z * ROCKET_SPEED) };
}

/** Distance falloff: full ramp up at 0, neutral at 512, full falloff from 1024. */
export function rampDamage(w: WeaponDef, d: number): number {
  const [near, far] = w.ramp;
  return d < 512 ? near + (1 - near) * (d / 512) : 1 + (far - 1) * Math.min(1, (d - 512) / 512);
}
