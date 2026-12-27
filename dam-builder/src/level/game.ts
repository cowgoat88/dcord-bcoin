import { MAT, MATERIALS, type MatId } from '../data/materials';
import { cellAt, conduitFlow, patch, runConduit, type Conduit } from '../sim/conduit';
import { PIPING_START, TARGET, runChecks, type Checks } from '../sim/section/checks';
import { type DamDesign, toes } from '../sim/section/geometry';
import { Sediment } from '../sim/sediment';
import { Terrain } from '../sim/terrain';
import { Water } from '../sim/water';
import { layoutDam, zoneLookup, type DamLayout, type Pt } from './dam';
import { FLOW, GRID, buildMillCreek, hydrograph, inflowCells } from './millCreek';

export type Phase = 'plan' | 'build' | 'built' | 'fill' | 'full' | 'flood' | 'won' | 'failed';

export const RULES = {
  funds: 700_000,
  par: 420_000,
  storage: 45_000,
  downstreamLimit: 70,
  /** erosion allowed below the dam for the third star, m3 */
  scour: 3500,
  buildTime: 2400,
  constructionFloodAt: 900,
  floodTime: 4800,
  /** longest total interruption of fill placement before the season is lost */
  maxStall: 600,
};
const DIG_COST = 5;
const CHANNEL_CLOSE_FACTOR = 2;

/** Quantities in the text are tokens the interface formats: {L:m} {D:m, fine} {Q:m3/s} {V:m3 water} {E:m3 soil}. */
export interface Report {
  won: boolean;
  title: string;
  cause: string;
  number: string;
  advice: string;
  stars: number;
  starNotes: { ok: boolean; text: string }[];
}

interface Snapshot {
  z: Float64Array; nat: Float64Array; rock: Float64Array; dep: Float64Array; fillMat: Uint8Array; natMat: Uint8Array;
  h: Float64Array; qx: Float64Array; qy: Float64Array; s: Float64Array; diversion: Uint8Array;
  conduit: Conduit | null; spent: number;
}

export interface SaveData {
  version: number;
  z: string; nat: string; rock: string; dep: string; fillMat: string; natMat: string; diversion: string;
  conduit: Conduit | null; spent: number; axis: [Pt, Pt] | null; design: DamDesign; spillPos: number;
}
function pack(a: Uint8Array): string {
  let s = '';
  for (let i = 0; i < a.length; i += 8192) s += String.fromCharCode(...a.subarray(i, i + 8192));
  return btoa(s);
}
const unpack = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export const defaultDesign = (ground: number): DamDesign => ({
  crest: round(ground + 9), crestWidth: 5, upSlope: 3, downSlope: 2.5, shell: MAT.SILT, core: null, coreWidth: 3,
  drain: 'none', facing: null, spillwayWidth: 10, spillwayCrest: round(ground + 7), spillwayLining: MAT.CONCRETE,
});
const round = (v: number) => Math.round(v * 10) / 10;

/** Headless game: owns the simulation, applies player commands, decides outcomes. */
export class Game {
  readonly water = new Water(GRID);
  readonly terrain = new Terrain(GRID, this.water);
  readonly sediment = new Sediment(this.water, this.terrain);
  phase: Phase = 'plan';
  spent = 0;
  conduit: Conduit | null = null;
  axis: [Pt, Pt] | null = null;
  design: DamDesign;
  spillPos = 0.5;
  layout: DamLayout | null = null;
  checks: Checks | null = null;
  report: Report | null = null;
  message = '';
  progress = 0;
  inflow = FLOW.base;
  pool = NaN;
  poolVolume = 0;
  /** seconds since the current phase began */
  clock = 0;
  history: { t: number; qin: number; qout: number; pool: number }[] = [];
  stats = { overtop: 0, peakOut: 0, peakPool: -Infinity, minCrest: Infinity, rework: 0 };
  pipe: { d: number; from: number; to: number; path: number[]; z: number; q: number; kd: number } | null = null;

  private readonly sources: number[];
  /** cells cut by the channel tool; left open while the dam is raised */
  private readonly diversion: Uint8Array;
  private undoStack: Snapshot[] = [];
  private beforeFlood: Float64Array | null = null;
  private beforeBuild: Snapshot | null = null;
  private initial: Snapshot;
  private since = 0;
  private acc = 0;
  private slow = 0;
  private lastCheck = -Infinity;
  private lastHistory = -Infinity;
  private outAvg = 0;
  /** 1 while the diversion gap is being plugged */
  private closing = 0;
  /** seconds into the design flood, which runs on after the outcome is known; -1 before it */
  private floodClock = -1;
  private stall = 0;
  /** ponded water has reached the top of the unfinished fill */
  private spilling = false;

