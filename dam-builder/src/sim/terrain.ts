import { MAT, MATERIALS, type MatId } from '../data/materials';
import type { Grid, Water } from './water';

/**
 * Layered ground. From the bottom: bedrock (never erodes), native soil up to `nat`,
 * placed fill up to `z - dep`, then loose deposited sediment `dep`.
 * `z` is shared with the water solver.
 */
export class Terrain {
  readonly nx: number;
  readonly ny: number;
  readonly dx: number;
  readonly z: Float64Array;
  readonly rock: Float64Array;
  readonly nat: Float64Array;
  readonly natMat: Uint8Array;
  readonly fillMat: Uint8Array;
  readonly dep: Float64Array;
  /** ground before any works or erosion, for cut/fill and erosion maps */
  readonly original: Float64Array;

  /** material inside a zoned embankment; null where the cell is not part of one */
  zoned: ((k: number, z: number) => MatId | null) | null = null;

  constructor(grid: Grid, private water: Water) {
    this.nx = grid.nx; this.ny = grid.ny; this.dx = grid.dx;
    const N = grid.nx * grid.ny;
    this.z = water.z;
    this.rock = new Float64Array(N).fill(-1e3);
    this.nat = new Float64Array(N);
    this.natMat = new Uint8Array(N).fill(MAT.TURF);
    this.fillMat = new Uint8Array(N).fill(MAT.SILT);
    this.dep = new Float64Array(N);
    this.original = new Float64Array(N);
  }

  /** Freeze current z as native ground. */
  setNative() {
    this.nat.set(this.z); this.original.set(this.z); this.dep.fill(0);
    for (let k = 0; k < this.z.length; k++) this.updateRoughness(k);
  }

  surface(k: number): MatId {
    if (this.dep[k] > 1e-3) return MAT.SAND;
    if (this.z[k] - this.dep[k] > this.nat[k] + 1e-3)
      return this.zoned?.(k, this.z[k] - 1e-3) ?? (this.fillMat[k] as MatId);
    if (this.z[k] <= this.rock[k] + 1e-3) return MAT.ROCK;
    return this.natMat[k] as MatId;
  }

  /** thickness of the current surface layer, m */
  layerThickness(k: number): number {
    if (this.dep[k] > 1e-3) return this.dep[k];
    const t = this.z[k] - this.dep[k];
    if (t > this.nat[k] + 1e-3) return t - this.nat[k];
    return Math.max(0, t - this.rock[k]);
  }

  updateRoughness(k: number) { this.water.n[k] = MATERIALS[this.surface(k)].n; }

  /** Remove up to dz from the surface layer. Returns the thickness removed. */
  erode(k: number, dz: number): number {
    const m = Math.min(dz, this.layerThickness(k));
    if (m <= 0) return 0;
    if (this.dep[k] > 1e-3) this.dep[k] -= m;
    else if (this.z[k] - this.dep[k] <= this.nat[k] + 1e-3) this.nat[k] -= m;
    this.z[k] -= m;
    return m;
  }

  /** Add loose sediment. */
  deposit(k: number, dz: number) { this.dep[k] += dz; this.z[k] += dz; }

  /** Excavate or fill to an elevation. Returns the signed volume change, m3. */
  setLevel(k: number, level: number, mat: MatId): number {
    const from = this.z[k];
    const to = Math.max(level, this.rock[k]);
    if (to < from) {
      this.dep[k] = Math.max(0, this.dep[k] - (from - to));
      this.z[k] = to;
      if (this.nat[k] > to) this.nat[k] = to;
    } else if (to > from) {
      // deposits are buried with the native ground
      if (from - this.dep[k] <= this.nat[k] + 1e-3) this.nat[k] = from;
      this.dep[k] = 0;
      this.z[k] = to;
      this.fillMat[k] = mat;
    }
    this.updateRoughness(k);
    return (to - from) * this.dx * this.dx;
  }

  solidVolume(): number {
    let t = 0;
    for (let k = 0; k < this.z.length; k++) t += this.z[k];
    return t * this.dx * this.dx;
  }
}
