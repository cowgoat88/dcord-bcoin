import { MAT, MATERIALS } from '../data/materials';
import type { Terrain } from './terrain';
import { G, type Water } from './water';

/**
 * Bed evolution.
 *  - Fine soils and embankment fill: excess shear E = kd (tau - tauC), entrained to suspension.
 *  - Sand and gravel: Meyer-Peter Mueller bedload, upwinded with the flow (sand also suspends).
 *  - Suspended load is advected by the water solver and settles at `settling` m/s.
 *  - Faces steeper than the material can hold slump downhill.
 * Bulk bed volume and solid volume differ by the porosity.
 */
const RHO_G = 9810;
export const POROSITY = 0.4;
const SOLID = 1 - POROSITY;
const S1 = 1.65;
const THETA_C = 0.047;
const C_MAX = 0.25;

export class Sediment {
  /** settling velocity, m/s: fine to medium sand */
  settling = 0.012;
  /** shear below which the suspended load is fully allowed to settle, Pa */
  tauDeposit = 1.5;
  /** bed-change acceleration. 1 = real time */
  morfac = 1;
  /** cumulative solids leaving as bedload at the open edge, m3 */
  outBedload = 0;
  /** upstream columns with a sediment supply: bedload leaves them without lowering the bed */
  feedColumns = 0;
  /**
   * River mode: grains settle at every flow strength, so the load tends to a transport capacity
   * instead of growing without limit, and the feed columns supply that load. `morfac` then scales
   * bed change only. Off by default: Mill Creek is tuned to one-way entrainment.
   */
  capacity = false;
  /** cumulative solids supplied that way, m3 */
  inBedload = 0;
  /** solids supplied in suspension at the feed columns, m3 */
  inSuspended = 0;
  /** shear stress of the last update, Pa */
  readonly tau: Float64Array;
  private readonly dz: Float64Array;

  constructor(private w: Water, private t: Terrain) {
    this.tau = new Float64Array(w.h.length);
    this.dz = new Float64Array(w.h.length);
  }

  /** Total solids in bed and water, m3; constant apart from outflow (when morfac = 1). */
  solids(): number { return this.t.solidVolume() * SOLID + this.w.suspended(); }