  constructor() {
    buildMillCreek(this.terrain);
    this.sediment.feedColumns = 4;
    this.sources = inflowCells(this.terrain);
    this.diversion = new Uint8Array(this.water.h.length);
    while (this.water.time < 500) this.tick(this.water.stableDt());
    this.water.time = 0;
    this.design = defaultDesign(100 - 0.025 * 440);
    this.initial = this.snapshot();
  }

  // ---------- player commands ----------

  get remaining() { return RULES.funds - this.spent; }
  get canUndo() { return this.canEdit && this.undoStack.length > 0; }
  /** smoothed discharge leaving the valley, m3/s */
  get outflow() { return this.outAvg; }
  get canEdit() { return this.phase === 'plan'; }

  private edit(run: () => string | null): string | null {
    if (!this.canEdit) return 'Earthworks are only possible while planning.';
    const snap = this.snapshot();
    const err = run() ?? (this.spent > RULES.funds ? 'Not enough funds for that.' : null);
    if (err) { this.restore(snap); return err; }
    this.undoStack.push(snap);
    if (this.undoStack.length > 15) this.undoStack.shift();
    this.water.refresh();
    if (this.axis) this.relayout();
    return null;
  }

  undo() { const s = this.undoStack.pop(); if (s && this.canEdit) { this.restore(s); this.relayout(); } }

  reset() {
    this.restore(this.initial); this.undoStack = []; this.axis = null; this.layout = null; this.checks = null;
    this.toPlan();
  }

  /** Return to the plan as it stood when construction started. */
  revise() { if (this.beforeBuild) this.restore(this.beforeBuild); this.toPlan(); this.relayout(); }

  private toPlan() {
    this.phase = 'plan'; this.report = null; this.pipe = null; this.progress = 0; this.clock = 0; this.history = [];
    this.message = ''; this.inflow = FLOW.base; this.pool = NaN; this.poolVolume = 0; this.closing = 0; this.stall = 0; this.spilling = false; this.failCause = null; this.floodClock = -1;
    this.lastHistory = -Infinity; this.lastCheck = -Infinity;
    this.stats = { overtop: 0, peakOut: 0, peakPool: -Infinity, minCrest: Infinity, rework: 0 };
  }

  /** Round brush: positive amount fills, negative digs (m at the centre). */
  brush(p: Pt, radius: number, amount: number, mat: MatId): string | null {
    return this.edit(() => {
      this.each(p, radius, (k, d) => {
        const dz = amount * Math.max(0, 1 - (d / radius) ** 2);
        if (Math.abs(dz) > 0.02) this.earth(k, this.terrain.z[k] + dz, mat);
      });
      return null;
    });
  }

  /** Trapezoidal channel, `depth` below ground at its ends, or tied into the bed where an end meets water or another channel. */
  channel(p: Pt, q: Pt, width: number, depth: number): string | null {
    return this.edit(() => {
      const end = (e: Pt) => {
        const k = cellAt(this.water, e);
        return this.terrain.z[k] - (this.diversion[k] || this.water.h[k] > 0.1 ? 0 : depth);
      };
      const zp = end(p), zq = end(q);
      if (zp <= zq) return 'A channel must run downhill. Drag from upstream to downstream.';
      this.along(p, q, width / 2 + 8, (k, d, f) => {
        const level = zp + (zq - zp) * f + Math.max(0, d - width / 2) / 1.5;
        if (level < this.terrain.z[k] - 0.05) {
          if (this.terrain.z[k] - level > 0.4) this.diversion[k] = 1;
          this.earth(k, level, MAT.TURF);
        }
      });
      return null;
    });
  }

  /** Cofferdam or levee with a level crest `height` above the lowest ground on the line. */
  berm(p: Pt, q: Pt, height: number, mat: MatId): string | null {
    return this.edit(() => {
      let low = Infinity;
      this.along(p, q, 1.5, (k) => { low = Math.min(low, this.terrain.z[k]); });
      this.along(p, q, 2 + height * 2 + 2, (k, d) => {
        const level = low + height - Math.max(0, d - 2) / 2;
        if (level > this.terrain.z[k] + 0.05) { this.diversion[k] = 0; this.earth(k, level, mat); }
      });
      return null;
    });
  }

