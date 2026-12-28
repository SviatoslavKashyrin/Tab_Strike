import { describe, expect, it } from 'vitest';
import { BTN, INTERMISSION, TICK, WEAPONS } from '../shared/defs.ts';
import { v3 } from '../shared/math.ts';
import { buildLadder, GUN, maxHealth, MODES } from '../shared/modes.ts';
import type { GameEvent } from '../shared/protocol.ts';
import { Game, type Player } from '../server/game.ts';

const setup = (mode: string, n = 3, voting = false) => {
  const g = new Game(0, mode, voting), ev: GameEvent[] = [];
  g.onEvent = (_, e) => ev.push(e);
  const ps = Array.from({ length: n }, (_, i) => g.addPlayer(`p${i}`, [3, 0, 2], i % 2)!);
  return { g, ev, ps };
};
const kill = (g: Game, by: Player, e: Player, w = by.gun, dmg = 9999) => {
  if (!e.alive) g.spawn(e);
  e.shieldUntil = 0;
  g.damage(e, by, dmg, v3(), { w: WEAPONS[w], crit: false, push: v3() });
};
const run = (g: Game, sec: number) => { for (let i = 0; i < sec / TICK; i++) g.step(); };

describe('mode table', () => {
  it('is well formed: weapon ids match their index and every ladder has the right length', () => {
    WEAPONS.forEach((w, i) => { expect(w.id).toBe(i); if (w.kind === 'rocket') expect(w.proj, w.name).toBeDefined(); });
    for (const m of MODES) {
      for (const w of [...m.pool, ...m.finals]) expect(WEAPONS[w], `${m.id} ${w}`).toBeDefined();
      if (m.kind === 'ladder') expect(buildLadder(m), m.id).toHaveLength(m.goal);
    }
    expect(new Set(MODES.map(m => m.id)).size).toBe(MODES.length);
  });
});

describe('gun ladder', () => {
  it('a kill gives the next weapon, and only a golden knife kill wins Standard', () => {
    const { g, ps: [a, b] } = setup('standard');
    for (let i = 0; i < 31; i++) {
      expect(a.lvl).toBe(i);
      kill(g, a, b);
      expect(a.state.loadout[0]).toBe(a.gun);
    }
    expect(a.gun).toBe(GUN.GOLD_KNIFE);
    kill(g, a, b, GUN.GOLD_GUN);
    expect(g.match.over).toBe(false);
    kill(g, a, b, GUN.GOLD_KNIFE);
    expect(g.match).toMatchObject({ over: true, winner: a.id, winTeam: a.team });
  });
  it('an assist also moves up, but never wins', () => {
    const { g, ps: [a, b, c] } = setup('standard');
    kill(g, a, b, a.gun, 60);
    kill(g, c, b);
    expect([a.lvl, c.lvl]).toEqual([1, 1]);
    a.lvl = 31;
    kill(g, a, b, GUN.GOLD_KNIFE, 60);
    kill(g, c, b);
    expect(a.lvl).toBe(31);
    expect(g.match.over).toBe(false);
  });
  it('rotation changes everyone to the same new gun after 20 seconds', () => {
    const { g, ps } = setup('rotation'), old = ps[0].gun;
    run(g, 20.1);
    expect(ps[0].gun).not.toBe(old);
    expect(new Set(ps.map(p => p.gun)).size).toBe(1);
  });
  it('headshot mode ignores body hits', () => {
    for (const [dy, hit] of [[0, true], [-30, false]] as const) {
      const { g, ev, ps: [a, b] } = setup('heads', 2);
      for (const [p, z] of [[a, 900], [b, 600]] as const) { p.state.pos = v3(700, 0, z); p.state.vel = v3(); p.shieldUntil = 0; }
      a.state.loadout = [26, 26, 2]; a.state.clip = [10, 10, 0]; a.state.next = 0;
      g.pushCmds(a, [{ seq: 1, buttons: BTN.FIRE, yaw: 0, pitch: Math.atan2(dy, 300), slot: 0, viewTick: 1e6 }]);
      g.step();
      expect(ev.some(e => e.t === 'hit')).toBe(hit);
    }
  });
});

