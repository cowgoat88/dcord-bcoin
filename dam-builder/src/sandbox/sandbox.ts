import { GRID } from '../level/millCreek';
import { Sediment } from '../sim/sediment';
import { Terrain } from '../sim/terrain';
import { Water } from '../sim/water';
import { Stroke, type Brush } from './brush';
import { LANDS, type LandId } from './lands';

const SURGE = { extra: 60, rise: 60, hold: 90, fall: 240 };
const FEED = 4;

/** Headless sandbox: an endless river and ground that can be reshaped at any moment. */
export class Sandbox {
  water!: Water;
  terrain!: Terrain;
  sediment!: Sediment;
  land: LandId = 'plain';
  /** flow asked for and flow arriving now, m3/s */
  flow = 0;
  inflow = 0;
  outflow = 0;
  private sources: number[] = [];
  private stroke: Stroke | null = null;
  private done: Stroke[] = [];
  private base = 0;
  private surgeAt = -Infinity;
  private since = 0;
  private acc = 0;
  private slow = 0;

  constructor(land: LandId = 'plain', warmUp = 900) { this.reset(land, warmUp); }

  reset(land: LandId = this.land, warmUp = 900) {
    const L = LANDS[land];
    this.land = land;
    this.water = new Water(GRID); this.terrain = new Terrain(GRID, this.water); this.sediment = new Sediment(this.water, this.terrain);
    this.sediment.feedColumns = FEED; this.sediment.capacity = true;
    L.build(this.terrain);
    this.sources = L.sources(this.terrain);
    this.flow = this.base = L.flow; this.surgeAt = -Infinity; this.stroke = null; this.done = [];
    this.since = this.acc = this.slow = 0;
    this.sediment.morfac = 1;
    if (warmUp > 0) this.advance(warmUp);
    this.sediment.morfac = 4;
  }

  get canUndo() { return this.done.length > 0; }
  /** Largest number of seconds of surge left, 0 when calm. */
  get surging(): number { return Math.max(0, this.surgeAt + SURGE.rise + SURGE.hold + SURGE.fall - this.water.time); }

  setFlow(q: number) { this.flow = Math.min(80, Math.max(0, q)); }
  surge() { this.surgeAt = this.water.time; }

  press(b: Brush, x: number, y: number) { this.release(); this.stroke = new Stroke(this.terrain, b, x, y); }
  /** Work the held brush for `dt` real seconds. Works while the water is paused. */
  hold(x: number, y: number, dt: number) { this.stroke?.apply(x, y, dt); }
  release() {
    if (this.stroke?.before.size) { this.done.push(this.stroke); if (this.done.length > 40) this.done.shift(); }
    this.stroke = null;
  }
  /** Drop the current stroke as if it never happened. */
  cancel() { this.stroke?.undo(); this.stroke = null; }
  undo() { this.release(); this.done.pop()?.undo(); }

  advance(seconds: number, expired: () => boolean = () => false): number {
    let t = 0, n = 0;
    while (t < seconds) {
      t += this.tick(seconds - t + 1e-6);
      if ((++n & 7) === 0 && expired()) break;
    }
    return t;
  }

  private tick(limit: number): number {
    const w = this.water, dt = Math.min(limit, w.stableDt());
    this.base += (this.flow - this.base) * Math.min(1, dt / 15);
    const s = w.time - this.surgeAt;
    const f = s < SURGE.rise ? s / SURGE.rise : s < SURGE.rise + SURGE.hold ? 1 : 1 - (s - SURGE.rise - SURGE.hold) / SURGE.fall;
    this.inflow = this.base + SURGE.extra * Math.max(0, Number.isFinite(f) ? f : 0);
    for (const k of this.sources) w.inVolume += w.addVolume(k, (this.inflow * dt) / this.sources.length);
    w.step(dt);
    this.outflow += (w.outflow - this.outflow) * Math.min(1, dt / 15);
    this.acc += dt; this.slow += dt;
    if (++this.since >= 8) { this.sediment.step(this.acc); this.since = 0; this.acc = 0; }
    if (this.slow > 3) { this.sediment.slump(); this.slow = 0; }
    return dt;
  }
}
