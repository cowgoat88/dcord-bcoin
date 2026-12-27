import { MAT, MATERIALS, type MatId, type Material } from '../../data/materials';

/** Player-facing dam design. Slopes are horizontal : 1 vertical. */
export interface DamDesign {
  crest: number;
  crestWidth: number;
  upSlope: number;
  downSlope: number;
  shell: MatId;
  core: MatId | null;
  /** core top width, m; the core widens downward at `coreBatter` : 1 on each side */
  coreWidth: number;
  drain: 'none' | 'toe' | 'blanket';
  /** surface protection on the downstream face */
  facing: MatId | null;
  spillwayWidth: number;
  /** spillway crest elevation */
  spillwayCrest: number;
  spillwayLining: MatId;
}
export const CORE_BATTER = 0.25;
export const DRAIN_THICK = 1;

/** Vertical slice through the dam at its deepest point. x = 0 on the dam axis, positive downstream. */
export interface Section {
  design: DamDesign;
  /** ground elevation under the dam (taken as level) and bedrock elevation */
  ground: number;
  rock: number;
  foundation: MatId;
}

export function toes(s: Section): [number, number] {
  const H = Math.max(0, s.design.crest - s.ground), w = s.design.crestWidth / 2;
  return [-(w + H * s.design.upSlope), w + H * s.design.downSlope];
}

export function surfaceAt(s: Section, x: number): number {
  const d = s.design, w = d.crestWidth / 2;
  const z = x < -w ? d.crest - (-x - w) / d.upSlope : x > w ? d.crest - (x - w) / d.downSlope : d.crest;
  return Math.max(s.ground, z);
}

export function inCore(s: Section, x: number, z: number): boolean {
  const d = s.design;
  return d.core !== null && z < d.crest - 0.3
    && Math.abs(x) <= d.coreWidth / 2 + (d.crest - z) * CORE_BATTER;
}

/** Drain zone: a gravel toe or a blanket reaching in under the downstream shell. */
export function inDrain(s: Section, x: number, z: number): boolean {
  const d = s.design;
  if (d.drain === 'none' || z < s.ground || z > s.ground + drainTop(s)) return false;
  const [, toe] = toes(s);
  const H = d.crest - s.ground;
  const coreFoot = d.core !== null ? d.coreWidth / 2 + H * CORE_BATTER : 0;
  const len = (toe - Math.max(coreFoot, d.crestWidth / 2)) * (d.drain === 'blanket' ? 0.7 : 0.25);
  return x <= toe && x >= toe - len;
}
function drainTop(s: Section) {
  return s.design.drain === 'toe' ? Math.max(DRAIN_THICK, (s.design.crest - s.ground) * 0.2) : DRAIN_THICK;
}

/** Material at a point, or null for air. */
export function materialAt(s: Section, x: number, z: number): Material | null {
  if (z > surfaceAt(s, x) || z < s.rock) return null;
  if (inCore(s, x, z)) return MATERIALS[s.design.core!]; // the core is keyed down to bedrock
  if (z <= s.ground) return MATERIALS[s.foundation];
  if (inDrain(s, x, z)) return MATERIALS[MAT.GRAVEL];
  return MATERIALS[s.design.shell];
}