  layConduit(p: Pt, q: Pt, diameter: number): string | null {
    return this.edit(() => {
      const zIn = this.z(p), zOut = this.z(q), length = dist(p, q);
      if (length < 10) return 'That conduit is too short.';
      if (zOut >= zIn) return 'The outlet must be lower than the inlet. Drag from upstream to downstream.';
      this.conduit = { inlet: p, outlet: q, diameter, zIn, zOut, length, open: true, q: 0 };
      this.spent += conduitCost(length, diameter);
      for (const k of patch(this.water, cellAt(this.water, q))) {
        this.terrain.natMat[k] = MAT.RIPRAP; this.terrain.updateRoughness(k);
      }
      return null;
    });
  }

  setAxis(p: Pt, q: Pt): string | null {
    if (!this.canEdit) return 'The dam cannot move after construction starts.';
    if (dist(p, q) < 10) return 'Draw the axis across the valley.';
    if (Math.abs(q[1] - p[1]) < Math.abs(q[0] - p[0])) return 'The axis must cross the valley, not run along it.';
    const first = this.axis === null;
    this.axis = [p, q];
    if (first) {
      this.relayout();
      const g = this.layout!.section.ground;
      const d = this.design;
      this.design = { ...d, crest: round(g + 9), spillwayCrest: round(g + 7) };
    }
    this.relayout();
    return null;
  }

  setDesign(d: DamDesign, spillPos: number): string | null {
    if (!this.canEdit) return 'The design is fixed once construction starts.';
    this.design = d; this.spillPos = spillPos; this.relayout();
    return null;
  }

  relayout() {
    this.layout = this.axis ? layoutDam(this.terrain, this.axis[0], this.axis[1], this.design, this.spillPos) : null;
    this.checks = null;
  }

  /** Section analysis with the reservoir at the spillway crest. Cached until the design changes. */
  analyse(): Checks | null {
    if (this.layout && !this.checks) this.checks = runChecks(this.layout.section, this.design.spillwayCrest);
    return this.checks;
  }

  /** Reservoir volume and area behind the axis at a level, on current ground. */
  storageAt(level: number): { volume: number; area: number } {
    const l = this.layout;
    if (!l) return { volume: 0, area: 0 };
    const cells = this.basin(level, (k) => l.off[k] < 0);
    let v = 0;
    // the upstream shell takes up part of the basin
    for (const k of cells) v += Math.max(0, level - Math.max(this.terrain.z[k], l.target[k] || -Infinity));
    return { volume: v * this.water.cellArea, area: cells.length * this.water.cellArea };
  }

  startBuild(): string | null {
    if (this.phase !== 'plan') return 'Construction already started.';
    if (!this.layout) return 'Draw the dam axis first.';
    if (this.spent + this.layout.cost > RULES.funds) return 'The dam costs more than the remaining funds.';
    const c = this.conduit;
    if (c) for (const [name, p] of [['inlet', c.inlet], ['outlet', c.outlet]] as const) {
      const kind = this.layout.kind[cellAt(this.water, p)];
      if (kind === 1 || kind === 2) return `The dam would bury the conduit ${name}. Move the dam or lay a longer conduit.`;
    }
    this.beforeBuild = this.snapshot();
    this.phase = 'build'; this.clock = 0; this.progress = 0; this.history = [];
    const t = this.terrain, l = this.layout;
    t.zoned = zoneLookup(l);
    for (let k = 0; k < t.z.length; k++) {
      if (l.kind[k] === 3) { t.natMat[k] = MAT.RIPRAP; t.updateRoughness(k); }
      if (l.kind[k] === 2 && l.target[k] < t.z[k]) {
        t.rock[k] = Math.min(t.rock[k], l.target[k] - FLOOR); // rock excavation is priced in the layout
        t.setLevel(k, l.target[k], this.design.shell);
        t.natMat[k] = this.design.spillwayLining; t.updateRoughness(k);
      }
    }
    this.spent += l.cost;
    this.water.refresh();
    return null;
  }

  startFill(): string | null {
    if (this.phase !== 'built') return 'Finish the dam first.';
    if (this.conduit) { this.conduit.open = false; this.conduit.q = 0; this.spent += 8000; }
    this.phase = 'fill'; this.clock = 0; this.history = [];
    this.stats.peakOut = 0;
    return null;
  }

  startFlood(): string | null {
    if (this.phase !== 'full') return 'Fill the reservoir first.';
    this.phase = 'flood'; this.clock = 0; this.floodClock = 0;
    this.beforeFlood = this.terrain.z.slice(); this.history = []; this.lastHistory = -Infinity;
    this.stats.peakOut = 0;
    return null;
  }

