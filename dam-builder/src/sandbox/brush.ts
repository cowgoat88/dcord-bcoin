import type { MatId } from '../data/materials';
import type { Terrain } from '../sim/terrain';

export type BrushTool = 'dig' | 'raise' | 'flatten' | 'smooth';
export interface Brush { tool: BrushTool; radius: number; /** m/s at the centre */ rate: number; mat: MatId }
type Before = [z: number, nat: number, dep: number, fillMat: number];

/** One press of the pointer. Ground moves with real time held, not simulated time. */
export class Stroke {
  /** ground before the stroke, for the cells it touched */
  readonly before = new Map<number, Before>();
  private readonly level: number;

  constructor(private t: Terrain, private b: Brush, private x: number, private y: number) {
    const i = clamp(Math.floor(x / t.dx), t.nx), j = clamp(Math.floor(y / t.dx), t.ny);
    this.level = t.z[j * t.nx + i];
  }

  /** Move to (x, y) over `dt` seconds of holding. Effort is spread along the way. */
  apply(x: number, y: number, dt: number) {
    const L = Math.hypot(x - this.x, y - this.y), n = Math.max(1, Math.ceil(L / (this.b.radius * 0.35)));
    for (let m = 1; m <= n; m++) this.dab(this.x + ((x - this.x) * m) / n, this.y + ((y - this.y) * m) / n, dt / n);
    this.x = x; this.y = y;
  }

  private dab(x: number, y: number, dt: number) {
    const { t, b } = this, { nx, ny, dx, z } = t, R = b.radius;
    const i0 = Math.max(0, Math.floor((x - R) / dx)), i1 = Math.min(nx - 1, Math.floor((x + R) / dx));
    const j0 = Math.max(0, Math.floor((y - R) / dx)), j1 = Math.min(ny - 1, Math.floor((y + R) / dx));
    const goals: [number, number][] = [];
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const d = Math.hypot((i + 0.5) * dx - x, (j + 0.5) * dx - y) / R;
      if (d >= 1) continue;
      const k = j * nx + i, reach = b.rate * dt * (1 - d * d) * (b.tool === 'flatten' ? 1.6 : 1);
      let goal = z[k];
      if (b.tool === 'dig') goal -= reach;
      else if (b.tool === 'raise') goal += reach;
      else if (b.tool === 'flatten') goal += Math.max(-reach, Math.min(reach, this.level - goal));
      else {
        let sum = 0, c = 0;
        for (let q = Math.max(0, j - 1); q <= Math.min(ny - 1, j + 1); q++) for (let p = Math.max(0, i - 1); p <= Math.min(nx - 1, i + 1); p++) { sum += z[q * nx + p]; c++; }
        goal += (sum / c - goal) * (1 - Math.exp(-6 * reach));
      }
      if (goal !== z[k]) goals.push([k, goal]);
    }
    for (const [k, goal] of goals) {
      if (!this.before.has(k)) this.before.set(k, [z[k], t.nat[k], t.dep[k], t.fillMat[k]]);
      t.setLevel(k, goal, b.tool === 'smooth' ? t.surface(k) : b.mat);
    }
  }

  /** Put the touched ground back as it was. */
  undo() {
    const { t } = this;
    for (const [k, [z, nat, dep, mat]] of this.before) { t.z[k] = z; t.nat[k] = nat; t.dep[k] = dep; t.fillMat[k] = mat; t.updateRoughness(k); }
  }
}
const clamp = (v: number, n: number) => Math.min(n - 1, Math.max(0, v));
