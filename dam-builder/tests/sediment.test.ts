import { describe, expect, it } from 'vitest';
import { MAT, MATERIALS } from '../src/data/materials';
import { Sediment } from '../src/sim/sediment';
import { Terrain } from '../src/sim/terrain';
import { Water } from '../src/sim/water';

function setup(nx: number, ny: number, dx: number, z: (x: number, y: number) => number, mat: number, cover = 5) {
  const w = new Water({ nx, ny, dx }), t = new Terrain({ nx, ny, dx }, w), s = new Sediment(w, t);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i;
    t.z[k] = z((i + 0.5) * dx, (j + 0.5) * dx); t.rock[k] = t.z[k] - cover; t.natMat[k] = mat;
  }
  t.setNative();
  return { w, t, s };
}
function run(o: ReturnType<typeof setup>, time: number, q: number) {
  const { w, s } = o;
  while (w.time < time) {
    let acc = 0;
    for (let m = 0; m < 8; m++) {
      const dt = w.stableDt();
      for (let j = 0; j < w.ny; j++) w.addVolume(j * w.nx, q * w.dx * dt);
      acc += w.step(dt);
    }
    s.step(acc); s.slump();
  }
}

describe('sediment', () => {
  for (const mat of [MAT.SILT, MAT.SAND, MAT.GRAVEL]) {
    it(`conserves solids while eroding ${MATERIALS[mat].name}`, () => {
      const o = setup(80, 6, 2, (x) => 5 - 0.03 * x, mat);
      const before = o.s.solids();
      run(o, 300, 2.5);
      const lost = o.w.outSediment + o.s.outBedload;
      expect(lost).toBeGreaterThan(0.01);
      expect(Math.abs(before - o.s.solids() - lost)).toBeLessThan(1e-6 * before);
    });
  }

  it('does not erode below critical shear', () => {
    const o = setup(80, 4, 2, (x) => 5 - 0.002 * x, MAT.TURF);
    // start at normal depth: a wetting front on dry ground really can exceed the threshold
    o.w.h.fill(Math.pow((0.5 * MATERIALS[MAT.TURF].n) / Math.sqrt(0.002), 0.6)); o.w.qx.fill(0.5); o.w.refresh();
    run(o, 300, 0.5);
    expect(Math.max(...o.s.tau)).toBeGreaterThan(1);
    expect(Math.max(...o.s.tau)).toBeLessThan(MATERIALS[MAT.TURF].tauC);
    let worst = 0;
    for (let k = 0; k < o.t.z.length; k++) worst = Math.max(worst, Math.abs(o.t.z[k] - o.t.original[k]));
    expect(worst).toBe(0);
  });

  it('settles steep sand to its angle of repose and conserves volume', () => {
    const o = setup(40, 40, 1, (x, y) => (Math.hypot(x - 20, y - 20) < 6 ? 6 : 0), MAT.SAND, 1);
    o.t.rock.fill(-1);
    const v = o.t.solidVolume();
    for (let k = 0; k < 6000; k++) if (o.s.slump() < 1e-9) break;
    let steepest = 0;
    for (let j = 0; j < 40; j++) for (let i = 0; i < 39; i++)
      steepest = Math.max(steepest, Math.abs(o.t.z[j * 40 + i] - o.t.z[j * 40 + i + 1]));
    expect(steepest).toBeLessThan(MATERIALS[MAT.SAND].repose * 1.05);
    expect(o.t.solidVolume()).toBeCloseTo(v, 6);
  });

  it('drops a delta where a muddy stream enters still water', () => {
    const o = setup(120, 6, 2, (x) => (x < 100 ? 6 - 0.03 * x : 3 - 0.12 * (x - 100)), MAT.SILT);
    o.w.openEast = false;
    for (let k = 0; k < o.w.h.length; k++) o.w.h[k] = Math.max(0, 2 - o.t.z[k]);
    o.w.refresh();
    run(o, 400, 0.4);
    let near = 0, far = 0;
    for (let i = 0; i < 120; i++) {
      const d = o.t.dep[2 * 120 + i];
      if (i >= 48 && i < 80) near += d; else if (i >= 88) far += d;
    }
    expect(near).toBeGreaterThan(0.05);
    expect(near).toBeGreaterThan(3 * far);
  });
});
