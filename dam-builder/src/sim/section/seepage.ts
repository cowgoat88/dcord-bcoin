import type { Material } from '../../data/materials';
import { inDrain, materialAt, surfaceAt, toes, type Section } from './geometry';

/**
 * Steady Darcy seepage with a free surface, on a fixed grid. Permeability drops in the
 * unsaturated zone, and the free surface is where pressure head crosses zero.
 * Each Picard iteration is a direct banded solve, which copes with clay beside gravel.
 */
export interface SeepageGrid {
  nx: number; nz: number; dx: number; dz: number; x0: number; z0: number;
  /** null = outside the soil */
  mat: (Material | null)[];
  /** fixed head where not NaN */
  fixed: Float64Array;
}
export interface SeepageResult {
  grid: SeepageGrid;
  /** total head per cell, NaN outside */
  head: Float64Array;
  /** seepage through the dam and foundation, m3/s per m of dam */
  q: number;
  /** elevation of zero pressure per column, NaN where dry */
  phreatic: Float64Array;
  /** largest outward gradient on an unprotected exit, and its critical gradient */
  exitGradient: number;
  exitX: number;
  exitZ: number;
  critical: number;
  /** highest seepage-face point above the ground on the downstream face, m */
  faceHeight: number;
}

const KR_MIN = 1e-3;
const kr = (p: number) => (p >= 0 ? 1 : Math.max(KR_MIN, Math.exp(p * 5)));

/** Core solver, separate from dam geometry so it can be checked against analytical cases. */
export function solveHead(g: SeepageGrid, guess: number, cut: number, iterations = 60): { head: Float64Array; flow: number } {
  const { nx, nz, dx, dz, mat, fixed } = g;
  const N = nx * nz; // index = i * nz + m, so the bandwidth is nz
  const head = new Float64Array(N).fill(guess);
  const zc = (m: number) => g.z0 + (m + 0.5) * dz;
  for (let k = 0; k < N; k++) if (!Number.isNaN(fixed[k])) head[k] = fixed[k];
  const free = (k: number) => mat[k] !== null && Number.isNaN(fixed[k]);
  const known = (k: number) => !Number.isNaN(fixed[k]);
  // band storage of the symmetric system: A[k*(B+1)+d] couples k and k-d
  const B = nz;
  const A = new Float64Array(N * (B + 1)), rhs = new Float64Array(N);
  const K = new Float64Array(N);
  const condOf = (a: number, b: number, vertical: boolean) => {
    const ka = K[a], kb = mat[b] ? K[b] : ka; // open water beside soil: only the soil resists
    const r = vertical ? dx / dz : dz / dx;
    return mat[b] ? (r * 2 * ka * kb) / (ka + kb) : r * 2 * ka;
  };
  const nbr = [-nz, nz, -1, 1];
  const inside = (k: number, d: number) => {
    const i = (k / nz) | 0, m = k - i * nz;
    return d === 0 ? i > 0 : d === 1 ? i < nx - 1 : d === 2 ? m > 0 : m < nz - 1;
  };
  for (let it = 0; it < iterations; it++) {
    for (let k = 0; k < N; k++) if (mat[k]) {
      const p = head[k] - zc(k % nz);
      const target = mat[k]!.k * kr(p);
      K[k] = it === 0 ? target : Math.sqrt(K[k] * target); // log damping
    }
    A.fill(0); rhs.fill(0);
    for (let k = 0; k < N; k++) {
      const o = k * (B + 1);
      if (!free(k)) { A[o] = 1; rhs[k] = Number.isNaN(fixed[k]) ? 0 : fixed[k]; continue; }
      for (let d = 0; d < 4; d++) {
        if (!inside(k, d)) continue;
        const b = k + nbr[d], vert = d >= 2;
        if (known(b)) { const c = condOf(k, b, vert); A[o] += c; rhs[k] += c * fixed[b]; }
        else if (mat[b]) {
          const c = condOf(k, b, vert); A[o] += c;
          if (b < k) A[o + (k - b)] -= c;
        } else if (d !== 2) {
          // air: a seepage face at the elevation of the contact, active only while water leaves
          const zf = zc(k % nz) + (d === 3 ? dz / 2 : 0);
          if (head[k] > zf) { const c = condOf(k, b, vert); A[o] += c; rhs[k] += c * zf; }
        }
      }
      if (A[o] === 0) A[o] = 1;
    }
    choleskyBand(A, rhs, N, B);
    let change = 0;
    for (let k = 0; k < N; k++) if (free(k)) {
      const next = head[k] + (it < 3 ? 1 : 0.6) * (rhs[k] - head[k]);
      change = Math.max(change, Math.abs(next - head[k]));
      head[k] = next;
    }
    if (it > 8 && change < 1e-3) break;
  }
  // flow across the vertical cut at `cut`; measured there because a tight core makes it well conditioned
  let flow = 0;
  for (let m = 0; m < nz; m++) {
    const a = cut * nz + m, b = a + nz;
    if (mat[a] && mat[b]) flow += condOf(a, b, false) * (head[a] - head[b]);
  }
  for (let k = 0; k < N; k++) if (!mat[k] && !known(k)) head[k] = NaN;
  return { head, flow };
}