  /** Plan state for saving. During a run this is the plan as it stood before construction. */
  save(): SaveData {
    const s = this.phase === 'plan' ? this.snapshot() : this.beforeBuild ?? this.snapshot();
    const f = (a: Float64Array) => pack(new Uint8Array(new Float32Array(a).buffer));
    return {
      version: 1, z: f(s.z), nat: f(s.nat), rock: f(s.rock), dep: f(s.dep), fillMat: pack(s.fillMat), natMat: pack(s.natMat),
      diversion: pack(s.diversion), conduit: s.conduit, spent: s.spent, axis: this.axis, design: this.design, spillPos: this.spillPos,
    };
  }

  load(d: SaveData) {
    if (d.version !== 1) return;
    const f = (a: string) => Float64Array.from(new Float32Array(unpack(a).buffer));
    this.restore({
      ...this.initial, z: f(d.z), nat: f(d.nat), rock: f(d.rock), dep: f(d.dep), fillMat: unpack(d.fillMat), natMat: unpack(d.natMat),
      diversion: unpack(d.diversion), conduit: d.conduit ? { ...d.conduit, open: true, q: 0 } : null, spent: d.spent,
    });
    this.axis = d.axis; this.design = d.design; this.spillPos = d.spillPos; this.undoStack = [];
    this.toPlan(); this.relayout();
  }

  // ---------- simulation ----------

  /** Advance by up to `seconds`, stopping early when `expired` says so. Returns time simulated. */
  advance(seconds: number, expired: () => boolean = () => false): number {
    let done = 0, n = 0;
    while (done < seconds) {
      const phase = this.phase;
      done += this.tick(Math.min(this.water.stableDt(), seconds - done + 1e-6));
      if (this.phase !== phase) break; // let the player see each change of phase
      if ((++n & 15) === 0 && expired()) break;
    }
    return done;
  }

  private tick(limit: number): number {
    const { water: w } = this;
    this.inflow = this.floodClock >= 0 ? hydrograph(this.floodClock, FLOW.flood)
      : this.phase === 'build' ? hydrograph(this.clock - RULES.constructionFloodAt, FLOW.construction) : FLOW.base;
    const dt = Math.min(limit, w.stableDt());
    for (const k of this.sources) w.inVolume += w.addVolume(k, (this.inflow * dt) / this.sources.length);
    if (this.conduit) runConduit(this.conduit, w, this.terrain, dt);
    if (this.pipe) this.stepPipe(dt);
    w.step(dt);
    this.clock += dt; this.acc += dt;
    if (this.floodClock >= 0) this.floodClock += dt;
    this.outAvg += (w.outflow - this.outAvg) * Math.min(1, dt / 20);
    if (++this.since >= 8) {
      this.sediment.step(this.acc);
      if (this.phase === 'build') this.placeFill(this.acc);
      this.slow += this.acc; this.since = 0; this.acc = 0;
      if (this.slow > 3) { this.slowStep(this.slow); this.slow = 0; }
    }
    return dt;
  }

  /** Housekeeping every few seconds: slumping, reservoir level, outcome checks. */
  private slowStep(dt: number) {
    this.sediment.slump();
    const l = this.layout;
    if (!l || this.phase === 'plan') return;
    this.measurePool();
    if (this.phase === 'fill') this.hurryPool(FLOW.base * dt * 60);
    else if (this.phase === 'build' && this.closing === 0) {
      // weeks pass in minutes here, so whatever the diversion cannot carry ponds quickly
      const surplus = FLOW.base - (this.conduit?.q ?? 0);
      if (surplus > 0.1) this.hurryPool(surplus * dt * 60); else this.spilling = false;
    }
    if (this.clock - this.lastHistory > 20 || this.clock < this.lastHistory) {
      this.lastHistory = this.clock;
      this.history.push({ t: this.clock, qin: this.inflow, qout: this.outAvg, pool: this.pool });
    }
    this.stats.peakOut = Math.max(this.stats.peakOut, this.outAvg);
    if (this.phase !== 'fill' && this.phase !== 'full' && this.phase !== 'flood') return;

    this.stats.peakPool = Math.max(this.stats.peakPool, this.pool);
    let crest = Infinity, over = 0;
    const w = l.design.crestWidth / 2;
    for (let k = 0; k < l.kind.length; k++) if (l.kind[k] === 1 && Math.abs(l.off[k]) <= w) {
      crest = Math.min(crest, this.terrain.z[k]); over = Math.max(over, this.water.h[k]);
    }
    this.stats.minCrest = Math.min(this.stats.minCrest, crest);
    if (over > 0.03) this.stats.overtop = Math.max(this.stats.overtop, over);

    if (!this.pipe && Math.abs(this.pool - this.lastCheck) > 0.4) { this.lastCheck = this.pool; if (this.structuralCheck()) return; }
    if (l.design.crest - crest > 1.5) { this.breached(); return; }
    if (this.phase === 'fill' && this.pool >= l.design.spillwayCrest - 0.02) {
      this.phase = 'full'; this.clock = 0;
      const v = this.storageAt(l.design.spillwayCrest).volume;
      if (v < RULES.storage) this.fail('Not enough storage', 'The reservoir is full but holds less than the town needs.',
        `{V:${v}} stored, {V:${RULES.storage}} required`,
        'Raise the spillway crest and the dam with it, or move the axis to where the valley behind it is wider.');
    }
    if (this.phase === 'flood' && this.clock > RULES.floodTime) this.finish();
  }

