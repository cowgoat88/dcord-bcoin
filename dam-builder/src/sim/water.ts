/**
 * 2D shallow water solver (depth-averaged), first-order finite volume.
 *
 * - HLL flux for mass and normal momentum; transverse momentum and suspended
 *   sediment are upwinded on the mass flux.
 * - Hydrostatic reconstruction after Chen & Noelle (2017). It is well balanced
 *   (still water stays still), keeps depth non-negative, and unlike the original
 *   Audusse scheme keeps the full slope force for thin flow on steep faces,
 *   which matters when water runs down a dam.
 * - Point-implicit Manning friction.
 *
 * Cells are row-major, index = j * nx + i. x points downstream, y across.
 * West, north and south edges are walls; the east edge is an open outflow by default.
 */
export const G = 9.81;
export const H_DRY = 1e-4;
const V_MAX = 30;

export interface Grid { nx: number; ny: number; dx: number }

export class Water {
  readonly nx: number;
  readonly ny: number;
  readonly dx: number;
  /** bed elevation, m */
  readonly z: Float64Array;
  /** depth, m */
  readonly h: Float64Array;
  /** unit discharge, m2/s */
  readonly qx: Float64Array;
  readonly qy: Float64Array;
  readonly u: Float64Array;
  readonly v: Float64Array;
  /** suspended sediment per unit area, m (solid volume) */
  readonly s: Float64Array;
  /** Manning roughness */
  readonly n: Float64Array;

  openEast = true;
  openWest = false;
  cfl = 0.6;
  dtMax = 2;
  time = 0;
  /** cumulative volume that left through open edges, m3 (and its solids) */
  outVolume = 0;
  outSediment = 0;
  /** cumulative volume added by sources, m3 */
  inVolume = 0;
  /** volume created by clipping negative depth, m3; should stay at round-off */
  clipped = 0;
  /** discharge through the east edge during the last step, m3/s */
  outflow = 0;

  private readonly dh: Float64Array;
  private readonly dqx: Float64Array;
  private readonly dqy: Float64Array;
  private readonly ds: Float64Array;
  /** wet column range per row, padded by one cell */
  private readonly lo: Int32Array;
  private readonly hi: Int32Array;
  private maxRate = 0;

  constructor(grid: Grid) {
    this.nx = grid.nx; this.ny = grid.ny; this.dx = grid.dx;
    const N = grid.nx * grid.ny;
    const f = () => new Float64Array(N);
    this.z = f(); this.h = f(); this.qx = f(); this.qy = f(); this.u = f(); this.v = f();
    this.s = f(); this.n = f().fill(0.03);
    this.dh = f(); this.dqx = f(); this.dqy = f(); this.ds = f();
    this.lo = new Int32Array(grid.ny); this.hi = new Int32Array(grid.ny);
    this.refresh();
  }

  get cellArea() { return this.dx * this.dx; }

  volume(): number {
    let t = 0;
    for (let k = 0; k < this.h.length; k++) t += this.h[k];
    return t * this.cellArea;
  }

  suspended(): number {
    let t = 0;
    for (let k = 0; k < this.s.length; k++) t += this.s[k];
    return t * this.cellArea;
  }

  /** Recompute velocities, wet extents and the wave-speed bound. Call after editing h, qx or qy. */
  refresh() { this.finish(0); }

  /** Add (or remove) water at a cell, m3. Returns the volume actually applied. */
  addVolume(k: number, vol: number): number {
    const d = vol / this.cellArea;
    const applied = d < -this.h[k] ? -this.h[k] : d;
    const f = applied < 0 && this.h[k] > 0 ? 1 + applied / this.h[k] : 1;
    this.h[k] += applied;
    if (applied < 0) { this.qx[k] *= f; this.qy[k] *= f; }
    const j = (k / this.nx) | 0, i = k - j * this.nx;
    for (let r = Math.max(0, j - 1); r <= Math.min(this.ny - 1, j + 1); r++) {
      if (i - 1 < this.lo[r]) this.lo[r] = Math.max(0, i - 1);
      if (i + 1 > this.hi[r]) this.hi[r] = Math.min(this.nx - 1, i + 1);
    }
    const rate = 2 * Math.sqrt(G * this.h[k]) + Math.abs(this.u[k]) + Math.abs(this.v[k]);
    if (rate > this.maxRate) this.maxRate = rate;
    return applied * this.cellArea;
  }

  stableDt(): number {
    return Math.min(this.dtMax, this.maxRate > 0 ? (this.cfl * this.dx) / this.maxRate : this.dtMax);
  }

  /** Advance by one stable step no longer than `limit` seconds; returns the step used. */
  step(limit = Infinity): number {
    const dt = Math.min(this.stableDt(), limit);
    this.sweepX(dt);
    this.sweepY(dt);
    this.finish(dt);
    this.time += dt;
    return dt;
  }

