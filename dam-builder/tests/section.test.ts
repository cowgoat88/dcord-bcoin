import { describe, expect, it } from 'vitest';
import { MAT, MATERIALS, type Material } from '../src/data/materials';
import type { DamDesign, Section } from '../src/sim/section/geometry';
import { damSeepage, solveHead } from '../src/sim/section/seepage';
import { criticalSlip } from '../src/sim/section/stability';

const design = (o: Partial<DamDesign> = {}): DamDesign => ({
  crest: 100, crestWidth: 5, upSlope: 3, downSlope: 2.5, shell: MAT.SILT, core: null, coreWidth: 3, drain: 'none',
  facing: null, spillwayWidth: 20, spillwayCrest: 98, spillwayLining: MAT.CONCRETE, ...o,
});
const section = (o: Partial<DamDesign> = {}): Section => ({ design: design(o), ground: 90, rock: 87, foundation: MAT.TURF });

describe('seepage', () => {
  it('matches Dupuit discharge through a rectangular dam', () => {
    const nx = 40, nz = 40, dx = 0.25, dz = 0.25, H1 = 8, H2 = 2, L = (nx - 2) * dx;
    const m: Material = { ...MATERIALS[MAT.SILT], k: 1e-5 };
    const mat: (Material | null)[] = new Array(nx * nz).fill(null), fixed = new Float64Array(nx * nz).fill(NaN);
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
      const k = i * nz + j, z = (j + 0.5) * dz;
      if (i === 0) { if (z < H1) fixed[k] = H1; } else if (i === nx - 1) { if (z < H2) fixed[k] = H2; } else mat[k] = m;
    }
    const { flow } = solveHead({ nx, nz, dx, dz, x0: 0, z0: 0, mat, fixed }, 5, 20);
    const dupuit = (1e-5 * (H1 * H1 - H2 * H2)) / (2 * L);
    console.log(`Dupuit ratio ${(flow / dupuit).toFixed(3)}`);
    expect(flow / dupuit).toBeGreaterThan(0.95);
    expect(flow / dupuit).toBeLessThan(1.07);
  });

  it('shows a core and a drain lowering seepage and drying the downstream face', () => {
    const t0 = performance.now();
    const plain = damSeepage(section({ shell: MAT.SAND }), 98, 90);
    const ms = performance.now() - t0;
    const drained = damSeepage(section({ shell: MAT.SAND, drain: 'blanket' }), 98, 90);
    const cored = damSeepage(section({ shell: MAT.SAND, core: MAT.CLAY }), 98, 90);
    console.log(`solve ${ms.toFixed(0)} ms`, [plain, drained, cored].map((r) => ({ q: r.q.toExponential(2), i: +r.exitGradient.toFixed(2), ic: +r.critical.toFixed(2), face: +r.faceHeight.toFixed(2) })));
    expect(plain.faceHeight).toBeGreaterThan(0.5);
    expect(drained.faceHeight).toBeLessThan(0.1);
    expect(cored.q).toBeLessThan(plain.q / 50);
    expect(cored.exitGradient).toBeLessThan(plain.exitGradient);
  });
});

describe('slope stability', () => {
  it('reproduces the ACADS EX1 benchmark (Bishop 0.987)', () => {
    const m: Material = { ...MATERIALS[MAT.SILT], c: 3, phi: 19.6, gamma: 20, gammaSat: 20 };
    for (const flip of [1, -1]) {
      const surface = (x: number) => { const v = flip * x; return v < 30 ? 25 : v > 50 ? 35 : 25 + (v - 30) / 2; };
      const r = criticalSlip({ surface, material: (x, z) => (z <= surface(x) ? m : null), pore: () => 0, wet: () => false, water: -Infinity, floor: 20, toe: 30 * flip, head: 50 * flip });
      console.log(`ACADS EX1 FS ${r.fs.toFixed(3)}`);
      expect(Math.abs(r.fs - 0.987)).toBeLessThan(0.02);
    }
  });

  it('gives the buoyant result for a fully submerged slope', () => {
    const m: Material = { ...MATERIALS[MAT.SILT], c: 3, phi: 25, gamma: 20, gammaSat: 20 };
    const surface = (x: number) => (x < 30 ? 25 : x > 50 ? 35 : 25 + (x - 30) / 2);
    const base = { surface, wet: () => true, floor: 20, toe: 30, head: 50 };
    const sub = criticalSlip({ ...base, material: (x, z) => (z <= surface(x) ? m : null), pore: (_x, z) => (45 - z) * 9.81, water: 45 });
    const light: Material = { ...m, gammaSat: 20 - 9.81 };
    const dry = criticalSlip({ ...base, material: (x, z) => (z <= surface(x) ? light : null), pore: () => 0, water: -Infinity });
    console.log(`submerged ${sub.fs.toFixed(3)} buoyant ${dry.fs.toFixed(3)}`);
    expect(Math.abs(sub.fs - dry.fs) / dry.fs).toBeLessThan(0.02);
  });
});
