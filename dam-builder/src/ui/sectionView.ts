import { MAT, MATERIALS } from '../data/materials';
import type { AnalysisInfo } from '../protocol';
import { CORE_BATTER, inDrain, surfaceAt, toes, type DamDesign, type Section } from '../sim/section/geometry';
import { context, el } from './dom';
import { len } from './units';

export type SlipKind = 'steady' | 'drawdown' | 'construction';
type Handle = 'crest' | 'up' | 'down' | 'spill';

/** Cross-section drawing of the dam at its deepest point, with draggable crest, toes and spillway level. */
export class SectionView {
  readonly root = el('div', { class: 'plotbox' });
  private canvas = el('canvas', { class: 'plot drag', role: 'img', 'aria-label': 'Dam cross-section. The sliders below change the same dimensions.' });
  private section: Section | null = null;
  private analysis: AnalysisInfo | null = null;
  private pool: number | null = null;
  slip: SlipKind = 'steady';
  private drag: Handle | null = null;
  private map = { s: 1, x: 0, z: 0 };
  private pending: DamDesign | null = null;
  onChange: (d: DamDesign, done: boolean) => void = () => {};
  editable = true;
  private height = 160;

  constructor() {
    this.root.append(this.canvas);
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => {
      if (!this.editable) return;
      this.drag = this.hit(e.offsetX, e.offsetY);
      if (this.drag) c.setPointerCapture(e.pointerId);
    });
    c.addEventListener('pointermove', (e) => {
      if (!this.drag) { c.style.cursor = this.editable && this.hit(e.offsetX, e.offsetY) ? 'grab' : 'default'; return; }
      const s = this.section!, d = { ...s.design }, H = d.crest - s.ground, w = d.crestWidth / 2;
      const x = (e.offsetX - this.map.x) / this.map.s, z = (this.map.z - e.offsetY) / this.map.s;
      const r = (v: number, st: number) => Math.round(v / st) * st;
      if (this.drag === 'crest') { const n = r(clamp(z, s.ground + 4, s.ground + 13), 0.1); d.spillwayCrest = Math.max(s.ground + 2, d.spillwayCrest + n - d.crest); d.crest = n; }
      if (this.drag === 'up') d.upSlope = r(clamp((-x - w) / H, 1.5, 5), 0.1);
      if (this.drag === 'down') d.downSlope = r(clamp((x - w) / H, 1.5, 5), 0.1);
      if (this.drag === 'spill') d.spillwayCrest = r(clamp(z, s.ground + 2, d.crest - 0.3), 0.1);
      this.pending = d; this.onChange(d, false);
    });
    const end = () => { if (this.drag && this.pending) this.onChange(this.pending, true); this.drag = null; this.pending = null; };
    c.addEventListener('pointerup', end); c.addEventListener('pointercancel', end);
  }

  set(s: Section | null, a: AnalysisInfo | null, pool: number | null) { this.section = s; this.analysis = a; this.pool = pool; this.draw(); }

  private handles(): [Handle, number, number][] {
    const s = this.section!, d = s.design, [a, b] = toes(s);
    return [['crest', 0, d.crest], ['up', a, s.ground], ['down', b, s.ground], ['spill', a - 1, d.spillwayCrest]];
  }
  private hit(px: number, py: number): Handle | null {
    if (!this.section) return null;
    let best: Handle | null = null, d = 20;
    for (const [h, x, z] of this.handles()) { const q = Math.hypot(this.map.x + x * this.map.s - px, this.map.z - z * this.map.s - py); if (q < d) { d = q; best = h; } }
    return best;
  }

  draw() {
    const s = this.section;
    if (!s) return;
    const d = s.design, [a, b] = toes(s), span = b - a + 10;
    const wide = this.canvas.clientWidth || 340;
    if (!this.drag) this.height = Math.min(200, Math.max(120, ((d.crest - s.rock) * wide) / span + 52));
    const H = this.height, [g, W] = context(this.canvas, H);
    // hold the scale while dragging so the handle stays under the pointer
    if (!this.drag) { const k = Math.min(W / span, (H - 46) / (d.crest - s.rock + 1)); this.map = { s: k, x: W / 2 - ((a + b) / 2) * k, z: H - 20 + s.rock * k }; }
    const X = (x: number) => this.map.x + x * this.map.s, Z = (z: number) => this.map.z - z * this.map.s;
    const col = (m: number) => `#${MATERIALS[m].color.toString(16).padStart(6, '0')}`;
    const level = this.pool ?? d.spillwayCrest;
    // foundation, rock
    g.fillStyle = '#b9b39a'; g.fillRect(0, Z(s.ground), W, Z(s.rock) - Z(s.ground));
    g.fillStyle = '#8c8883'; g.fillRect(0, Z(s.rock), W, H);
    // water
    const face = a + (level - s.ground) * d.upSlope;
    g.fillStyle = '#b6d5f8'; g.beginPath(); g.moveTo(0, Z(level)); g.lineTo(X(face), Z(level)); g.lineTo(X(a), Z(s.ground)); g.lineTo(0, Z(s.ground)); g.fill();
    // shell
    const outline = () => { g.beginPath(); g.moveTo(X(a), Z(s.ground)); g.lineTo(X(-d.crestWidth / 2), Z(d.crest)); g.lineTo(X(d.crestWidth / 2), Z(d.crest)); g.lineTo(X(b), Z(s.ground)); g.closePath(); };
    outline(); g.fillStyle = col(d.shell); g.fill();
    if (d.drain !== 'none') {
      g.fillStyle = '#6f7a80';
      for (let x = 0; x < b; x += 0.5) {
        let top = s.ground; while (inDrain(s, x, top + 0.2) && top + 0.2 < surfaceAt(s, x)) top += 0.2;
        if (top > s.ground) g.fillRect(X(x), Z(top), 0.5 * this.map.s + 0.6, Z(s.ground) - Z(top));
      }
    }
    if (d.core !== null) {
      const t = d.crest - 0.3, wt = d.coreWidth / 2 + 0.3 * CORE_BATTER, wb = d.coreWidth / 2 + (d.crest - s.rock) * CORE_BATTER;
      g.fillStyle = col(d.core); g.beginPath(); g.moveTo(X(-wt), Z(t)); g.lineTo(X(wt), Z(t)); g.lineTo(X(wb), Z(s.rock)); g.lineTo(X(-wb), Z(s.rock)); g.fill();
    }
    if (d.facing !== null) { g.strokeStyle = col(d.facing); g.lineWidth = 4; g.beginPath(); g.moveTo(X(d.crestWidth / 2), Z(d.crest)); g.lineTo(X(b), Z(s.ground)); g.stroke(); }
    outline(); g.strokeStyle = '#18242c'; g.lineWidth = 1.25; g.stroke();
    // spillway level
    g.setLineDash([2, 3]); g.strokeStyle = '#18242c'; g.lineWidth = 1; g.beginPath(); g.moveTo(X(a - 1), Z(d.spillwayCrest)); g.lineTo(X(d.crestWidth), Z(d.spillwayCrest)); g.stroke(); g.setLineDash([]);
    const an = this.analysis;
    if (an) {
      g.strokeStyle = '#1757ac'; g.lineWidth = 2; g.beginPath(); let pen = false;
      for (const [x, z] of an.phreatic) { if (x < face || x > b + 4) continue; const t = Math.min(z, level); if (pen) g.lineTo(X(x), Z(t)); else g.moveTo(X(x), Z(t)); pen = true; }
      g.stroke();
      const c = an[this.slip];
      if (c.fs < 90) {
        g.strokeStyle = '#b92526'; g.lineWidth = 2; g.setLineDash([6, 4]); g.beginPath();
        for (let i = 0; i <= 40; i++) { const x = c.x1 + ((c.x2 - c.x1) * i) / 40, z = c.z - Math.sqrt(Math.max(0, c.r * c.r - (x - c.x) ** 2)); if (i) g.lineTo(X(x), Z(z)); else g.moveTo(X(x), Z(z)); }
        g.stroke(); g.setLineDash([]);
      }
    }
    if (this.editable) for (const [, x, z] of this.handles()) { g.fillStyle = '#fff'; g.strokeStyle = '#b9480f'; g.lineWidth = 2.5; g.beginPath(); g.arc(X(x), Z(z), 6, 0, 7); g.fill(); g.stroke(); }
    g.fillStyle = '#18242c'; g.textAlign = 'center';
    g.fillText(`${len(d.crest - s.ground)} high`, X(0), Z(d.crest) - 13);
    g.fillStyle = '#fff'; g.textAlign = 'left'; g.fillText('Bedrock', 6, H - 5);
    g.textAlign = 'right'; g.fillText(`${len(b - a, 0)} base`, W - 6, H - 5);
  }
}
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
export const SHELLS = [MAT.CLAY, MAT.SILT, MAT.SAND, MAT.GRAVEL] as const;
