import { MAT } from '../data/materials';
import type { Terrain } from '../sim/terrain';

export const GRID = { nx: 256, ny: 128, dx: 2.5 };
export const SLOPE = 0.025;

/** Stream centreline, m across the valley. */
export function streamY(x: number): number {
  return 160 + 22 * Math.sin(x / 85 + 0.6) * (1 - 0.65 * gorge(x));
}
/** 0 in the open valley, 1 at the narrows near x = 440 m. */
export function gorge(x: number): number { return Math.exp(-(((x - 440) / 70) ** 2)); }

/** Smooth deterministic noise so every player gets the same valley. */
function noise(x: number, y: number): number {
  return Math.sin(x * 0.061 + 1.3) * Math.cos(y * 0.073 + 0.4) * 0.5
    + Math.sin(x * 0.143 + y * 0.117) * 0.25 + Math.sin(x * 0.31 - y * 0.27 + 2) * 0.1;
}

export function buildMillCreek(t: Terrain) {
  const { nx, ny, dx } = t;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = (i + 0.5) * dx, y = (j + 0.5) * dx, k = j * nx + i;
    const g = gorge(x);
    const off = Math.abs(y - streamY(x));
    const thalweg = 100 - SLOPE * x;
    const plain = 44 - 26 * g;
    const bank = 1.7;
    let z = thalweg;
    // channel: 7 m bed, then banks up to the floodplain
    z += bank * smooth((off - 3.5) / 5);
    z += Math.max(0, off - 8.5) * 0.012;
    // valley sides, steeper at the narrows, easing off with height
    const up = Math.max(0, off - plain);
    const steep = 0.2 + 0.16 * g;
    z += 30 * (1 - Math.exp((-up * steep) / 30));
    z += noise(x, y) * Math.min(1.2, up * 0.05 + 0.12 * Math.min(1, off / 12));
    t.z[k] = z;
    const cover = off < plain ? 3.2 : Math.max(1.5, 3.2 - up * 0.02);
    t.rock[k] = z - cover;
    t.natMat[k] = off < 6.5 ? MAT.COBBLE : MAT.TURF;
  }
  t.setNative();
}
function smooth(v: number) { const c = Math.min(1, Math.max(0, v)); return c * c * (3 - 2 * c); }

/** Cells that receive the river inflow at the upstream edge. */
export function inflowCells(t: Terrain): number[] {
  const out: number[] = [];
  const yc = streamY(0) / t.dx;
  for (let j = Math.floor(yc - 2); j <= Math.floor(yc + 2); j++) out.push(j * t.nx, j * t.nx + 1);
  return out;
}

export const FLOW = {
  base: 2,
  construction: { peak: 15, rise: 480, fall: 1100 },
  flood: { peak: 60, rise: 2000, fall: 5200 },
};

/** Asymmetric hydrograph with a smooth peak and tail, m3/s. */
export function hydrograph(t: number, e: { peak: number; rise: number; fall: number }): number {
  if (t <= 0 || t >= e.rise + e.fall) return FLOW.base;
  const s = t < e.rise ? smooth(t / e.rise) : (1 - smooth((t - e.rise) / e.fall)) ** 1.3;
  return FLOW.base + (e.peak - FLOW.base) * s;
}