  step(dt: number) {
    const { w, t, tau, dz } = this;
    const { nx, ny, dx } = w;
    const { h, u, v, s, n } = w;
    const mdt = dt * this.morfac;
    // suspension exchange, shear stress
    for (let j = 0; j < ny; j++) for (let i = 0, k = j * nx; i < nx; i++, k++) {
      const hk = h[k];
      if (hk < 0.01) {
        tau[k] = 0;
        if (s[k] > 0) this.settle(k, s[k]);
        continue;
      }
      const sp2 = u[k] * u[k] + v[k] * v[k];
      const tk = (RHO_G * n[k] * n[k] * sp2) / Math.cbrt(hk);
      tau[k] = tk;
      if (s[k] > 0) {
        const free = this.capacity ? 1 : Math.max(0, 1 - tk / this.tauDeposit);
        const fall = s[k] * (1 - Math.exp((-this.settling * free * dt) / hk));
        if (fall > 0 && !(this.capacity && i < this.feedColumns)) this.settle(k, fall);
      }
      if (tk > 0.3) {
        const m = MATERIALS[t.surface(k)];
        if (this.capacity) {
          if (i < this.feedColumns) {
            const sand = MATERIALS[MAT.SAND];
            const want = Math.min(C_MAX, (sand.kd * Math.max(0, tk - sand.tauC) * SOLID) / this.settling) * hk;
            this.inSuspended += (want - s[k]) * dx * dx; s[k] = want;
          } else if (m.kd > 0 && tk > m.tauC) {
            const room = Math.max(0, C_MAX * hk - s[k]) / SOLID;
            const e = t.erode(k, Math.min(m.kd * (tk - m.tauC) * dt, room) * this.morfac);
            if (e > 0) { s[k] += (e / this.morfac) * SOLID; t.updateRoughness(k); }
          }
        } else if (m.kd > 0 && tk > m.tauC && i >= this.feedColumns) {
          const room = Math.max(0, C_MAX * hk - s[k]) / SOLID;
          const e = t.erode(k, Math.min(m.kd * (tk - m.tauC) * mdt, room, 0.25));
          if (e > 0) { s[k] += e * SOLID; t.updateRoughness(k); }
        }
      }
    }
    // bedload
    for (let j = 0; j < ny; j++) for (let i = 0, k = j * nx; i < nx; i++, k++) {
      if (tau[k] < 0.3) continue;
      const m = MATERIALS[t.surface(k)];
      if (m.d === 0) continue;
      const ex = tau[k] / (S1 * RHO_G * m.d) - THETA_C;
      if (ex <= 0) continue;
      const qb = 8 * ex * Math.sqrt(ex) * Math.sqrt(S1 * G * m.d * m.d * m.d);
      const sp = Math.hypot(u[k], v[k]);
      const cx = u[k] / sp, cy = v[k] / sp;
      const ax = Math.abs(cx), ay = Math.abs(cy);
      const kx = cx > 0 ? (i < nx - 1 ? k + 1 : -1) : i > 0 ? k - 1 : -2;
      const ky = cy > 0 ? (j < ny - 1 ? k + nx : -2) : j > 0 ? k - nx : -2;
      const want = (qb * mdt * (ax + ay)) / (dx * SOLID);
      const got = Math.min(want, 0.3 * t.layerThickness(k), 0.2);
      if (got <= 0) continue;
      const px = (got * ax) / (ax + ay), py = got - px;
      // move only what can be received; -1 is the open east edge, -2 a wall
      let moved = 0;
      if (kx >= 0) { dz[kx] += px; moved += px; }
      else if (kx === -1 && w.openEast) { this.outBedload += px * dx * dx * SOLID; moved += px; }
      if (ky >= 0) { dz[ky] += py; moved += py; }
      if (i < this.feedColumns) this.inBedload += moved * dx * dx * SOLID;
      else dz[k] -= moved;
    }
    for (let k = 0; k < dz.length; k++) {
      const d = dz[k];
      if (d === 0) continue;
      dz[k] = 0;
      if (this.capacity && k % nx < this.feedColumns) {
        // the feed bed is fixed: sand passed between feed cells was never supplied to the river
        this.inBedload -= d * dx * dx * SOLID;
        continue;
      }
      if (d > 0) t.deposit(k, d);
      else {
        let left = -d;
        for (let pass = 0; pass < 3 && left > 1e-12; pass++) left -= t.erode(k, left);
      }
      t.updateRoughness(k);
    }
  }

  private settle(k: number, solids: number) {
    this.w.s[k] -= solids;
    this.t.deposit(k, (solids / SOLID) * (this.capacity ? this.morfac : 1));
    this.t.updateRoughness(k);
  }

  /** One relaxation pass of slumping. Returns bulk volume moved, m3. */
  slump(): number {
    const { nx, ny, dx } = this.w;
    const { z } = this.t;
    let moved = 0;
    const pair = (a: number, b: number) => {
      const hi = z[a] > z[b] ? a : b, lo = hi === a ? b : a;
      const drop = z[hi] - z[lo];
      if (drop < 0.3 * dx) return;
      const m = this.t.surface(hi);
      // a concrete chute has walls that hold back the fill beside it
      if (m === MAT.CONCRETE || m === MAT.ROCK || this.t.surface(lo) === MAT.CONCRETE) return;
      const limit = MATERIALS[m].repose * dx;
      if (drop <= limit) return;
      const e = this.t.erode(hi, Math.min(0.25 * (drop - limit), 0.5));
      if (e <= 0) return;
      this.t.deposit(lo, e);
      this.t.updateRoughness(hi); this.t.updateRoughness(lo);
      moved += e;
    };
    for (let j = 0; j < ny; j++) for (let i = 0, k = j * nx; i < nx; i++, k++) {
      if (i < nx - 1) pair(k, k + 1);
      if (j < ny - 1) pair(k, k + nx);
    }
    return moved * dx * dx;
  }
}
