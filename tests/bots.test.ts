import { expect, describe, it } from 'vitest';
import { Game } from '../server/game.ts';

describe('bots', () => {
  it('a bot match plays itself: captures, kills with every primary, no NaN, fast enough', () => {
    const g = new Game(10), kills = new Map<number, number>();
    let caps = 0;
    g.onEvent = (_, e) => { if (e.t === 'cap') caps++; if (e.t === 'kill') kills.set(e.w, (kills.get(e.w) ?? 0) + 1); };
    const t0 = performance.now(), ticks = 66 * 180;
    for (let i = 0; i < ticks; i++) {
      g.step();
      for (const p of g.players.values()) if (!Number.isFinite(p.state.pos.x + p.state.vel.y) || p.state.pos.y < -5) throw new Error('bad state');
    }
    const ms = (performance.now() - t0) / ticks;
    console.log('bots', { caps, kills: Object.fromEntries(kills), msPerTick: ms.toFixed(3), clocks: g.koth.clocks });
    expect(caps).toBeGreaterThan(0);
    for (const w of [0, 3, 8, 9]) expect(kills.get(w) ?? 0, `weapon ${w}`).toBeGreaterThan(0);
    expect(ms).toBeLessThan(5);
  }, 60000);
});
