import type { Terrain } from './terrain';
import { G, type Water } from './water';

export interface Conduit {
  inlet: [number, number];
  outlet: [number, number];
  diameter: number;
  zIn: number;
  zOut: number;
  length: number;
  open: boolean;
  /** last computed flow, m3/s */
  q: number;
}

/** Pipe capacity: the least of weir-type entry, submerged inlet, and full-pipe outlet control. */
export function conduitFlow(d: number, length: number, head: number, drop: number, n = 0.013): number {
  if (head <= 0 || drop <= 0) return 0;
  const A = (Math.PI * d * d) / 4;
  const weir = 1.5 * 0.85 * d * Math.pow(head, 1.5);
  const inlet = head > d / 2 ? 0.6 * A * Math.sqrt(2 * G * (head - d / 2)) : Infinity;
  const friction = (19.62 * n * n * length) / Math.pow(d / 4, 4 / 3);
  const full = A * Math.sqrt((2 * G * drop) / (1.5 + friction));
  return Math.min(weir, inlet, full);
}

/** Move water (and its suspended load) through the conduit for one step. */
export function runConduit(c: Conduit, w: Water, t: Terrain, dt: number) {
  c.q = 0;
  if (!c.open) return;
  const ki = cellAt(w, c.inlet), ko = cellAt(w, c.outlet);
  // buried by fill or sediment
  if (t.z[ki] > c.zIn + 0.8 * c.diameter || t.z[ko] > c.zOut + 1.5 * c.diameter) return;
  const from = patch(w, ki), to = patch(w, ko);
  let level = -Infinity, avail = 0;
  for (const k of from) if (w.h[k] > 0.02) { level = Math.max(level, w.z[k] + w.h[k]); avail += w.h[k]; }
  if (avail === 0) return;
  const tail = Math.max(c.zOut + c.diameter / 2, w.z[ko] + w.h[ko]);
  const q = conduitFlow(c.diameter, c.length, level - c.zIn, level - tail);
  const vol = Math.min(q * dt, 0.4 * avail * w.cellArea);
  if (vol <= 0) return;
  const f = vol / (avail * w.cellArea);
  let solids = 0;
  for (const k of from) if (w.h[k] > 0.02) {
    solids += w.s[k] * f; w.s[k] -= w.s[k] * f;
    w.addVolume(k, -w.h[k] * f * w.cellArea);
  }
  for (const k of to) { w.addVolume(k, vol / to.length); w.s[k] += solids / to.length; }
  c.q = vol / dt;
}

export function cellAt(w: { nx: number; ny: number; dx: number }, p: [number, number]): number {
  const i = Math.min(w.nx - 2, Math.max(1, Math.floor(p[0] / w.dx)));
  const j = Math.min(w.ny - 2, Math.max(1, Math.floor(p[1] / w.dx)));
  return j * w.nx + i;
}
export function patch(w: { nx: number }, k: number): number[] {
  const out: number[] = [];
  for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) out.push(k + b * w.nx + a);
  return out;
}
