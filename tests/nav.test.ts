import { expect, describe, it } from 'vitest';
import { dist, v3 } from '../shared/math.ts';
import { MAPS } from '../shared/map.ts';
import { Game } from '../server/game.ts';

describe('map and bots', () => {
  it('every map: bots can reach all pickups', () => {
    MAPS.forEach((m, i) => {
      const g = new Game(0, 'ffa', false, i);
      for (const k of g.map.pickups) {
        const path = g.nav.path(g.map.spawns[0][0], k.pos);
        expect(path.length, m.id).toBeGreaterThan(0);
        expect(dist(path.at(-1)!.pos, k.pos), `${m.id} ${JSON.stringify(k.pos)}`).toBeLessThan(75);
      }
    });
  });
  it('nav connects both spawns, the point, perches and pickups', () => {
    const g = new Game(0);
    const goals = [v3(0, 56, 0), ...g.map.pickups.map(p => p.pos), ...g.map.perches.flat()];
    for (const t of [0, 1] as const) for (const goal of goals) {
      const path = g.nav.path(g.map.spawns[t][0], goal);
      expect(path.length, JSON.stringify(goal)).toBeGreaterThan(0);
      expect(dist(path.at(-1)!.pos, goal), JSON.stringify(goal)).toBeLessThan(75);
    }
  });
});
