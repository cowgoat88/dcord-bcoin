/** Speed on the level grid during the design flood. Target: 60x real time. */
import { FLOW, GRID, buildMillCreek, hydrograph, inflowCells } from '../src/level/millCreek';
import { Sediment } from '../src/sim/sediment';
import { Terrain } from '../src/sim/terrain';
import { Water } from '../src/sim/water';

const w = new Water(GRID), t = new Terrain(GRID, w), sed = new Sediment(w, t);
buildMillCreek(t); sed.feedColumns = 4;
const cells = inflowCells(t);
let steps = 0, since = 0, acc = 0;
const t0 = performance.now();
const start = 600;
while (w.time < start + 1800) {
  const q = w.time < start ? FLOW.base : hydrograph(w.time - start + 600, FLOW.flood);
  const dt = w.stableDt();
  for (const k of cells) w.addVolume(k, (q * dt) / cells.length);
  acc += w.step(dt); steps++;
  if (++since === 8) { sed.step(acc); acc = 0; since = 0; }
  if (steps % 40 === 0) sed.slump();
}
const s = (performance.now() - t0) / 1000;
let wet = 0, vm = 0, hm = 0, dmin = 0, dmax = 0;
for (let k = 0; k < w.h.length; k++) {
  if (w.h[k] > 0.01) wet++;
  vm = Math.max(vm, Math.hypot(w.u[k], w.v[k])); hm = Math.max(hm, w.h[k]);
  const d = t.z[k] - t.original[k]; dmin = Math.min(dmin, d); dmax = Math.max(dmax, d);
}
console.log({ speedup: +(w.time / s).toFixed(0), steps, dt: +(w.time / steps).toFixed(3), wet, vm, hm, outflow: w.outflow, dmin, dmax, clipped: w.clipped });
const col: string[] = [];
for (let i = 8; i < t.nx; i += 24) {
  let lo = 0, hi = 0, hmax = 0, top = 0;
  for (let j = 0; j < t.ny; j++) { const k = j * t.nx + i, d = t.z[k] - t.original[k]; lo = Math.min(lo, d); hi = Math.max(hi, d); hmax = Math.max(hmax, w.h[k]); if (w.h[k] > 0.05) top++; }
  col.push(`x=${(i * t.dx).toFixed(0)} scour ${lo.toFixed(2)} fill ${hi.toFixed(2)} depth ${hmax.toFixed(2)} width ${top * t.dx}`);
}
console.log(col.join('\n'));
