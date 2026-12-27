/** Scripted run for tuning: npx vite-node tools/play.ts */
import { Game, type Phase } from '../src/level/game';
import type { DamDesign } from '../src/sim/section/geometry';
import { MAT } from '../src/data/materials';
import { streamY } from '../src/level/millCreek';

export async function play(d: Partial<DamDesign>, o: { conduit?: number; channel?: boolean; berm?: number; x?: number; log?: boolean; until?: Phase } = {}) {
  const g = new Game(), x = o.x ?? 440, say = (...a: unknown[]) => o.log !== false && console.log(...a);
  const need = (e: string | null) => { if (e) throw new Error(e); };
  need(g.setAxis([x, 130], [x, 190]));
  need(g.setDesign({ ...g.design, ...d }, 0.5));
  if (o.conduit) need(g.layConduit([x - 62, streamY(x - 62)], [x + 46, streamY(x + 46)], o.conduit));
  const c = g.analyse()!, l = g.layout!;
  say(`H ${(l.design.crest - l.section.ground).toFixed(1)} len ${l.length.toFixed(0)} fill ${l.fill.toFixed(0)} cut ${l.cut.toFixed(0)} cost ${l.cost.toFixed(0)} other ${g.spent.toFixed(0)} storage ${g.storageAt(l.design.spillwayCrest).volume.toFixed(0)}`, l.warnings);
  say(`steady ${c.steady.fs.toFixed(2)} constr ${c.construction.fs.toFixed(2)} drawdown ${c.drawdown.fs.toFixed(2)} piping ${c.piping.toFixed(2)} q ${c.seepage.q.toExponential(1)}`);
  if (o.channel) {
    const side: [number, number] = [x - 45, streamY(x - 45) + 17];
    need(g.channel([x - 80, streamY(x - 80)], side, 5, 1.8));
    const low: [number, number] = [x + 32, streamY(x + 32) + 17];
    need(g.channel(side, low, 5, 1.8));
    need(g.channel(low, [x + 60, streamY(x + 60)], 5, 1.8));
  }
  if (o.berm !== 0) need(g.berm([x - 50, 125], [x - 50, o.channel ? streamY(x - 50) + 8 : 195], o.berm ?? 3, MAT.CLAY));
  need(g.startBuild());
  let phase: Phase = g.phase;
  const t0 = performance.now(), tEnd = 40000; let total = 0;
  while (total < tEnd) {
    total += g.advance(100);
    await new Promise((r) => setImmediate(r)); // keep the test runner responsive
    if (g.phase !== phase) {
      say(`${phase} -> ${g.phase} t=${total.toFixed(0)} wall ${((performance.now() - t0) / 1000).toFixed(1)}s pool ${g.pool.toFixed(2)} rework ${g.stats.rework.toFixed(0)}`);
      phase = g.phase;
      if (phase === o.until) return g;
      if (phase === 'built') need(g.startFill());
      else if (phase === 'full') need(g.startFlood());
      else if (phase === 'won' || phase === 'failed') break;
      phase = g.phase;
    }
  }
  say(phase, g.report, 'scour', g.phase === 'won' ? g.downstreamScour() : '', { ...g.stats, clock: g.clock, spent: Math.round(g.spent) });
  return g;
}
export const SOUND = { crest: 99.4, spillwayCrest: 96.8, spillwayWidth: 20, core: MAT.CLAY, drain: 'blanket' as const, upSlope: 3.8 };
const cases: Record<string, () => unknown> = {
  sound: () => play(SOUND, { conduit: 1.8 }),
  narrow: () => play({ ...SOUND, spillwayWidth: 5, spillwayCrest: 97.9 }, { conduit: 1.8 }),
  nodivert: () => play(SOUND, { berm: 0 }),
  nocoffer: () => play(SOUND, { conduit: 1.8, berm: 0 }),
  sand: () => play({ ...SOUND, shell: MAT.SAND, core: null, drain: 'none' }, { conduit: 1.8 }),
  channel: () => play(SOUND, { channel: true, berm: 2 }),
  small: () => play(SOUND, { conduit: 0.8 }),
  pipe: () => play({ ...SOUND, shell: MAT.SAND, core: null, drain: 'none', downSlope: 2.75 }, { conduit: 1.8 }),
  silt: () => play({ ...SOUND, core: null, drain: 'none' }, { conduit: 1.8 }),
};
const pick = process.env.VITEST ? '' : process.argv[2];
if (pick && cases[pick]) { console.log('===', pick); cases[pick](); }