  private sweepX(dt: number) {
    const { nx, ny, z, h, u, v, s, dh, dqx, dqy, ds, lo, hi } = this;
    const r = dt / this.dx;
    let out = 0, outS = 0;
    for (let j = 0; j < ny; j++) {
      if (hi[j] < lo[j]) continue;
      const row = j * nx;
      const i0 = lo[j], i1 = hi[j];
      const last = Math.min(i1, nx - 2);
      for (let L = row + i0, end = row + last; L <= end; L++) {
        const R = L + 1;
        const hL = h[L], hR = h[R];
        if (hL <= H_DRY && hR <= H_DRY) continue;
        const zL = z[L], zR = z[R], wL = zL + hL, wR = zR + hR;
        const zm = Math.min(zL > zR ? zL : zR, wL < wR ? wL : wR);
        const a = Math.min(wL - zm, hL), b = Math.min(wR - zm, hR);
        const uL = u[L], uR = u[R];
        let fm = 0, fp = 0;
        if (a > 0 || b > 0) {
          const cL = Math.sqrt(G * a), cR = Math.sqrt(G * b);
          let sL: number, sR: number;
          if (a <= H_DRY) { sL = uR - 2 * cR; sR = uR + cR; }
          else if (b <= H_DRY) { sL = uL - cL; sR = uL + 2 * cL; }
          else { sL = Math.min(uL - cL, uR - cR); sR = Math.max(uL + cL, uR + cR); }
          const mL = a * uL, mR = b * uR;
          const pL = mL * uL + 0.5 * G * a * a, pR = mR * uR + 0.5 * G * b * b;
          if (sL >= 0) { fm = mL; fp = pL; }
          else if (sR <= 0) { fm = mR; fp = pR; }
          else {
            const inv = 1 / (sR - sL);
            fm = (sR * mL - sL * mR + sL * sR * (b - a)) * inv;
            fp = (sR * pL - sL * pR + sL * sR * (mR - mL)) * inv;
          }
        }
        const srcL = 0.5 * G * (hL + a) * (zm - zL);
        const srcR = 0.5 * G * (hR + b) * (zR - zm);
        const up = fm > 0 ? L : R;
        const ft = fm * v[up];
        const fs = h[up] > H_DRY ? (fm * s[up]) / h[up] : 0;
        dh[L] -= r * fm; dh[R] += r * fm;
        dqx[L] -= r * (fp + srcL); dqx[R] += r * (fp - srcR);
        dqy[L] -= r * ft; dqy[R] += r * ft;
        ds[L] -= r * fs; ds[R] += r * fs;
      }
      // edges
      if (i0 === 0) {
        const k = row, hk = h[k];
        if (hk > H_DRY) {
          if (this.openWest && u[k] < 0) {
            const fm = hk * u[k];
            dh[k] += r * fm; dqx[k] += r * (fm * u[k] + 0.5 * G * hk * hk); dqy[k] += r * fm * v[k]; ds[k] += r * u[k] * s[k];
            out -= fm; outS -= u[k] * s[k];
          } else dqx[k] += r * 0.5 * G * hk * hk;
        }
      }
      if (i1 === nx - 1) {
        const k = row + nx - 1, hk = h[k];
        if (hk > H_DRY) {
          if (this.openEast) {
            // free outfall: never slower than critical flow
            const ue = Math.max(u[k], 0);
            const c = Math.sqrt(G * hk);
            const he = ue < c ? Math.pow((ue + 2 * c) / 3, 2) / G : hk;
            const vel = ue < c ? (ue + 2 * c) / 3 : ue;
            const fm = he * vel;
            const fs = (fm * s[k]) / hk;
            dh[k] -= r * fm; dqx[k] -= r * (fm * vel + 0.5 * G * he * he); dqy[k] -= r * fm * v[k]; ds[k] -= r * fs;
            out += fm; outS += fs;
          } else dqx[k] -= r * 0.5 * G * hk * hk;
        }
      }
    }
    this.outflow = out * this.dx;
    this.outVolume += out * this.dx * dt;
    this.outSediment += outS * this.dx * dt;
  }

