import { describe, expect, it } from 'vitest';
import { extrude, World } from '../shared/collision.ts';
import { BTN, TICK } from '../shared/defs.ts';
import { v3 } from '../shared/math.ts';
import { type Cmd, newState, type PlayerState, stepPlayer } from '../shared/movement.ts';

const slab = extrude([[-9000, -9000], [9000, -9000], [9000, 9000], [-9000, 9000]], 'y', -64, 0, 'x');
const boxAt = (x0: number, z0: number, x1: number, z1: number, h: number) => extrude([[x0, z0], [x1, z0], [x1, z1], [x0, z1]], 'y', 0, h, 'x');
const run = (w: World, s: PlayerState, n: number, f: (i: number) => Partial<Cmd>) => {
  for (let i = 0; i < n; i++) stepPlayer(w, s, { seq: i, buttons: 0, yaw: 0, pitch: 0, slot: 0, viewTick: 0, ...f(i) });
};
const speed = (s: PlayerState) => Math.hypot(s.vel.x, s.vel.z);

describe('Source movement', () => {
  const flat = new World([slab]);

  it('reaches exactly running speed on the ground and stops through friction', () => {
    const s = newState([3, 0, 8], 0, v3());
    run(flat, s, 100, () => ({ buttons: BTN.FWD }));
    expect(speed(s)).toBeCloseTo(300, 0);
    run(flat, s, 100, () => ({}));
    expect(speed(s)).toBe(0);
  });

  it('diagonal running is not faster', () => {
    const s = newState([3, 0, 8], 0, v3());
    run(flat, s, 100, () => ({ buttons: BTN.FWD | BTN.RIGHT }));
    expect(speed(s)).toBeCloseTo(300, 0);
  });

  it('jump apex is v²/2g', () => {
    const s = newState([3, 0, 8], 0, v3());
    let top = 0;
    run(flat, s, 80, i => { top = Math.max(top, s.pos.y); return { buttons: i > 5 ? BTN.JUMP : 0 }; });
    expect(top).toBeGreaterThan(50);
    expect(top).toBeLessThan(53);
    expect(s.ground).toBe(true); // holding jump does not auto-hop
  });

  it('air strafing gains speed, holding forward does not', () => {
    const go = (strafe: boolean) => {
      const s = newState([3, 0, 8], 0, v3(0, 2000, 0));
      s.vel.z = -240;
      let yaw = 0;
      run(flat, s, 66, () => { if (strafe) yaw += 1.6 * TICK; return { yaw, buttons: strafe ? BTN.LEFT : BTN.FWD }; });
      return speed(s);
    };
    expect(go(false)).toBeCloseTo(240, 0);
    expect(go(true)).toBeGreaterThan(270);
  });

  it('climbs 18-unit steps but not 19-unit ones', () => {
    for (const [h, up] of [[18, true], [19, false]] as const) {
      const s = newState([3, 0, 8], 0, v3());
      run(new World([slab, boxAt(-200, -400, 200, -100, h)]), s, 100, () => ({ buttons: BTN.FWD }));
      expect(s.pos.y > 10).toBe(up);
    }
  });

  it('crouch jumping reaches ledges a plain jump cannot', () => {
    const go = (duck: boolean) => {
      const s = newState([3, 0, 8], 0, v3(0, 0, -60));
      run(new World([slab, boxAt(-200, -400, 200, -100, 64)]), s, 60, i => ({ buttons: BTN.FWD | (i > 2 ? BTN.JUMP : 0) | (duck && i > 4 ? BTN.DUCK : 0) }));
      return s.pos.y;
    };
    expect(go(false)).toBeLessThan(5);
    expect(go(true)).toBeGreaterThan(60);
  });

  it('slides along walls instead of sticking, and never enters them', () => {
    const s = newState([3, 0, 8], 0, v3());
    run(new World([slab, boxAt(-4000, -400, 4000, -100, 300)]), s, 100, () => ({ buttons: BTN.FWD, yaw: -0.7 }));
    expect(s.pos.x).toBeGreaterThan(150);
    expect(s.pos.z).toBeGreaterThan(-76.01);
  });

  it('player has exactly one extra jump', () => {
    const s = newState([3, 0, 8], 0, v3());
    let jumps = 0;
    for (let i = 0; i < 60; i++) stepPlayer(flat, s, { seq: i, buttons: i > 3 && i % 10 < 5 ? BTN.JUMP : 0, yaw: 0, pitch: 0, slot: 0, viewTick: 0 }, { jump: () => jumps++ });
    expect(jumps).toBe(2);
  });

  it('swapping weapons back and forth does not skip a cooldown', () => {
    const s = newState([8, 0, 2], 0, v3()), shots: number[] = [];
    for (let i = 0; i < 200; i++) {
      const slot = shots.length && i === shots[0] + 1 ? 1 : 0;
      stepPlayer(flat, s, { seq: i, buttons: BTN.FIRE, yaw: 0, pitch: 0, slot, viewTick: 0 }, { fire: () => shots.push(i) });
    }
    expect((shots[1] - shots[0]) * TICK).toBeGreaterThan(1.45);
  });
});
