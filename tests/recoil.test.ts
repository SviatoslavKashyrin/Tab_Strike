import { describe, expect, it } from 'vitest';
import { extrude, World } from '../shared/collision.ts';
import { BTN, isActive, TICK, WEAPONS } from '../shared/defs.ts';
import { v3 } from '../shared/math.ts';
import { newState, stepPlayer } from '../shared/movement.ts';
import { decodeSnapshot, encodeSnapshot } from '../shared/protocol.ts';
import { errorOf, kickAt, shotAim } from '../shared/recoil.ts';

const flat = new World([extrude([[-9000, -9000], [9000, -9000], [9000, 9000], [-9000, 9000]], 'y', -64, 0, 'x')]);
const DEG = 180 / Math.PI, still = { vel: v3(), ground: true, ducked: false, zoom: true, heat: 0 };
const GUNS = WEAPONS.filter(w => isActive(w.id) && w.kind !== 'melee');
/** Hold the trigger, then let go; returns the state and where the shots went. */
const spray = (id: number, hold: number, rest = 0) => {
  const s = newState([id, id, 5], 0, v3(0, 1, 0)), shots: { yaw: number; pitch: number; heat: number }[] = [];
  for (let i = 0; i < (hold + rest) / TICK; i++) stepPlayer(flat, s, { seq: i, buttons: i * TICK < hold ? BTN.FIRE : 0, yaw: 0, pitch: 0, slot: 0, viewTick: 0 }, { fire: x => shots.push({ yaw: x.yaw, pitch: x.pitch, heat: s.heat }) });
  return { s, shots };
};

describe('recoil', () => {
  it('every gun has its own: no two share a pattern, and the first shot of a burst goes straight', () => {
    expect(new Set(GUNS.map(w => JSON.stringify([1, 2, 3].map(h => kickAt(w, h))))).size).toBe(GUNS.length);
    for (const w of GUNS) if (w.id !== 14) expect(kickAt(w, 0), w.name).toEqual({ x: 0, y: 0 });
  });
  it('a rifle spray climbs, then sways, and the weapon settles within a second', () => {
    const { s, shots } = spray(18, 2.5, 1), up = shots.map(x => x.pitch * DEG);
    expect(shots.length).toBeGreaterThan(18);
    expect(up[0]).toBeLessThan(0.5);
    expect(up[9]).toBeGreaterThan(6);
    const side = shots.map(x => -x.yaw * DEG);
    expect(Math.min(...side)).toBeLessThan(-1.2);
    expect(Math.max(...side)).toBeGreaterThan(2.2);
    expect(s.heat).toBe(0);
  });
  it('slow weapons come back to the aim between shots', () => {
    for (const id of [3, 4, 8, 28, 38]) for (const x of spray(id, 4).shots) expect(x.heat, WEAPONS[id].name).toBeLessThan(0.01);
  });
  it('running and jumping spoil the aim, crouching steadies it, rockets do not care', () => {
    const w = WEAPONS[18], e = (o: object) => errorOf(w, { ...still, ...o });
    expect(e({ ducked: true })).toBeLessThan(e({}));
    expect(e({ vel: v3(300, 0, 0) })).toBeGreaterThan(e({}) * 4);
    expect(e({ ground: false })).toBeGreaterThan(e({ vel: v3(300, 0, 0) }));
    expect(errorOf(WEAPONS[3], { ...still, ground: false })).toBe(0);
    expect(errorOf(WEAPONS[8], still)).toBe(0);
    expect(errorOf(WEAPONS[8], { ...still, zoom: false })).toBeGreaterThan(0.03);
  });
  it('a client that picks up the state from a snapshot mid-spray predicts the same bullets', () => {
    for (const w of GUNS) {
      const run = (net: boolean) => {
        let s = newState([w.id, w.id, 5], 0, v3(0, 1, 0));
        const out: number[] = [];
        for (let i = 0; i < 200; i++) {
          if (net && i % 3 === 0) s = decodeSnapshot(encodeSnapshot({ tick: i, ack: i, self: { health: 100, state: s }, players: [] })).self!.state;
          stepPlayer(flat, s, { seq: i, buttons: BTN.FIRE | BTN.FWD, yaw: 0, pitch: 0, slot: 0, viewTick: 0 }, { fire: x => out.push(x.yaw, x.pitch) });
        }
        return out;
      };
      const a = run(false), b = run(true);
      expect(b.length, w.name).toBe(a.length);
      a.forEach((x, i) => expect(b[i], w.name).toBeCloseTo(x, 3));
    }
  });
  it('stays finite after any burst and when looking straight up', () => {
    for (const w of GUNS) for (const heat of [0, 7.5, 500]) for (const pitch of [-1.56, 1.56]) {
      const a = shotAim(w, { ...still, heat }, 3, 1, pitch);
      expect(Number.isFinite(a.yaw) && Math.abs(a.pitch) <= 1.56).toBe(true);
    }
  });
});