  private sweepY(dt: number) {
    const { nx, ny, z, h, u, v, s, dh, dqx, dqy, ds, lo, hi } = this;
    const r = dt / this.dx;
    for (let j = 0; j < ny - 1; j++) {
      const i0 = Math.min(lo[j], lo[j + 1]), i1 = Math.max(hi[j], hi[j + 1]);
      const row = j * nx;
      for (let L = row + i0, end = row + i1; L <= end; L++) {
        const R = L + nx;
        const hL = h[L], hR = h[R];
        if (hL <= H_DRY && hR <= H_DRY) continue;
        const zL = z[L], zR = z[R], wL = zL + hL, wR = zR + hR;
        const zm = Math.min(zL > zR ? zL : zR, wL < wR ? wL : wR);
        const a = Math.min(wL - zm, hL), b = Math.min(wR - zm, hR);
        const uL = v[L], uR = v[R];
        let fm = 0, fp = 0;
        if (a > 0 || b > 0) {
          const cL = Math.sqrt(G * a), cR = Math.sqrt(G * b);
          let sL: number, sR: number;
          if (a <= H_DRY) { sL = uR - 2 * cR; sR = uR + cR; }
          else if (b <= H_DRY) { sL = uL - cL; sR = uL + 2 * cL; }
          else { sL = Math.min(uL - cL, uR - cR); sR = Math.max(uL + cL, uR + cR); }
          const mL = a * uL, mR = b * uR;
          const pL = mL * uL + 0.5 * G * a * a, pR = mR * uR + 0.5 * G * b * b;
          if (sL >= 0) { fm = mL; fp = pL; }
          else if (sR <= 0) { fm = mR; fp = pR; }
          else {
            const inv = 1 / (sR - sL);
            fm = (sR * mL - sL * mR + sL * sR * (b - a)) * inv;
            fp = (sR * pL - sL * pR + sL * sR * (mR - mL)) * inv;
          }
        }
        const srcL = 0.5 * G * (hL + a) * (zm - zL);
        const srcR = 0.5 * G * (hR + b) * (zR - zm);
        const up = fm > 0 ? L : R;
        const ft = fm * u[up];
        const fs = h[up] > H_DRY ? (fm * s[up]) / h[up] : 0;
        dh[L] -= r * fm; dh[R] += r * fm;
        dqy[L] -= r * (fp + srcL); dqy[R] += r * (fp - srcR);
        dqx[L] -= r * ft; dqx[R] += r * ft;
        ds[L] -= r * fs; ds[R] += r * fs;
      }
    }
    // side walls: pressure reaction only
    for (let i = lo[0]; i <= hi[0]; i++) if (h[i] > H_DRY) dqy[i] += r * 0.5 * G * h[i] * h[i];
    const b = (ny - 1) * nx;
    for (let i = lo[ny - 1]; i <= hi[ny - 1]; i++) {
      const k = b + i;
      if (h[k] > H_DRY) dqy[k] -= r * 0.5 * G * h[k] * h[k];
    }
  }

  /** Apply accumulated changes, friction, and rebuild velocities, extents and wave speed. */
  private finish(dt: number) {
    const { nx, ny, h, qx, qy, u, v, s, n, dh, dqx, dqy, ds, lo, hi } = this;
    const newLo = new Int32Array(ny), newHi = new Int32Array(ny);
    let maxRate = 0;
    for (let j = 0; j < ny; j++) {
      let first = nx, last = -1;
      // with dt = 0 the extents are unknown, so scan everything
      let a = 0, b = nx - 1;
      if (dt > 0) {
        a = lo[j]; b = hi[j];
        if (j > 0) { a = Math.min(a, lo[j - 1]); b = Math.max(b, hi[j - 1]); }
        if (j < ny - 1) { a = Math.min(a, lo[j + 1]); b = Math.max(b, hi[j + 1]); }
        if (b >= nx) b = nx - 1;
      }
      for (let k = j * nx + a, end = j * nx + b; k <= end; k++) {
        let hk = h[k] + dh[k];
        let sk = s[k] + ds[k];
        dh[k] = 0; ds[k] = 0;
        if (hk < 0) { this.clipped -= hk * this.cellArea; hk = 0; }
        h[k] = hk; s[k] = sk > 0 ? sk : 0;
        if (hk <= H_DRY) {
          qx[k] = 0; qy[k] = 0; u[k] = 0; v[k] = 0; dqx[k] = 0; dqy[k] = 0;
          if (hk > 0) { const i = k - j * nx; if (i < first) first = i; if (i > last) last = i; }
          continue;
        }
        let px = qx[k] + dqx[k], py = qy[k] + dqy[k];
        dqx[k] = 0; dqy[k] = 0;
        let uu = px / hk, vv = py / hk;
        let sp = Math.sqrt(uu * uu + vv * vv);
        if (dt > 0 && sp > 1e-9) {
          // solve sp' (1 + K sp') = sp exactly, K = dt g n^2 / h^(4/3)
          const K = (dt * G * n[k] * n[k]) / (hk * Math.cbrt(hk));
          let f = 2 / (1 + Math.sqrt(1 + 4 * K * sp));
          if (sp * f > V_MAX) f = V_MAX / sp;
          uu *= f; vv *= f; px *= f; py *= f;
        }
        qx[k] = px; qy[k] = py; u[k] = uu; v[k] = vv;
        const rate = (uu < 0 ? -uu : uu) + (vv < 0 ? -vv : vv) + 2 * Math.sqrt(G * hk);
        if (rate > maxRate) maxRate = rate;
        const i = k - j * nx;
        if (i < first) first = i;
        if (i > last) last = i;
      }
      newLo[j] = first; newHi[j] = last;
    }
    for (let j = 0; j < ny; j++) {
      if (newHi[j] < newLo[j]) { lo[j] = nx; hi[j] = -1; }
      else { lo[j] = Math.max(0, newLo[j] - 1); hi[j] = Math.min(nx - 1, newHi[j] + 1); }
    }
    this.maxRate = maxRate;
  }
}