  private placeFill(dt: number) {
    const l = this.layout!, t = this.terrain, w = this.water;
    const H = l.design.crest - l.section.ground;
    // pool against the lift: the stream runs over the fill and nothing can be compacted
    if (this.closing === 0 && this.spilling && !this.hasGap() && this.pool < l.design.spillwayCrest - 0.1) {
      this.message = 'The stream is running over the fill. Work has stopped.';
      this.stalled(dt, l.design.crest - l.section.ground - H * this.progress);
      return;
    }
    this.progress = Math.min(1, this.progress + dt / RULES.buildTime);
    const lift = l.section.ground - 0.5 + (H + 0.5) * this.progress;
    let missing = 0, blocked = 0;
    const rate = (H / RULES.buildTime) * 3 * dt;
    for (let k = 0; k < l.kind.length; k++) {
      if (l.kind[k] !== 1 && l.kind[k] !== 2) continue;
      const goal = Math.min(l.target[k], lift), gap = goal - t.z[k];
      if (gap <= 0) continue;
      const isGap = this.diversion[k] === 1;
      if (isGap && this.closing === 0) continue;
      const flowing = w.h[k] > 0.015 && Math.hypot(w.u[k], w.v[k]) > 0.15;
      if (flowing && this.closing === 0) { blocked++; missing = Math.max(missing, l.target[k] - t.z[k]); continue; }
      const up = Math.min(gap, this.closing ? (H / 240) * dt : rate + 0.01);
      const vol = t.setLevel(k, t.z[k] + up, l.design.shell);
      if (isGap) this.spent += vol * MATERIALS[l.design.shell].cost * CHANNEL_CLOSE_FACTOR;
      if (this.progress >= 1) this.stats.rework += vol;
      missing = Math.max(missing, l.target[k] - t.z[k]);
    }
    if (this.progress < 1) {
      this.message = blocked > 3 ? 'Flowing water is blocking fill placement.' : '';
      if (blocked > 3) this.stalled(dt, missing);
      return;
    }
    // the gap is plugged fast, at low water, together with whatever the flow wore away beside it
    if (this.closing === 0 && this.hasGap()) { this.closing = 1; this.stall = 0; this.message = 'Closing the diversion channel.'; return; }
    if (missing < 0.1) {
      this.message = ''; this.phase = 'built'; this.clock = 0;
      const c = this.analyse()!;
      if (c.construction.fs < 1) {
        this.slide(c.construction.x1, c.construction.x2);
        this.fail('Slope failure during construction', 'Pore pressure trapped in the fresh fill reduced its strength until the slope slid.',
          `Factor of safety ${c.construction.fs.toFixed(2)}; failure below 1.00`, 'Flatten the slopes or use a freer-draining shell with a clay core.');
      }
      return;
    }
    this.stalled(dt, missing);
  }

  private hasGap() { const l = this.layout!; return this.diversion.some((v, k) => v === 1 && l.kind[k] === 1); }

  private stalled(dt: number, missing: number) {
    this.stall += dt;
    if (this.stall > RULES.maxStall) this.fail('Construction could not be finished',
      'Water kept running over the unfinished dam, and fill cannot be compacted in flowing water.',
      `{L:${missing}} of height still missing`,
      this.conduit ? 'The diversion was too small. Use a larger conduit, or a cofferdam to raise the water at its inlet.'
        : 'Give the stream another route before building: a conduit under the dam or a diversion channel.');
  }

