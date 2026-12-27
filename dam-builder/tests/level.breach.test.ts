import { expect, it } from 'vitest';
import { SOUND, play } from '../tools/play';

it('an undersized spillway overtops and the embankment erodes through', async () => {
  const g = await play({ ...SOUND, spillwayWidth: 5, spillwayCrest: 97.9 }, { conduit: 1.8, log: false });
  expect(g.phase).toBe('failed');
  expect(g.report!.title).toBe('Overtopped and breached');
  expect(g.stats.overtop).toBeGreaterThan(0.05);
});
