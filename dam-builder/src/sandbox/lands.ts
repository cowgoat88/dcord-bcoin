import { MAT } from '../data/materials';
import { GRID, buildMillCreek, inflowCells, streamY } from '../level/millCreek';
import type { Terrain } from '../sim/terrain';

export type LandId = 'plain' | 'valley';
export interface Land {
  name: string;
  build: (t: Terrain) => void;
  sources: (t: Terrain) => number[];
  flow: number;
  /** what the scene needs to dress the land */
  river: (x: number) => number;
  /** may a tree stand here? 0..1 density */
  trees: (x: number, y: number) => number;
  houses: [number, number][];
}

const LX = GRID.nx * GRID.dx;
const plainY = (x: number) => 158 + 34 * Math.sin(x / 78 + 0.4) + 9 * Math.sin(x / 31);
const smooth = (v: number) => { const c = Math.min(1, Math.max(0, v)); return c * c * (3 - 2 * c); };
const rough = (x: number, y: number) =>
  Math.sin(x * 0.047 + 1.1) * Math.cos(y * 0.059 + 0.3) * 0.5 + Math.sin(x * 0.11 + y * 0.083) * 0.3 + Math.sin(x * 0.23 - y * 0.19) * 0.2;
/** Distance outside the loose river belt, m; negative inside it. */
const outside = (x: number, y: number) => {
  const mid = 160 + 10 * Math.sin(x / 120);
  return Math.abs(y - mid) - (98 + 14 * Math.sin(x / 70 + (y > mid ? 2 : 0)));
};

function buildPlain(t: Terrain) {
  const { nx, ny, dx } = t;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = (i + 0.5) * dx, y = (j + 0.5) * dx, k = j * nx + i;
    const off = Math.abs(y - plainY(x)), out = outside(x, y);
    let z = 98 - 0.005 * x + 1.3 * smooth((off - 6) / 7);
    // faint old channels and bars across the plain
    z += (0.35 * rough(x, y) - 0.45 * Math.exp(-(((y - plainY(x + 150) - 38) / 7) ** 2))) * smooth((off - 12) / 14);
    if (out > 0) z += 1.6 * smooth(out / 8) + 15 * (1 - Math.exp(-Math.max(0, out - 10) / 42)) + rough(x, y) * Math.min(1.5, out * 0.05);
    t.z[k] = z;
    t.rock[k] = z - (out > 0 ? 5 : 8);
    t.natMat[k] = out > 2 || (off > 26 && rough(x * 1.7, y * 1.9) > 0.32) ? MAT.TURF : MAT.SAND;
    // a rock sill keeps the river from cutting back from the map edge
    if (i >= nx - 3) t.rock[k] = z;
  }
  t.setNative();
}

export const LANDS: Record<LandId, Land> = {
  plain: {
    name: 'River plain', build: buildPlain, flow: 14, river: plainY,
    sources: (t) => {
      const out: number[] = [], c = plainY(0) / t.dx;
      for (let j = Math.floor(c - 3); j <= Math.floor(c + 3); j++) out.push(j * t.nx, j * t.nx + 1);
      return out;
    },
    trees: (x, y) => (outside(x, y) > 9 ? 0.7 : 0),
    houses: ([[352, 74], [366, 68], [383, 73], [370, 84], [396, 82], [357, 90], [388, 95]] as [number, number][]),
  },
  valley: {
    name: 'Mill Creek valley', build: buildMillCreek, flow: 4, sources: inflowCells, river: streamY,
    trees: (x, y) => { const off = Math.abs(y - streamY(x)); return off < 42 ? 0 : (off - 30) / 90; },
    houses: ([[592, 30], [606, 26], [621, 31], [598, -30], [614, -27], [628, -33], [584, -36], [610, 41]] as [number, number][])
      .filter(([x]) => x < LX).map(([x, o]) => [x, streamY(x) + o]),
  },
};