/** In-place Cholesky solve of a symmetric banded system. A[k*(B+1)+d] is the entry (k, k-d). */
function choleskyBand(A: Float64Array, b: Float64Array, N: number, B: number) {
  const W = B + 1;
  for (let k = 0; k < N; k++) {
    const ok = k * W, reach = Math.min(B, k);
    let diag = A[ok];
    for (let d = reach; d >= 1; d--) {
      const oc = (k - d) * W;
      let v = A[ok + d];
      for (let e = Math.min(reach - d, k - d); e >= 1; e--) v -= A[ok + d + e] * A[oc + e];
      v /= A[oc];
      A[ok + d] = v;
      diag -= v * v;
    }
    A[ok] = Math.sqrt(Math.max(diag, 1e-30));
  }
  for (let k = 0; k < N; k++) {
    let v = b[k];
    for (let d = Math.min(B, k); d >= 1; d--) v -= A[k * W + d] * b[k - d];
    b[k] = v / A[k * W];
  }
  for (let k = N - 1; k >= 0; k--) {
    const v = (b[k] /= A[k * W]);
    for (let d = Math.min(B, k); d >= 1; d--) b[k - d] -= A[k * W + d] * v;
  }
}

/** Seepage through a dam section with reservoir level `pool` and tailwater level `tail`. */
export function damSeepage(s: Section, pool: number, tail: number): SeepageResult {
  const [a, b] = toes(s);
  const H = s.design.crest - s.ground;
  const margin = Math.max(4, H * 0.7);
  const dx = Math.max(0.5, (b - a + 2 * margin) / 110), dz = Math.max(0.25, (s.design.crest - s.rock) / 30);
  const nx = Math.ceil((b - a + 2 * margin) / dx), nz = Math.ceil((s.design.crest - s.rock) / dz) + 1;
  const N = nx * nz;
  const mat: (Material | null)[] = new Array(N).fill(null);
  const fixed = new Float64Array(N).fill(NaN);
  const g: SeepageGrid = { nx, nz, dx, dz, x0: a - margin, z0: s.rock, mat, fixed };
  for (let i = 0; i < nx; i++) for (let m = 0; m < nz; m++) {
    const k = i * nz + m, x = g.x0 + (i + 0.5) * dx, z = g.z0 + (m + 0.5) * dz;
    mat[k] = materialAt(s, x, z);
    if (!mat[k]) {
      if (x < 0 && z < pool) fixed[k] = pool;
      else if (x > 0 && z < tail) fixed[k] = tail;
    } else if (inDrain(s, x, z)) fixed[k] = Math.max(tail, s.ground); // free-draining outlet
  }
  const { head, flow } = solveHead(g, (pool + tail) / 2, Math.floor(-g.x0 / dx));
  const phreatic = new Float64Array(nx).fill(NaN);
  let exitGradient = 0, exitX = 0, exitZ = 0, critical = 1, worst = 0, faceHeight = 0;
  for (let i = 0; i < nx; i++) {
    const x = g.x0 + (i + 0.5) * dx;
    let topCell = -1;
    for (let m = nz - 1; m >= 0; m--) {
      const k = i * nz + m;
      if (!mat[k]) continue;
      if (topCell < 0) topCell = m;
      const z = g.z0 + (m + 0.5) * dz, p = head[k] - z;
      if (p >= 0) {
        const up = m < topCell ? head[k + 1] - (z + dz) : NaN;
        phreatic[i] = Math.min(surfaceAt(s, x), Number.isNaN(up) ? z + p : z + (dz * p) / (p - up));
        break;
      }
    }
    if (x <= s.design.crestWidth / 2 || topCell < 2 || i >= nx - 1) continue;
    // gradient over about 1 m below the exit surface, which smooths the grid staircase
    const span = Math.max(1, Math.round(1 / dz));
    const k = i * nz + topCell, surf = surfaceAt(s, x);
    if (!Number.isNaN(fixed[k])) continue;
    const below = i * nz + Math.max(0, topCell - span);
    const zTop = g.z0 + (topCell + 0.5) * dz;
    const out = Math.max(tail, surf);
    if (head[k] < zTop - dz) continue; // dry face
    if (surf > s.ground + 0.1) faceHeight = Math.max(faceHeight, surf - s.ground);
    const gv = (head[below] - out) / Math.max(surf - (g.z0 + (Math.max(0, topCell - span) + 0.5) * dz), dz);
    const back = Math.max(0, i - Math.max(1, Math.round(1 / dx)));
    const gh = surf > s.ground + 0.1 ? (head[back * nz + topCell] - head[k]) / ((i - back) * dx) : 0;
    const grad = Math.hypot(Math.max(0, gv), Math.max(0, gh));
    const m = mat[k]!;
    const ic = (m.gammaSat - 9.81) / 9.81;
    if (grad / ic > worst) { worst = grad / ic; exitGradient = grad; critical = ic; exitX = x; exitZ = surf; }
  }
  return { grid: g, head, q: flow, phreatic, exitGradient, exitX, exitZ, critical, faceHeight };
}

/** Pore pressure at a point, kPa (zero above the free surface). */
export function porePressure(r: SeepageResult, x: number, z: number): number {
  const { grid: g, head } = r;
  const i = Math.min(g.nx - 1, Math.max(0, Math.floor((x - g.x0) / g.dx)));
  const m = Math.min(g.nz - 1, Math.max(0, Math.floor((z - g.z0) / g.dz)));
  const h = head[i * g.nz + m];
  return Number.isNaN(h) ? 0 : Math.max(0, (h - z) * 9.81);
}