  /** Recheck seepage and stability at the present reservoir level. True if the dam gave way. */
  private structuralCheck(): boolean {
    const l = this.layout!;
    if (Number.isNaN(this.pool) || this.pool < l.section.ground + 1) return false;
    const c = runChecks(l.section, Math.min(this.pool, l.design.crest - 0.05));
    if (c.steady.fs < 1) {
      this.slide(c.steady.x1, c.steady.x2);
      this.fail('Downstream slope failure', 'Seepage raised the water pressure inside the dam until the downstream slope slid.',
        `Factor of safety ${c.steady.fs.toFixed(2)} with the reservoir {L:${this.pool - l.section.ground}} deep; failure below 1.00`,
        'Add a drain to pull the seepage line down, flatten the downstream slope, or add a clay core.');
      return true;
    }
    if (c.piping < PIPING_START) {
      const mat = MATERIALS[l.design.shell];
      const sta = this.earthStation();
      const path = this.strip(sta, 1.3).filter((k) => l.kind[k] > 0);
      const [a, b] = toes(l.section);
      const at = (off: number) => path.reduce((m, k) => (Math.abs(l.off[k] - off) < Math.abs(l.off[m] - off) ? k : m), path[0]);
      this.pipe = { d: 0.06, from: at(a), to: at(b), path, z: this.terrain.original[at(0)] + 0.3, q: 0, kd: Math.max(mat.kd, 2e-6) };
      this.message = 'Muddy seepage is emerging at the downstream toe.';
      this.failCause = {
        title: 'Piping', cause: 'Seepage leaving the dam carried soil with it and tunnelled back to the reservoir.',
        number: `Exit gradient ${c.seepage.exitGradient.toFixed(2)}, critical ${c.seepage.critical.toFixed(2)}; safety ${c.piping.toFixed(1)}, target ${TARGET.piping}`,
        advice: 'Collect the seepage in a gravel drain before it reaches the face, or cut it off with a clay core.',
      };
    }
    return false;
  }
  private failCause: { title: string; cause: string; number: string; advice: string } | null = null;

  private stepPipe(dt: number) {
    const p = this.pipe!, l = this.layout!, w = this.water, t = this.terrain;
    const head = Math.max(0, w.z[p.from] + w.h[p.from] - p.z);
    const len = Math.max(10, l.off[p.to] - l.off[p.from]);
    p.q = conduitFlow(p.d, len, head, head, 0.03);
    const vol = -w.addVolume(p.from, -Math.min(p.q * dt, 0.4 * w.h[p.from] * w.cellArea));
    w.addVolume(p.to, vol);
    // wall shear in a full pipe: tau = rho g (d/4) (H/L)
    p.d += 2 * p.kd * 9810 * (p.d / 4) * (head / len) * dt;
    if (p.d < 0.18 * (l.design.crest - l.section.ground)) return;
    // the roof falls in and leaves a notch that overtopping flow then cuts deeper
    for (const k of p.path) t.setLevel(k, Math.max(p.z, Math.min(t.z[k], this.pool - 1)), l.design.shell);
    w.refresh();
    this.pipe = null; this.lastCheck = Infinity;
  }

  /** Drop the head of a slip and heave its toe, across a width set by the dam height. */
  private slide(x1: number, x2: number) {
    const l = this.layout!, t = this.terrain, H = l.design.crest - l.section.ground, sta = this.deepest();
    const downstream = x1 + x2 > 0;
    for (let k = 0; k < l.kind.length; k++) {
      const o = l.off[k];
      if (o < x1 || o > x2) continue;
      const across = 1 - ((l.sta[k] - sta) / (H * 1.6)) ** 2;
      if (across <= 0 || l.sta[k] < 0 || l.sta[k] > l.length) continue;
      const f = (o - x1) / (x2 - x1), toe = downstream ? f : 1 - f;
      const dz = 0.38 * H * across * Math.cos(Math.PI * Math.min(1, toe * 1.1)) * Math.min(1, 4 * Math.min(f, 1 - f) + 0.6);
      t.setLevel(k, t.z[k] - dz, l.design.shell);
    }
    this.water.refresh();
  }

  private breached() {
    const l = this.layout!;
    if (this.failCause) { const c = this.failCause; this.fail(c.title, c.cause, c.number, c.advice); return; }
    this.fail('Overtopped and breached',
      'Water ran over the crest and cut down through the embankment.',
      `Flow over the crest reached {D:${this.stats.overtop}} deep; spillway {L:${l.design.spillwayWidth}} wide`,
      'Widen the spillway, lower its crest, or raise the dam. Capacity follows Q = C·L·H^1.5, so extra head counts for more than extra width.');
  }

  private fail(title: string, cause: string, number: string, advice: string) {
    if (this.phase === 'failed') return;
    this.phase = 'failed'; this.message = '';
    this.report = { won: false, title, cause, number, advice, stars: 0, starNotes: [] };
    this.failCause = null;
  }

