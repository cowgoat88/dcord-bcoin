import { context, el } from './dom';

export interface Series { name: string; color: string; points: [number, number][] }
export interface ChartSpec {
  title: string; height: number; series: Series[];
  x: (v: number) => string; y: (v: number) => string; yTick: (v: number) => string;
  xName: string;
  /** horizontal reference line */
  mark?: { y: number; label: string };
  xMax?: number; yMin?: number;
}

/** Line chart with a crosshair readout and a table view. Update in place with `set`. */
export class LineChart {
  readonly root = el('div', { class: 'chart' });
  private canvas = el('canvas', { class: 'plot', tabindex: 0, role: 'img' });
  private tip = el('div', { class: 'tip', hidden: true });
  private legend = el('div', { class: 'legend' });
  private head = el('h3');
  private table = el('details', { class: 'small' }, el('summary', {}, 'Show as table'));
  private spec: ChartSpec | null = null;
  private hover: number | null = null;

  constructor() {
    this.root.append(this.head, this.legend, el('div', { class: 'plotbox' }, this.canvas, this.tip), this.table);
    this.canvas.addEventListener('pointermove', (e) => { this.hover = e.offsetX / this.canvas.clientWidth; this.draw(); });
    this.canvas.addEventListener('pointerleave', () => { this.hover = null; this.draw(); });
    this.canvas.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault(); this.hover = Math.min(1, Math.max(0, (this.hover ?? 0.5) + (e.key === 'ArrowLeft' ? -0.03 : 0.03))); this.draw();
    });
    this.canvas.addEventListener('blur', () => { this.hover = null; this.draw(); });
    this.table.addEventListener('toggle', () => this.fillTable());
  }

  set(s: ChartSpec) {
    this.spec = s; this.head.textContent = s.title;
    this.canvas.setAttribute('aria-label', `${s.title}. Use arrow keys to read values, or open the table.`);
    this.legend.replaceChildren(...(s.series.length > 1 ? s.series.map((v) => el('span', {}, el('i', { style: `border-color:${v.color}` }), v.name)) : []));
    this.draw();
    if (this.table.open) this.fillTable();
  }

  private fillTable() {
    const s = this.spec;
    this.table.querySelector('table')?.remove();
    if (!s || !this.table.open || !s.series[0].points.length) return;
    const n = s.series[0].points.length, step = Math.max(1, Math.floor(n / 10));
    const t = el('table', {}, el('tr', {}, el('th', {}, s.xName), ...s.series.map((v) => el('th', {}, v.name))));
    for (let i = 0; i < n; i += step)
      t.append(el('tr', {}, el('td', {}, s.x(s.series[0].points[i][0])), ...s.series.map((v) => el('td', {}, v.points[i] ? s.y(v.points[i][1]) : ''))));
    this.table.append(t);
  }

  private draw() {
    const s = this.spec;
    if (!s) return;
    const [g, w] = context(this.canvas, s.height);
    const all = s.series.flatMap((v) => v.points);
    const L = 44, R = 8, T = 8, B = 22, H = s.height;
    let y0 = s.yMin ?? 0, y1 = Math.max(s.mark?.y ?? -Infinity, ...all.map((p) => p[1]));
    if (!Number.isFinite(y1) || y1 <= y0) y1 = y0 + 1;
    const step = nice((y1 - y0) / 3); y1 = Math.ceil((y1 - y0) / step - 0.05) * step + y0;
    const x0 = all.length ? Math.min(...all.map((p) => p[0])) : 0, x1 = Math.max(s.xMax ?? -Infinity, x0 + 1e-6, ...all.map((p) => p[0]));
    const X = (v: number) => L + ((v - x0) / (x1 - x0)) * (w - L - R), Y = (v: number) => T + (1 - (v - y0) / (y1 - y0)) * (H - T - B);
    g.lineWidth = 1; g.fillStyle = '#56666f'; g.textBaseline = 'middle';
    for (let v = y0; v <= y1 + step * 0.01; v += step) {
      g.strokeStyle = v === y0 ? '#b3bfc5' : '#e3e9ec';
      g.beginPath(); g.moveTo(L, Math.round(Y(v)) + 0.5); g.lineTo(w - R, Math.round(Y(v)) + 0.5); g.stroke();
      g.textAlign = 'right'; g.fillText(s.yTick(v), L - 6, Y(v));
    }
    g.textBaseline = 'alphabetic';
    for (let i = 0; i <= 2; i++) { g.textAlign = i === 0 ? 'left' : i === 2 ? 'right' : 'center'; g.fillText(s.x(x0 + ((x1 - x0) * i) / 2), L + ((w - L - R) * i) / 2, H - 5); }
    if (s.mark) {
      g.strokeStyle = '#56666f'; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(L, Y(s.mark.y)); g.lineTo(w - R, Y(s.mark.y)); g.stroke(); g.setLineDash([]);
      g.textAlign = 'right'; g.fillText(s.mark.label, w - R, Y(s.mark.y) + (Y(s.mark.y) < T + 16 ? 14 : -5));
    }
    g.lineWidth = 2; g.lineJoin = 'round';
    for (const v of s.series) { g.strokeStyle = v.color; g.beginPath(); v.points.forEach((p, i) => (i ? g.lineTo(X(p[0]), Y(p[1])) : g.moveTo(X(p[0]), Y(p[1])))); g.stroke(); }
    const pts = s.series[0].points;
    if (this.hover === null || !pts.length) { this.tip.hidden = true; return; }
    const want = x0 + ((this.hover * w - L) / (w - L - R)) * (x1 - x0);
    let i = 0; pts.forEach((p, k) => { if (Math.abs(p[0] - want) < Math.abs(pts[i][0] - want)) i = k; });
    const hx = X(pts[i][0]);
    g.strokeStyle = '#8b989f'; g.lineWidth = 1; g.beginPath(); g.moveTo(hx, T); g.lineTo(hx, H - B); g.stroke();
    for (const v of s.series) if (v.points[i]) { g.fillStyle = v.color; g.strokeStyle = '#fff'; g.lineWidth = 2; g.beginPath(); g.arc(hx, Y(v.points[i][1]), 5, 0, 7); g.fill(); g.stroke(); }
    this.tip.replaceChildren(el('div', { class: 'muted' }, s.x(pts[i][0])), ...s.series.filter((v) => v.points[i]).map((v) => el('div', {}, el('b', {}, s.y(v.points[i][1])), ` ${v.name}`)));
    this.tip.hidden = false;
    this.tip.style.top = '4px'; this.tip.style.left = hx > w / 2 ? '' : `${hx + 10}px`; this.tip.style.right = hx > w / 2 ? `${w - hx + 10}px` : '';
  }
}
function nice(v: number) { const e = 10 ** Math.floor(Math.log10(v)); const m = v / e; return (m > 5 ? 10 : m > 2 ? 5 : m > 1 ? 2 : 1) * e; }