describe('teams and special sides', () => {
  it('free-for-all players are all enemies, team mates are not', () => {
    const f = setup('ffa'), t = setup('standard');
    expect(f.g.foe(f.ps[0], f.ps[2])).toBe(true);
    expect(t.g.foe(t.ps[0], t.ps[2])).toBe(t.ps[0].team !== t.ps[2].team);
  });
  it('killing the juggernaut makes you the juggernaut', () => {
    const { g, ps } = setup('jugg');
    g.startMatch(g.match.mode);
    const j = ps.find(p => p.team === 0)!, h = ps.find(p => p.team === 1)!;
    expect([j.health, ps.filter(p => p.team === 0).length]).toEqual([500, 1]);
    kill(g, j, h);
    expect(j.lvl).toBe(1);
    kill(g, h, j);
    expect([h.team, h.health, h.gun, j.team]).toEqual([0, 500, GUN.MINIGUN, 1]);
  });
  it('clown victims change sides, and clowns win when nobody is left', () => {
    const { g, ps } = setup('infect', 4);
    g.startMatch(g.match.mode);
    const c = ps.find(p => p.team === 0)!;
    for (const p of ps) if (p.team === 1) kill(g, c, p);
    g.step();
    expect(g.match).toMatchObject({ over: true, winTeam: 0 });
  });
  it('survivors win when the clock runs out', () => {
    const { g } = setup('infect', 4);
    g.startMatch(g.match.mode);
    run(g, 121);
    expect(g.match).toMatchObject({ over: true, winTeam: 1 });
  });
});

describe('match cycle', () => {
  it('the vote picks the next mode, and scores start from zero', () => {
    const { g, ps } = setup('snow', 4, true);
    kill(g, ps[0], ps[1]);
    run(g, 121);
    expect(g.match.over).toBe(true);
    expect(g.match.winTeam).toBe(ps[0].team);
    const want = g.match.vote[2];
    g.castVote(ps[0], 2);
    g.castVote(ps[1], 7);
    run(g, INTERMISSION + 0.1);
    expect(g.match).toMatchObject({ over: false, mode: want });
    for (const p of ps) expect([p.lvl, p.k, p.health]).toEqual([0, 0, maxHealth(g.mode, p.team)]);
  });
  it('every mode can follow every other with bots', () => {
    const g = new Game(10);
    for (let i = 0; i < MODES.length; i++) for (const j of [i, (i + 7) % MODES.length, MODES.length - 1]) {
      g.startMatch(j);
      run(g, 0.3);
      expect(g.players.size).toBe(10);
    }
  });
});

describe('fixed bugs', () => {
  it('tapping fire works although a reload has begun', () => {
    const { g, ev, ps: [a] } = setup('koth', 1);
    a.loadout = [9, 0, 2];
    g.spawn(a);
    for (let i = 0; i < 333; i++) { g.pushCmds(a, [{ seq: i + 1, buttons: i % 17 < 3 ? BTN.FIRE : 0, yaw: 0, pitch: 0, slot: 0, viewTick: g.tick }]); g.step(); }
    expect(ev.filter(e => e.t === 'shot').length).toBeGreaterThan(17);
  });
  it('a network stall does not leave lasting input lag', () => {
    const { g, ps: [a] } = setup('koth', 1);
    let seq = 0;
    const c = () => ({ seq: ++seq, buttons: 0, yaw: 0, pitch: 0, slot: 0, viewTick: g.tick });
    const late = Array.from({ length: 66 }, () => { g.step(); return c(); });
    g.pushCmds(a, late);
    for (let i = 0; i < 200; i++) { g.pushCmds(a, [c()]); g.step(); }
    expect(a.queue.length).toBeLessThan(3);
  });
});