  private finish() {
    const c = this.analyse()!, l = this.layout!;
    if (this.stats.peakOut > RULES.downstreamLimit) {
      this.fail('Downstream flooding', 'The dam survived, but too much water reached the town.',
        `Peak {Q:${this.stats.peakOut}}, limit {Q:${RULES.downstreamLimit}}`, 'Hold back more water above the spillway crest.');
      return;
    }
    const scour = this.downstreamScour();
    const safe = c.steady.fs >= TARGET.steady && c.construction.fs >= TARGET.construction && c.drawdown.fs >= TARGET.drawdown && c.piping >= TARGET.piping;
    const starNotes = [
      { ok: true, text: 'Dam held the design flood' },
      { ok: safe, text: 'Every safety factor meets its target' },
      { ok: this.spent <= RULES.par && scour <= RULES.scour, text: `Built for $${RULES.par / 1000}k or less, with under {E:${RULES.scour}} of erosion below the dam` },
    ];
    this.phase = 'won';
    this.report = {
      won: true, title: 'The dam held', cause: `The flood peaked at {Q:${FLOW.flood.peak}} and the reservoir crested {D:${l.design.crest - this.stats.peakPool}} below the top of the dam.`,
      number: `Cost $${Math.round(this.spent / 1000)}k; peak downstream {Q:${this.stats.peakOut}}; {E:${scour}} eroded below the dam`,
      advice: safe ? '' : 'Some safety factors are below target. The dam survived this flood without the margin a real design needs.',
      stars: starNotes.filter((s) => s.ok).length, starNotes,
    };
  }

  /** Ground lost downstream of the dam axis during the flood, m3. */
  downstreamScour(): number {
    const l = this.layout!;
    let v = 0;
    for (let k = 0; k < l.off.length; k++) if (l.off[k] > 0) v += Math.max(0, this.beforeFlood![k] - this.terrain.z[k]);
    return v * this.water.cellArea;
  }

  // ---------- reservoir ----------

  private measurePool() {
    const l = this.layout!, w = this.water;
    const [toeUp] = toes(l.section);
    const strip = this.strip(this.deepest(), 6);
    let level = -Infinity;
    for (const k of strip) if (l.off[k] < 0 && l.off[k] > toeUp - 12 && w.h[k] > 0.05) level = Math.max(level, w.z[k] + w.h[k]);
    this.pool = level === -Infinity ? NaN : level;
    if (Number.isNaN(this.pool)) { this.poolVolume = 0; return; }
    let v = 0;
    for (const k of this.basin(this.pool, (c) => l.off[c] < 0)) v += w.h[k];
    this.poolVolume = v * w.cellArea;
  }

  /**
   * Level-pool routing for slow filling: add `volume` to the ponded water as a level rise.
   * Does nothing once the pool can spill past the dam, where the full solver takes over.
   */
  private hurryPool(volume: number) {
    const l = this.layout!, w = this.water, z = this.terrain.z;
    this.spilling = false;
    const c = this.conduit;
    const seed = c && c.open ? cellAt(w, c.inlet) : this.seed();
    const from = c && c.open ? (w.h[seed] > 0.05 ? z[seed] + w.h[seed] : NaN) : this.pool;
    if (Number.isNaN(from)) return;
    const limit = this.phase === 'fill' ? l.design.spillwayCrest + 0.05 : Infinity;
    const cells = this.basin(from + 0.04, () => true, seed);
    for (const k of cells) if (l.off[k] > l.design.crestWidth / 2) { this.spilling = true; return; }
    const rise = Math.min(0.04, volume / (cells.length * w.cellArea), limit - from);
    if (rise <= 0) return;
    for (const k of cells) {
      const need = from + rise - z[k] - w.h[k];
      if (need > 0) w.inVolume += w.addVolume(k, need * w.cellArea);
    }
    w.refresh();
  }

  /** Cells connected to the seed with ground below `level`. */
  private basin(level: number, allow: (k: number) => boolean, seed = this.seed()): number[] {
    const { nx, ny } = this.water, z = this.terrain.z;
    if (seed < 0 || z[seed] >= level) return [];
    const seen = new Uint8Array(z.length), out = [seed];
    seen[seed] = 1;
    for (let p = 0; p < out.length; p++) {
      const k = out[p], i = k % nx, j = (k / nx) | 0;
      for (const n of [i > 0 ? k - 1 : -1, i < nx - 1 ? k + 1 : -1, j > 0 ? k - nx : -1, j < ny - 1 ? k + nx : -1])
        if (n >= 0 && !seen[n] && z[n] < level && allow(n)) { seen[n] = 1; out.push(n); }
    }
    return out;
  }

