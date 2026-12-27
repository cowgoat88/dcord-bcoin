import { describe, expect, it } from 'vitest';
import { G, Water } from '../src/sim/water';

/** Exact dam break on a frictionless flat bed: Ritter (dry) and Stoker (wet). */
function damBreak(x: number, t: number, hl: number, hr: number): number {
  const cl = Math.sqrt(G * hl);
  if (hr === 0) {
    if (x <= -cl * t) return hl;
    if (x >= 2 * cl * t) return 0;
    return ((2 * cl - x / t) ** 2) / (9 * G);
  }
  const f = (hm: number) =>
    2 * (cl - Math.sqrt(G * hm)) - (hm - hr) * Math.sqrt((G / 2) * (1 / hm + 1 / hr));
  let a = hr, b = hl;
  for (let k = 0; k < 80; k++) { const m = (a + b) / 2; if (f(m) > 0) a = m; else b = m; }
  const hm = (a + b) / 2, um = 2 * (cl - Math.sqrt(G * hm)), shock = (hm * um) / (hm - hr);
  if (x <= -cl * t) return hl;
  if (x <= (um - Math.sqrt(G * hm)) * t) return ((2 * cl - x / t) ** 2) / (9 * G);
  return x < shock * t ? hm : hr;
}

function runTo(w: Water, t: number, each?: (dt: number) => void) {
  while (w.time < t - 1e-9) each ? each(w.step(t - w.time)) : w.step(t - w.time);
}

describe('water engine', () => {
  it('keeps a lake at rest over rough ground with dry islands', () => {
    const w = new Water({ nx: 60, ny: 40, dx: 2 });
    w.openEast = false;
    for (let j = 0; j < 40; j++) for (let i = 0; i < 60; i++) {
      const k = j * 60 + i;
      w.z[k] = 2.5 * Math.sin(i * 0.4) * Math.cos(j * 0.5) + ((i * 7 + j * 13) % 5) * 0.2;
      w.h[k] = Math.max(0, 1 - w.z[k]);
    }
    w.refresh();
    const v0 = w.volume();
    runTo(w, 60);
    let vmax = 0;
    for (let k = 0; k < w.h.length; k++) vmax = Math.max(vmax, Math.hypot(w.u[k], w.v[k]));
    expect(vmax).toBeLessThan(1e-9);
    expect(Math.abs(w.volume() - v0) / v0).toBeLessThan(1e-12);
  });

  for (const [name, hr] of [['Ritter, dry bed', 0], ['Stoker, wet bed', 1]] as const) {
    for (const axis of ['x', 'y'] as const) {
      it(`matches the dam break solution (${name}, along ${axis})`, () => {
        const len = 400, dx = 0.5;
        const w = new Water(axis === 'x' ? { nx: len, ny: 3, dx } : { nx: 3, ny: len, dx });
        w.openEast = false; w.n.fill(0);
        const at = (i: number) => (axis === 'x' ? 1 * w.nx + i : i * w.nx + 1);
        for (let i = 0; i < len; i++) for (let m = 0; m < 3; m++)
          w.h[axis === 'x' ? m * w.nx + i : i * w.nx + m] = i < len / 2 ? 4 : hr;
        w.refresh();
        runTo(w, 6);
        let err = 0, ref = 0;
        for (let i = 0; i < len; i++) {
          const e = damBreak((i + 0.5 - len / 2) * dx, 6, 4, hr);
          err += Math.abs(w.h[at(i)] - e); ref += e;
        }
        expect(err / ref).toBeLessThan(0.03);
      });
    }
  }

  it('reaches Manning normal depth in uniform flow', () => {
    const slope = 0.01, q = 1.5, n = 0.035;
    const w = new Water({ nx: 200, ny: 3, dx: 2 });
    w.n.fill(n);
    for (let k = 0; k < w.z.length; k++) w.z[k] = -slope * (k % 200) * 2;
    runTo(w, 1500, (dt) => { for (let j = 0; j < 3; j++) w.addVolume(j * 200, q * 2 * dt); });
    const hn = Math.pow((q * n) / Math.sqrt(slope), 0.6);
    expect(w.h[200 + 100]).toBeCloseTo(hn, 2);
    expect(w.qx[200 + 100]).toBeCloseTo(q, 2);
  });

  it('passes broad-crested weir flow over an embankment at Q = C L H^1.5', () => {
    const w = new Water({ nx: 120, ny: 3, dx: 2.5 });
    w.n.fill(0.02);
    const crest = 5;
    for (let k = 0; k < w.z.length; k++) {
      const x = (k % 120 + 0.5) * 2.5;
      w.z[k] = Math.max(0, crest - Math.max(0, Math.abs(x - 200) - 5) / 3);
    }
    const q = 3;
    runTo(w, 1500, (dt) => { for (let j = 0; j < 3; j++) w.addVolume(j * 120, q * 2.5 * dt); });
    const k = 120 + 40;
    const head = w.z[k] + w.h[k] - crest;
    const C = q / Math.pow(head, 1.5);
    console.log(`weir coefficient ${C.toFixed(2)} (theory 1.70)`);
    expect(C).toBeGreaterThan(1.45);
    expect(C).toBeLessThan(1.95);
  });

  it('conserves volume with inflow, outflow and moving shorelines', () => {
    const w = new Water({ nx: 100, ny: 50, dx: 2.5 });
    for (let j = 0; j < 50; j++) for (let i = 0; i < 100; i++)
      w.z[j * 100 + i] = 10 - i * 0.08 + ((j - 25) ** 2) * 0.02 + ((i * 31 + j * 17) % 7) * 0.05;
    runTo(w, 600, (dt) => { w.inVolume += w.addVolume(25 * 100 + 1, 8 * dt); });
    expect(w.outVolume).toBeGreaterThan(1000);
    expect(Math.abs(w.inVolume - w.outVolume - w.volume()) / w.inVolume).toBeLessThan(1e-9);
    expect(w.clipped).toBeLessThan(1e-6);
  });
});
