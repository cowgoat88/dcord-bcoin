import type { SeepageResult } from './seepage';
import { damSeepage, porePressure } from './seepage';
import { criticalSlip, type Slip, type SlopeModel } from './stability';
import { materialAt, surfaceAt, toes, type Section } from './geometry';

/**
 * Target factors of safety. Commonly cited for new embankment dams (USACE EM 1110-2-1902
 * for slopes). They were entered from memory: the manual could not be reached to confirm
 * them, so check them there before relying on them for anything but play.
 */
export const TARGET = { steady: 1.5, construction: 1.3, drawdown: 1.2, piping: 3 };
/**
 * Backward erosion at a sloping or horizontal exit starts below the vertical heave gradient.
 * Game assumption: it starts at 40% of the critical gradient.
 */
export const PIPING_START = 2.5;
const FREE_DRAINING = 1e-5;

export interface Checks {
  pool: number;
  seepage: SeepageResult;
  steady: Slip;
  drawdown: Slip;
  construction: Slip;
  /** critical gradient / exit gradient, capped at 99 */
  piping: number;
}

export function runChecks(s: Section, pool: number, tail = s.ground): Checks {
  const seepage = damSeepage(s, pool, tail);
  const steady = steadySlip(s, seepage, tail);
  const [ta, tb] = toes(s), w = s.design.crestWidth / 2;
  const surface = (x: number) => surfaceAt(s, x);
  const material = (x: number, z: number) => materialAt(s, x, z);
  const base = { surface, material, floor: s.rock };
  const minDepth = depthLimit(s);

  // reservoir dropped quickly: free-draining soil empties, tight soil keeps its pressure
  const drawdown = criticalSlip({
    ...base, toe: ta, head: -w, water: -Infinity,
    wet: (x, z) => porePressure(seepage, x, z) > 0,
    pore: (x, z) => {
      const m = material(x, z);
      if (m && m.k >= FREE_DRAINING) return 0;
      return Math.min(porePressure(seepage, x, z), Math.max(0, surface(x) - z) * 9.81);
    },
  }, minDepth);

  const wet = (_x: number, z: number) => z < s.ground;
  const pore = (x: number, z: number) => {
    const m = material(x, z);
    return m ? m.ru * m.gamma * Math.max(0, surface(x) - z) : 0;
  };
  const up = criticalSlip({ ...base, toe: ta, head: -w, water: -Infinity, wet, pore }, minDepth);
  const down = criticalSlip({ ...base, toe: tb, head: w, water: -Infinity, wet, pore }, minDepth);
  return {
    pool, seepage, steady, drawdown,
    construction: up.fs < down.fs ? up : down,
    piping: seepage.exitGradient > 0.01 ? Math.min(99, seepage.critical / seepage.exitGradient) : 99,
  };
}

/** Ignore surface ravelling thinner than this; only slides that matter to the dam count. */
const depthLimit = (s: Section) => Math.max(0.6, 0.12 * (s.design.crest - s.ground));

export function steadySlip(s: Section, seepage: SeepageResult, tail: number): Slip {
  const [, tb] = toes(s);
  const model: SlopeModel = {
    surface: (x) => surfaceAt(s, x), material: (x, z) => materialAt(s, x, z), floor: s.rock,
    toe: tb, head: s.design.crestWidth / 2, water: tail,
    wet: (x, z) => porePressure(seepage, x, z) > 0, pore: (x, z) => porePressure(seepage, x, z),
  };
  return criticalSlip(model, depthLimit(s));
}
