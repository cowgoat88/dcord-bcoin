import { MAT, MATERIALS, type MatId } from '../data/materials';
import { inCore, type DamDesign, type Section } from '../sim/section/geometry';
import type { Terrain } from '../sim/terrain';

export type Pt = [number, number];
export const FACING = 0.6;
const APRON = 12;

/** Dam laid out on the terrain grid. */
export interface DamLayout {
  a: Pt; b: Pt; length: number;
  design: DamDesign;
  section: Section;
  /** station range of the spillway */
  spill: [number, number];
  /** target elevation, NaN outside the works */
  target: Float64Array;
  /** offset from the axis (downstream positive) and station along it */
  off: Float32Array;
  sta: Float32Array;
  /** 1 embankment, 2 spillway, 3 riprap apron */
  kind: Uint8Array;
  fill: number;
  cut: number;
  cost: number;
  warnings: string[];
}

/** Stretch a drawn line along its direction until both ends meet ground above `level`. */
export function extendAxis(t: Terrain, p: Pt, q: Pt, level: number): [Pt, Pt] {
  if (p[1] > q[1]) [p, q] = [q, p];
  const L = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
  const ux = (q[0] - p[0]) / L, uy = (q[1] - p[1]) / L;
  const mid: Pt = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  const out: Pt[] = [];
  for (const dir of [-1, 1]) {
    let end: Pt = mid;
    for (let s = 0; s < 400; s += t.dx / 2) {
      const x = mid[0] + dir * s * ux, y = mid[1] + dir * s * uy;
      if (x < 1 || y < 1 || x > t.nx * t.dx - 1 || y > t.ny * t.dx - 1) break;
      end = [x, y];
      if (s > L * 0.25 && groundAt(t, x, y) > level + 0.3) break;
    }
    out.push(end);
  }
  return [out[0], out[1]];
}

export function groundAt(t: Terrain, x: number, y: number): number {
  const i = Math.min(t.nx - 1, Math.max(0, Math.floor(x / t.dx)));
  const j = Math.min(t.ny - 1, Math.max(0, Math.floor(y / t.dx)));
  return t.original[j * t.nx + i];
}

export function sectionFor(t: Terrain, a: Pt, b: Pt, design: DamDesign): Section {
  let ground = Infinity, rock = 0;
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  for (let s = 0; s <= L; s += t.dx / 2) {
    const x = a[0] + ((b[0] - a[0]) * s) / L, y = a[1] + ((b[1] - a[1]) * s) / L;
    const g = groundAt(t, x, y);
    if (g < ground) { ground = g; rock = t.rock[Math.floor(y / t.dx) * t.nx + Math.floor(x / t.dx)]; }
  }
  return { design, ground, rock: Math.min(rock, ground - 1), foundation: MAT.TURF };
}

