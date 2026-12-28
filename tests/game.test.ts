import { describe, expect, it } from 'vitest';
import { BTN, cleanLoadout, DEFAULT_LOADOUT, HERO, type Loadout } from '../shared/defs.ts';
import { dist, v3 } from '../shared/math.ts';
import { type Cmd, newState } from '../shared/movement.ts';
import { decodeCmds, decodeSnapshot, encodeCmds, encodeSnapshot, type GameEvent, type Snapshot } from '../shared/protocol.ts';
import { Game, type Player } from '../server/game.ts';

const cmd = (p: Player, c: Partial<Cmd> = {}): Cmd => ({ seq: p.ack + 1, buttons: 0, yaw: 0, pitch: 0, slot: 0, viewTick: 1e6, ...c });
const put = (p: Player, x: number, y: number, z: number) => { p.state.pos = v3(x, y, z); p.state.vel = v3(); p.history = []; };
const open = { x: 700, z: 900 }; // clear ground on the flank

describe('protocol', () => {
  it('round-trips commands and rejects malformed ones', () => {
    const c: Cmd = { seq: 77, buttons: 321, yaw: 1.5, pitch: -0.5, slot: 2, viewTick: 1234.5 };
    expect(decodeCmds(encodeCmds([c, { ...c, seq: 78 }]))![1]).toEqual({ ...c, seq: 78 });
    expect(decodeCmds(new ArrayBuffer(7))).toBeNull();
    expect(decodeCmds(new ArrayBuffer(0))).toBeNull();
    expect(decodeCmds(encodeCmds([{ ...c, yaw: NaN }]))).toBeNull();
  });
  it('round-trips snapshots', () => {
    const st = newState([8, 3, 6], 1, v3(10.5, 20, -30));
    const s: Snapshot = { tick: 9, ack: 8, self: { health: 200, state: { ...st, next: 0.5 } }, players: [{ id: 3, flags: 17, weapon: 6, health: 300, pos: v3(1.5, 2, -2500.25), vel: v3(-400, 0, 9), yaw: 3, pitch: -1 }] };
    const r = decodeSnapshot(encodeSnapshot(s));
    expect(r.self).toEqual(s.self);
    expect(r.players[0].pos).toEqual(s.players[0].pos);
    expect(r.players[0].yaw).toBeCloseTo(3, 3);
    expect(r.players[0].pitch).toBeCloseTo(-1, 3);
  });
});

describe('loadout', () => {
  it('allows guns only in slots 1-2 and melee only in slot 3, whatever a modified client sends', () => {
    expect(cleanLoadout([9, 3, 8])).toEqual([9, 3, 5]);
    expect(cleanLoadout([10, 5, 9])).toEqual([0, 1, 5]);
    expect(cleanLoadout([5, 0, 10])).toEqual([1, 0, 10]);
  });
  it('accepts valid sets and rejects malformed ones', () => {
    expect(cleanLoadout([9, 3, 10])).toEqual([9, 3, 10]);
    // Old saves may name weapons that are switched off: only those are replaced.
    expect(cleanLoadout([6, 3, 2])).toEqual([0, 3, 5]);
    for (const bad of [null, 'x', [1, 2], [1, 1, 2], [0, 1, 99], [0, 1, -1], [0, 1, 1.5], [0, '1', 2]]) expect(cleanLoadout(bad)).toEqual(DEFAULT_LOADOUT);
  });
});