  /** Lowest cell just upstream of the dam. */
  private seed(): number {
    const l = this.layout;
    if (!l) return -1;
    const [toeUp] = toes(l.section);
    let best = -1;
    for (let k = 0; k < l.off.length; k++)
      if (l.off[k] < toeUp && l.off[k] > toeUp - 10 && l.sta[k] > 0 && l.sta[k] < l.length && (best < 0 || this.terrain.z[k] < this.terrain.z[best])) best = k;
    return best;
  }

  /** Station of the lowest original ground on the axis. */
  private deepest(): number {
    const l = this.layout!;
    let best = 0, low = Infinity;
    for (let k = 0; k < l.off.length; k++)
      if (Math.abs(l.off[k]) < 2 && l.sta[k] > 0 && l.sta[k] < l.length && this.terrain.original[k] < low) { low = this.terrain.original[k]; best = l.sta[k]; }
    return best;
  }

  /** Deepest station that is earthfill: beside the spillway if the chute covers the lowest point. */
  private earthStation(): number {
    const [a, b] = this.layout!.spill, d = this.deepest();
    if (d < a - 4 || d > b + 4) return d;
    const left = a - 4, right = b + 4;
    if (left < 6) return right;
    if (right > this.layout!.length - 6) return left;
    return d - left < right - d ? left : right;
  }

  private strip(sta: number, half: number): number[] {
    const l = this.layout!, out: number[] = [];
    for (let k = 0; k < l.sta.length; k++) if (Math.abs(l.sta[k] - sta) <= half) out.push(k);
    return out;
  }

  // ---------- helpers ----------

  private z(p: Pt) { return this.terrain.z[cellAt(this.water, p)]; }

  private earth(k: number, level: number, mat: MatId) {
    const vol = this.terrain.setLevel(k, level, mat);
    this.spent += vol > 0 ? vol * MATERIALS[mat].cost : -vol * DIG_COST;
  }

  private each(p: Pt, radius: number, f: (k: number, d: number) => void) { this.along(p, p, radius, f); }

  /** Visit cells within `half` of a segment with distance and fraction along it. */
  private along(p: Pt, q: Pt, half: number, f: (k: number, d: number, frac: number) => void) {
    const { nx, ny, dx } = this.water;
    const vx = q[0] - p[0], vy = q[1] - p[1], L2 = vx * vx + vy * vy;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const x = (i + 0.5) * dx - p[0], y = (j + 0.5) * dx - p[1];
      const frac = L2 > 0 ? Math.min(1, Math.max(0, (x * vx + y * vy) / L2)) : 0;
      const d = Math.hypot(x - frac * vx, y - frac * vy);
      if (d <= half) f(j * nx + i, d, frac);
    }
  }

  private snapshot(): Snapshot {
    const t = this.terrain, w = this.water;
    return {
      z: t.z.slice(), nat: t.nat.slice(), rock: t.rock.slice(), dep: t.dep.slice(), fillMat: t.fillMat.slice(), natMat: t.natMat.slice(),
      h: w.h.slice(), qx: w.qx.slice(), qy: w.qy.slice(), s: w.s.slice(), diversion: this.diversion.slice(),
      conduit: this.conduit ? { ...this.conduit } : null, spent: this.spent,
    };
  }

  private restore(s: Snapshot) {
    const t = this.terrain, w = this.water;
    t.z.set(s.z); t.nat.set(s.nat); t.rock.set(s.rock); t.dep.set(s.dep); t.fillMat.set(s.fillMat); t.natMat.set(s.natMat);
    w.h.set(s.h); w.qx.set(s.qx); w.qy.set(s.qy); w.s.set(s.s); this.diversion.set(s.diversion);
    this.conduit = s.conduit ? { ...s.conduit } : null; this.spent = s.spent;
    t.zoned = null;
    for (let k = 0; k < t.z.length; k++) t.updateRoughness(k);
    w.refresh();
  }
}

const FLOOR = 0.6;
const dist = (p: Pt, q: Pt) => Math.hypot(p[0] - q[0], p[1] - q[1]);
export const conduitCost = (length: number, d: number) => length * 330 * Math.pow(d, 1.4);
/** Depth over the spillway needed to pass a flow, ignoring storage. */
export const spillHead = (q: number, width: number) => Math.pow(q / (1.6 * Math.max(0.1, width)), 2 / 3);
