import { expect, it } from 'vitest';
import { RULES } from '../src/level/game';
import { SOUND, play } from '../tools/play';

it('a sound design diverts, fills, holds the design flood and earns three stars', async () => {
  const g = await play(SOUND, { conduit: 1.8, log: false });
  expect(g.phase).toBe('won');
  expect(g.report!.stars).toBe(3);
  expect(g.stats.overtop).toBe(0);
  expect(g.stats.peakOut).toBeLessThan(RULES.downstreamLimit);
  const w = g.water;
  expect(w.clipped).toBeLessThan(1);
});