describe('game', () => {
  const L = (first: number): Loadout => [first, first === 1 ? 0 : 1, 2]; // given weapon in hand
  const duel = (a: number, b: number) => {
    const g = new Game(0), ev: GameEvent[] = [];
    g.onEvent = (_, e) => ev.push(e);
    const p = g.addPlayer('a', L(a), 0)!, q = g.addPlayer('b', L(b), 1)!;
    p.state.next = 0;
    return { g, p, q, ev };
  };

  it('head shots from a scoped rifle crit, body shots do not', () => {
    for (const [dy, crit] of [[0, true], [-30, false]] as const) {
      const { g, p, q, ev } = duel(8, 6);
      put(p, open.x, 0, open.z);
      put(q, open.x, 0, open.z - 500);
      p.state.zoom = true;
      p.state.charge = 0.5;
      const pitch = Math.atan2(dy, 500);
      g.pushCmds(p, [cmd(p, { buttons: BTN.FIRE, pitch })]);
      g.step();
      const hit = ev.find(e => e.t === 'hit');
      expect(hit?.t === 'hit' && hit.crit).toBe(crit);
    }
  });

  it('lag compensation hits where the target was on screen', () => {
    for (const [view, hits] of [[-20, true], [0, false]] as const) {
      const { g, p, q, ev } = duel(8, 3);
      put(p, open.x, 0, open.z);
      p.state.zoom = true; // no random error through the scope
      for (let i = 0; i < 40; i++) {
        q.state.pos = v3(open.x + i * 6, 0, open.z - 500);
        g.step();
      }
      // Always aim where the target was 20 ticks ago; only the matching view tick may hit.
      const at = open.x + 19 * 6;
      g.pushCmds(p, [cmd(p, { buttons: BTN.FIRE, yaw: -Math.atan2(at - open.x, 500), pitch: -0.06, viewTick: g.tick + view })]);
      g.step();
      expect(ev.some(e => e.t === 'hit')).toBe(hits);
    }
  });

  it('walls stop bullets', () => {
    const { g, p, q, ev } = duel(8, 3);
    put(p, 200, 0, 700);
    put(q, 200, 0, 1050);
    g.pushCmds(p, [cmd(p, { buttons: BTN.FIRE, yaw: Math.PI })]);
    g.step();
    expect(ev.some(e => e.t === 'hit')).toBe(false);
  });

  it('crouch rocket jump flies high, costs health and does not kill', () => {
    const jump = (duck: boolean) => {
      const { g, p } = duel(3, 3);
      put(p, open.x, 0, open.z);
      let top = 0;
      for (let i = 0; i < 120; i++) {
        const b = (i > 5 ? BTN.JUMP : 0) | (duck && i > 5 ? BTN.DUCK : 0) | (i === 6 ? BTN.FIRE : 0);
        g.pushCmds(p, [cmd(p, { buttons: b, pitch: -1.5 })]);
        g.step();
        top = Math.max(top, p.state.pos.y);
      }
      return { top, hp: p.health };
    };
    const a = jump(false), b = jump(true);
    console.log('rocket jump', a, b);
    expect(a.top).toBeGreaterThan(150);
    expect(b.top).toBeGreaterThan(a.top);
    expect(b.top).toBeLessThan(700);
    expect(b.hp).toBeGreaterThan(95);
    expect(b.hp).toBeLessThan(175);
  });

  it('a speed hacker flooding commands gains nothing in the long run', () => {
    const { g, p } = duel(0, 3);
    put(p, open.x, 0, 700);
    for (let i = 0; i < 100; i++) {
      g.pushCmds(p, Array.from({ length: 5 }, (_, j) => cmd(p, { seq: i * 5 + j + 1, buttons: BTN.BACK })));
      g.step();
    }
    expect(p.state.pos.z - 700).toBeLessThan(HERO.speed * 0.9 * 0.015 * 130);
  });

  it('enemy team cannot walk through the spawn door, own team can', () => {
    for (const team of [0, 1]) {
      const { g, p, q } = duel(0, 0);
      const me = team ? q : p;
      put(me, 288, 0, 2100);
      for (let i = 0; i < 60; i++) { g.pushCmds(me, [cmd(me, { buttons: BTN.BACK })]); g.step(); }
      expect(me.state.pos.z > 2200).toBe(team === 1);
    }
  });

  it('a new loadout applies at once on base and after respawn elsewhere', () => {
    const { g, p } = duel(3, 3);
    g.setLoadout(p, [6, 8, 5]);
    expect(p.state.loadout).toEqual([6, 8, 5]);
    put(p, open.x, 0, open.z);
    g.setLoadout(p, [1, 3, 2]);
    expect(p.state.loadout).toEqual([6, 8, 5]);
    g.spawn(p);
    expect(p.state.loadout).toEqual([1, 3, 2]);
  });
});
