/** How the plain behaves over time, and speed with the map half wet. npx vite-node tools/plain.ts [hours] [flow] */
import { Sandbox } from '../src/sandbox/sandbox';
const hours = Number(process.argv[2] ?? 1), q = Number(process.argv[3] ?? 14);
const s = new Sandbox('plain', 900); s.setFlow(q);
const w = s.water, t = s.terrain, z0 = t.z.slice();
const line = (tag: string, rate: number) => {
  let wet = 0, lo = 0, hi = 0, cut = 0, fill = 0, rock = 0, v = 0;
  for (let k = 0; k < w.h.length; k++) {
    if (w.h[k] > 0.02) { wet++; if (t.z[k] <= t.rock[k] + 0.01 && k % w.nx < w.nx - 3) rock++; }
    v = Math.max(v, Math.hypot(w.u[k], w.v[k]));
    const d = t.z[k] - z0[k]; lo = Math.min(lo, d); hi = Math.max(hi, d); if (d < 0) cut -= d; else fill += d;
  }
  console.log(tag, `wet ${((100 * wet) / w.h.length).toFixed(1)}% bedrock ${rock} scour ${lo.toFixed(2)} build ${hi.toFixed(2)} cut ${(cut * 6.25).toFixed(0)} fill ${(fill * 6.25).toFixed(0)} vmax ${v.toFixed(1)} in ${s.inflow.toFixed(1)} out ${s.outflow.toFixed(1)} speed ${rate.toFixed(0)}x`);
};
line('start', 0);
for (let i = 1; i <= 4; i++) { const a = performance.now(), d = s.advance(hours * 900); line(`${(i * hours) / 4}h`, d / ((performance.now() - a) / 1000)); }