/** `spillPos` runs 0..1 along the axis. */
export function layoutDam(t: Terrain, p: Pt, q: Pt, design: DamDesign, spillPos: number): DamLayout {
  const [a, b] = extendAxis(t, p, q, design.crest);
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const ux = (b[0] - a[0]) / length, uy = (b[1] - a[1]) / length;
  const section = sectionFor(t, a, b, design);
  const N = t.z.length, A = t.dx * t.dx, w = design.crestWidth / 2;
  const target = new Float64Array(N).fill(NaN), off = new Float32Array(N), sta = new Float32Array(N), kind = new Uint8Array(N);
  const half = design.spillwayWidth / 2;
  const centre = half + 2 + Math.max(0, length - 2 * half - 4) * spillPos;
  const spill: [number, number] = [centre - half, centre + half];
  const recess = Math.max(0, design.crest - design.spillwayCrest);
  let fill = 0, cut = 0, cost = 0;
  for (let j = 0; j < t.ny; j++) for (let i = 0; i < t.nx; i++) {
    const k = j * t.nx + i, x = (i + 0.5) * t.dx - a[0], y = (j + 0.5) * t.dx - a[1];
    const s = x * ux + y * uy, d = x * uy - y * ux;
    off[k] = d; sta[k] = s;
    if (s < 0 || s > length) continue;
    const g = t.z[k];
    const z = d < -w ? design.crest - (-d - w) / design.upSlope : d > w ? design.crest - (d - w) / design.downSlope : design.crest;
    const inSpill = design.spillwayWidth > 0 && s >= spill[0] && s < spill[1];
    if (!inSpill) {
      if (z <= g) continue;
      target[k] = z; kind[k] = 1;
      fill += (z - g) * A;
      cost += columnCost(section, d, g, z) * A;
      continue;
    }
    const zs = z - recess;
    if (zs > g) { target[k] = zs; kind[k] = 2; fill += (zs - g) * A; cost += columnCost(section, d, g, zs) * A; }
    else if (d < w + 2 && g > design.spillwayCrest && d > -60) { target[k] = design.spillwayCrest; kind[k] = 2; }
    else if (d >= w + 2 && design.spillwayCrest - (d - w) / design.downSlope > section.ground - 1 && g - zs < recess + 6 && d < 60) { target[k] = zs; kind[k] = 2; }
    else continue;
    if (target[k] < g) {
      const soil = Math.min(g - target[k], Math.max(0, g - t.rock[k]));
      cut += (g - target[k]) * A;
      cost += (soil * 5 + (g - target[k] - soil) * MATERIALS[MAT.ROCK].cost) * A;
    }
    cost += MATERIALS[design.spillwayLining].cost * FACING * A;
  }
  // riprap apron where the chute lands
  for (let j = 1; j < t.ny - 1; j++) for (let i = 1; i < t.nx - 1; i++) {
    const k = j * t.nx + i;
    if (kind[k] || off[k] <= w || sta[k] < spill[0] - 3 || sta[k] > spill[1] + 3) continue;
    const back = Math.ceil(APRON / t.dx);
    for (let m = 1; m <= back; m++) {
      const x = (i + 0.5) * t.dx - m * t.dx * uy, y = (j + 0.5) * t.dx + m * t.dx * ux;
      const kb = Math.min(t.ny - 1, Math.max(0, Math.floor(y / t.dx))) * t.nx + Math.min(t.nx - 1, Math.max(0, Math.floor(x / t.dx)));
      if (kind[kb] === 2) { kind[k] = 3; target[k] = t.z[k]; cost += MATERIALS[MAT.RIPRAP].cost * A * 0.8; break; }
    }
  }
  if (design.facing !== null)
    for (let k = 0; k < N; k++) if (kind[k] === 1 && off[k] > w) cost += MATERIALS[design.facing].cost * FACING * A;
  const warnings: string[] = [];
  if (groundAt(t, ...a) < design.crest || groundAt(t, ...b) < design.crest)
    warnings.push('The crest is higher than the valley sides here. Water can pass around the end of the dam.');
  if (recess < 0.6) warnings.push('The spillway crest is less than 0.6 m below the dam crest.');
  if (design.spillwayWidth + 6 > length) warnings.push('The spillway is as wide as the dam.');
  return { a, b, length, design, section, spill, target, off, sta, kind, fill, cut, cost, warnings };
}

function columnCost(s: Section, d: number, from: number, to: number): number {
  const parts = 6, h = (to - from) / parts;
  let c = 0;
  for (let p = 0; p < parts; p++) {
    const z = from + (p + 0.5) * h;
    c += MATERIALS[inCore(s, d, z) ? s.design.core! : s.design.shell].cost * h;
  }
  if (s.design.drain !== 'none' && d > s.design.crestWidth / 2) c += s.design.drain === 'blanket' ? 9 : 5;
  return c;
}

/** Material inside the finished dam, used as erosion cuts into it. */
export function zoneLookup(l: DamLayout): (k: number, z: number) => MatId | null {
  const { design: d, section } = l;
  return (k, z) => {
    if (l.kind[k] === 0 || l.kind[k] === 3) return null;
    const depth = l.target[k] - z;
    if (l.kind[k] === 2 && depth < FACING) return d.spillwayLining;
    if (d.facing !== null && l.off[k] > d.crestWidth / 2 && depth < FACING) return d.facing;
    return inCore(section, l.off[k], z) ? d.core : d.shell;
  };
}
