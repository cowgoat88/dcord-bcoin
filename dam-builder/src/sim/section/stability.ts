import type { Material } from '../../data/materials';

/**
 * Bishop's simplified method for circular slips, with a search for the critical circle.
 * The slope may face either way. Free water on the slope is added as weight, and as a
 * resisting moment from its horizontal thrust on the slope.
 */
export interface SlopeModel {
  surface: (x: number) => number;
  material: (x: number, z: number) => Material | null;
  /** pore pressure at a point, kPa */
  pore: (x: number, z: number) => number;
  /** saturated here? selects the saturated unit weight */
  wet: (x: number, z: number) => boolean;
  /** free water level standing against the slope, or -Infinity */
  water: number;
  /** strong layer the circle may not cut */
  floor: number;
  /** foot and head of the slope */
  toe: number;
  head: number;
}
export interface Slip { fs: number; x: number; z: number; r: number; x1: number; x2: number }

const SLICES = 30;

export function bishop(s: SlopeModel, xc: number, zc: number, r: number): Slip | null {
  if (zc - r < s.floor) return null;
  // entry and exit: outermost crossings of the circle's lower half with the ground
  const N = 120;
  let x1 = NaN, x2 = NaN, prev = false, count = 0;
  for (let i = 0; i <= N; i++) {
    const x = xc - r + (2 * r * i) / N;
    const base = zc - Math.sqrt(Math.max(0, r * r - (x - xc) ** 2));
    const under = base < s.surface(x) - 1e-9;
    if (under && !prev) { if (count === 0) x1 = x; count++; }
    if (under) x2 = x;
    prev = under;
  }
  if (count !== 1 || !(x2 > x1)) return null;
  const refine = (inside: number, outside: number) => {
    for (let k = 0; k < 18; k++) {
      const m = (inside + outside) / 2;
      if (Math.abs(m - xc) < r && zc - Math.sqrt(r * r - (m - xc) ** 2) < s.surface(m)) inside = m; else outside = m;
    }
    return inside;
  };
  x1 = refine(x1, x1 - (2 * r) / N); x2 = refine(x2, x2 + (2 * r) / N);
  const b = (x2 - x1) / SLICES;
  const W = new Float64Array(SLICES), sin = new Float64Array(SLICES), cos = new Float64Array(SLICES);
  const u = new Float64Array(SLICES), c = new Float64Array(SLICES), tan = new Float64Array(SLICES);
  let drive = 0;
  for (let i = 0; i < SLICES; i++) {
    const x = x1 + (i + 0.5) * b;
    sin[i] = (x - xc) / r; cos[i] = Math.sqrt(1 - sin[i] * sin[i]);
    const base = zc - r * cos[i], top = s.surface(x);
    const parts = 6, hz = Math.max(0, top - base) / parts;
    let w = 0;
    for (let p = 0; p < parts; p++) {
      const z = base + (p + 0.5) * hz, m = s.material(x, z);
      if (m) w += (s.wet(x, z) ? m.gammaSat : m.gamma) * hz * b;
    }
    const m = s.material(x, Math.min(base + 1e-3, top - 1e-3));
    if (!m) return null;
    c[i] = m.c; tan[i] = Math.tan((m.phi * Math.PI) / 180);
    u[i] = Math.max(0, s.pore(x, base + 1e-3));
    if (top < s.water) {
      const p = (s.water - top) * 9.81;
      w += p * b;
      // horizontal water thrust on the slice top, moment about the centre
      const rise = s.surface(x + b / 2) - s.surface(x - b / 2);
      drive -= (p * rise * (zc - top)) / r;
    }
    W[i] = w;
    drive += w * sin[i];
  }
  // which way does it slide? resistance always opposes the driving moment
  const dir = Math.sign(s.head - s.toe) || 1;
  drive *= dir;
  if (drive <= 1e-6) return null;
  let F = 1.3;
  for (let it = 0; it < 60; it++) {
    let res = 0;
    for (let i = 0; i < SLICES; i++) {
      const mAlpha = cos[i] + (dir * sin[i] * tan[i]) / F;
      if (mAlpha < 0.2) return null; // numerically meaningless steep toe
      res += (c[i] * b + Math.max(0, W[i] - u[i] * b) * tan[i]) / mAlpha;
    }
    const next = res / drive;
    if (Math.abs(next - F) < 1e-5) { F = next; break; }
    F = next;
  }
  return { fs: F, x: xc, z: zc, r, x1, x2 };
}

/** Grid search over centres and radii, then local refinement. `minDepth` rejects skin slides. */
export function criticalSlip(s: SlopeModel, minDepth = 0.5): Slip {
  const zt = s.surface(s.toe), zh = s.surface(s.head), H = Math.max(1, zh - zt), L = s.head - s.toe;
  let best: Slip = { fs: 99, x: 0, z: 0, r: 0, x1: 0, x2: 0 };
  const attempt = (x: number, z: number, deep: number) => {
    const r = z - deep;
    const res = r > 0 ? bishop(s, x, z, r) : null;
    if (!res || res.fs >= best.fs) return false;
    let d = 0;
    for (let i = 1; i < 16; i++) {
      const xx = res.x1 + ((res.x2 - res.x1) * i) / 16;
      d = Math.max(d, s.surface(xx) - (z - Math.sqrt(Math.max(0, r * r - (xx - x) ** 2))));
    }
    if (d < minDepth) return false;
    best = res; return true;
  };
  const low = Math.max(s.floor + 0.01, zt - H);
  for (let a = -2; a <= 10; a++) for (let e = 1; e <= 9; e++) for (let d = 0; d <= 10; d++)
    attempt(s.toe + (L * a) / 9, zh + (H * (e - 0.7)) / 3, low + ((zh - low) * d * 0.9) / 10);
  if (best.fs === 99) return best;
  for (let sx = Math.abs(L) / 9, sz = H / 3, sd = (zh - low) / 10; sz > H / 200; ) {
    let any = false;
    const { x, z, r } = best;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++)
      if (i || j || k) any = attempt(x + i * sx, z + j * sz, z - r + k * sd) || any;
    if (!any) { sx /= 2; sz /= 2; sd /= 2; }
  }
  return best;
}
