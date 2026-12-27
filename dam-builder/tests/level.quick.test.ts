import { describe, expect, it } from 'vitest';
import { MAT } from '../src/data/materials';
import { Game } from '../src/level/game';
import { TARGET } from '../src/sim/section/checks';
import { SOUND, play } from '../tools/play';

describe('level rules', () => {
  it('sand with no core or drain on a steep slope fails its checks and slides during filling', async () => {
    const g = await play({ ...SOUND, shell: MAT.SAND, core: null, drain: 'none', downSlope: 2.1 }, { conduit: 1.8, log: false });
    const c = g.analyse()!;
    expect(c.steady.fs).toBeLessThan(TARGET.steady);
    expect(c.piping).toBeLessThan(TARGET.piping);
    expect(g.phase).toBe('failed');
    expect(g.report!.title).toBe('Downstream slope failure');
  });

  it('undrained sand with flatter slopes stands, but pipes through', async () => {
    const g = await play({ ...SOUND, shell: MAT.SAND, core: null, drain: 'none', downSlope: 2.75 }, { conduit: 1.8, log: false });
    expect(g.report!.title).toBe('Piping');
  });

  it('building with the stream undiverted never finishes', async () => {
    const g = await play(SOUND, { berm: 0, log: false });
    expect(g.report!.title).toBe('Construction could not be finished');
  });

  it('an undersized conduit fails in construction', async () => {
    const g = await play(SOUND, { conduit: 0.8, log: false });
    expect(g.report!.title).toBe('Construction could not be finished');
    g.revise();
    expect(g.phase).toBe('plan');
    expect(g.conduit!.open).toBe(true);
  });

  it('a side channel can carry the stream until it is closed off', async () => {
    const g = await play(SOUND, { channel: true, berm: 2, log: false, until: 'full' });
    expect(g.phase).toBe('full');
  });

  it('undo restores ground and money, and spending is capped', async () => {
    const g = new Game(), z = g.terrain.z.slice();
    expect(g.brush([300, 160], 15, 3, MAT.CLAY)).toBeNull();
    expect(g.spent).toBeGreaterThan(0);
    g.undo();
    expect(g.spent).toBe(0);
    expect(g.terrain.z).toEqual(z);
    expect(g.layConduit([100, 160], [600, 160], 6)).toMatch(/funds/);
    expect(g.conduit).toBeNull();
  });
});
