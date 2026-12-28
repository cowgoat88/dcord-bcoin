import { MAT, MATERIALS, type MatId } from '../data/materials';
import { RULES, conduitCost, spillHead, type SaveData } from '../level/game';
import { FLOW } from '../level/millCreek';
import type { Pt } from '../level/dam';
import type { AnalysisInfo, Command, FromWorker, LayoutInfo, StateInfo, ToWorker } from '../protocol';
import { OVERLAY_MAX, Scene, type Overlay } from '../render/scene';
import { TARGET, PIPING_START } from '../sim/section/checks';
import { conduitFlow } from '../sim/conduit';
import type { DamDesign } from '../sim/section/geometry';
import { GRID } from '../level/millCreek';
import { LineChart } from './chart';
import { el } from './dom';
import { SHELLS, SectionView, type SlipKind } from './sectionView';
import * as U from './units';

type Tab = 'survey' | 'divert' | 'dam' | 'run';
type Tool = 'none' | 'channel' | 'conduit' | 'berm' | 'dig' | 'fill' | 'axis';
const SAVE_KEY = 'dam-builder-mill-creek';
const IN = '#eb6834', OUT = '#2a78d6';
const name = (m: MatId) => MATERIALS[m].name;

export class App {
  readonly scene: Scene;
  state: StateInfo | null = null;
  layout: LayoutInfo | null = null;
  analysis: AnalysisInfo | null = null;
  tab: Tab = 'survey';
  tool: Tool = 'none';
  private history: { t: number; qin: number; qout: number; pool: number }[] = [];
  private opt = { width: 5, depth: 1.8, diameter: 1.5, bermHeight: 3, bermMat: MAT.CLAY as MatId, radius: 12, amount: 1, fillMat: MAT.SILT as MatId };
  private design: DamDesign | null = null;
  private spillPos = 0.5;
  private calls = new Map<number, (e: string | null) => void>();
  private nextId = 1;
  private speed = 10;
  private speedTouched = false;
  private from: Pt | null = null;
  private section = new SectionView();
  private flowChart = new LineChart();
  private poolChart = new LineChart();
  private curveChart = new LineChart();
  private live: (() => void)[] = [];
  private top = document.getElementById('top')!;
  private hud = document.getElementById('hud')!;
  private panel = document.getElementById('panel')!;
  private canvas = document.getElementById('view') as HTMLCanvasElement;
  private toastTimer = 0;
  private designTimer = 0;
  private lastPhase = '';
  private inspect = el('div', { class: 'card small num' }, 'Point at the ground to inspect it');

  constructor(private worker: Worker) {
    try { if (localStorage.getItem('dam-units') === 'si') U.setUnits('si'); } catch { /* storage may be blocked */ }
    this.scene = new Scene(this.canvas);
    worker.onmessage = (e: MessageEvent<FromWorker>) => this.receive(e.data);
    worker.onerror = (e) => { document.getElementById('loading')!.textContent = `The simulation could not start: ${e.message}`; };
    this.section.onChange = (d, done) => { this.design = d; this.section.set({ ...this.layout!.section, design: d }, null, null); this.sendDesign(done ? 0 : 150); };
    new ResizeObserver(() => this.scene.resize(this.canvas.clientWidth, this.canvas.clientHeight)).observe(this.canvas);
    this.pointer(); this.watchSliders();
    addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this.setTool('none');
      if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !(e.target instanceof HTMLInputElement)) { e.preventDefault(); void this.cmd('undo'); }
    });
    const loop = (t: number) => { this.scene.render(t); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  }

  // ---------- worker ----------

  private send(m: ToWorker) { this.worker.postMessage(m); }

  cmd(cmdName: Command, ...args: unknown[]): Promise<string | null> {
    return new Promise((res) => {
      const id = this.nextId++;
      this.calls.set(id, (e) => { if (e) this.toast(e); res(e); });
      this.send({ type: 'cmd', id, name: cmdName, args });
    });
  }

  setSpeed(v: number, byPlayer = false) { this.speed = v; if (byPlayer) this.speedTouched = true; this.send({ type: 'speed', value: v }); this.renderTop(); }

  private receive(m: FromWorker) {
    if (m.type === 'reply') { this.calls.get(m.id)?.(m.error); this.calls.delete(m.id); }
    else if (m.type === 'frame') { this.scene.update(m); document.getElementById('loading')!.hidden = true; }
    else if (m.type === 'history') { this.history = m.history; if (this.tab === 'run') this.drawCharts(); }
    else if (m.type === 'save') { try { localStorage.setItem(SAVE_KEY, JSON.stringify(m.data)); } catch { /* full or blocked */ } }
    else if (m.type === 'layout') {
      this.layout = m.layout; this.scene.setGhost(m.ghost); this.scene.setAxis(m.layout?.a ?? null, m.layout?.b ?? null);
      if (m.layout) this.design = m.layout.section.design;
      this.analysis = null; this.renderPanel();
    } else if (m.type === 'analysis') { this.analysis = m.analysis; if (this.tab === 'dam') this.renderPanel(); }
    else if (m.type === 'state') this.onState(m.state);
    else if (m.type === 'ready') this.restore();
  }

  private restore() {
    try {
      const d = localStorage.getItem(SAVE_KEY);
      if (d) void this.cmd('load', JSON.parse(d) as SaveData).then(() => this.toast('Your saved plan is loaded.'));
    } catch { /* unreadable save: start fresh */ }
  }

  private onState(s: StateInfo) {
    const changed = s.phase !== this.lastPhase;
    this.state = s;
    if (!this.design) this.design = s.design;
    this.scene.setConduit(s.conduit);
    this.scene.showPlan(s.phase === 'plan');
    if (changed) {
      const first = this.lastPhase === '';
      this.lastPhase = s.phase; this.spillPos = s.spillPos;
      this.setTool('none');
      if (s.phase !== 'plan') this.tab = 'run'; else if (!first && this.tab === 'run') this.tab = 'dam';
      if (!this.speedTouched || s.phase === 'plan') this.setSpeed(s.phase === 'plan' ? 10 : 60);
      this.renderAll();
    }
    for (const f of this.live) f();
  }

  // ---------- pointer ----------

  private pointer() {
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => {
      if (this.tool === 'none' || e.button !== 0 || !e.isPrimary) { this.from = null; this.scene.setPreview('none'); return; }
      const p = this.scene.pick(e.clientX, e.clientY);
      if (!p) return;
      this.from = p; c.setPointerCapture(e.pointerId); this.preview(p);
    });
    c.addEventListener('pointermove', (e) => {
      if (!e.isPrimary) return;
      const p = this.scene.pick(e.clientX, e.clientY);
      if (e.pointerType !== 'touch' || this.tool === 'none') this.showInspect(p);
      if (p) this.preview(p);
    });
    c.addEventListener('pointerup', (e) => {
      if (!this.from || !e.isPrimary) return;
      const p = this.scene.pick(e.clientX, e.clientY), a = this.from;
      this.from = null; this.scene.setPreview('none');
      if (p) void this.apply(a, p);
    });
    c.addEventListener('pointercancel', () => { this.from = null; this.scene.setPreview('none'); });
  }

  private preview(p: Pt) {
    if (this.tool === 'none') return;
    if (this.tool === 'dig' || this.tool === 'fill') this.scene.setPreview('ring', p, p, this.opt.radius);
    else if (this.from) this.scene.setPreview('line', this.from, p, this.tool === 'channel' ? this.opt.width : 5);
    else this.scene.setPreview('ring', p, p, 3);
  }

  async apply(a: Pt, b: Pt) {
    const o = this.opt;
    if (this.tool === 'dig') await this.cmd('brush', b, o.radius, -o.amount, o.fillMat);
    if (this.tool === 'fill') await this.cmd('brush', b, o.radius, o.amount, o.fillMat);
    if (this.tool === 'channel') await this.cmd('channel', a, b, o.width, o.depth);
    if (this.tool === 'berm') await this.cmd('berm', a, b, o.bermHeight, o.bermMat);
    if (this.tool === 'conduit' && !(await this.cmd('layConduit', a, b, o.diameter))) this.setTool('none');
    if (this.tool === 'axis' && !(await this.cmd('setAxis', a, b))) this.setTool('none');
  }

  setTool(t: Tool) {
    this.tool = t; this.scene.setPreview('none');
    const k = this.scene.controls;
    // with a tool in hand: left drag or one finger draws, right drag or two fingers moves the camera
    k.mouseButtons.LEFT = (t === 'none' ? 0 : null) as never;
    k.mouseButtons.RIGHT = (t === 'none' ? 2 : 0) as never;
    k.touches.ONE = (t === 'none' ? 0 : null) as never;
    k.touches.TWO = (t === 'none' ? 2 : 3) as never;
    this.canvas.style.cursor = t === 'none' ? 'grab' : 'crosshair';
    if (this.state) this.renderPanel();
  }

  private showInspect(p: Pt | null) {
    const f = this.scene.frame;
    if (!p || !f) return;
    const k = Math.floor(p[1] / GRID.dx) * GRID.nx + Math.floor(p[0] / GRID.dx);
    const bits = [`Elev. ${U.len(f.z[k])}`, name(f.mat[k] as MatId)];
    if (f.h[k] > 0.02) bits.push(`${U.len(f.h[k])} deep`, U.speed(f.speed[k]), U.stress(f.tau[k]));
    if (Math.abs(f.diff[k]) > 0.05) bits.push(`${f.diff[k] > 0 ? 'raised' : 'lowered'} ${U.len(Math.abs(f.diff[k]))}`);
    this.inspect.textContent = bits.join('  ·  ');
  }

  // ---------- rendering ----------

  private toast(t: string) {
    const e = document.getElementById('toast')!;
    e.textContent = t; e.classList.add('on'); clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => e.classList.remove('on'), 4200);
  }

  private renderAll() { this.renderTop(); this.renderHud(); this.renderPanel(); }

  private renderTop() {
    const s = this.state;
    if (!s) return;
    const speeds: [number, string][] = [[0, 'Pause'], [1, '1×'], [10, '10×'], [60, '60×'], [400, 'Max']];
    const funds = el('b', { class: 'num' });
    this.top.replaceChildren(
      el('div', { class: 'seg', role: 'group', 'aria-label': 'Simulation speed' }, ...speeds.map(([v, t]) =>
        el('button', { 'aria-pressed': String(this.speed === v), onclick: () => this.setSpeed(v, true) }, t))),
      el('div', { class: 'card' }, el('span', { class: 'muted' }, 'Funds left '), funds),
      el('button', { onclick: () => location.reload() }, 'Menu'),
    );
    const upd = () => { const c = this.state!, left = RULES.funds - c.spent; funds.textContent = U.money(left); funds.className = left < 0 ? 'num over' : 'num'; };
    upd(); this.liveTop = upd;
  }
  private liveTop: () => void = () => {};

  private renderHud() {
    const o = this.scene.overlay;
    const sel = el('select', { 'aria-label': 'Map overlay', onchange: (e: Event) => { this.scene.overlay = (e.target as HTMLSelectElement).value as Overlay; if (this.scene.frame) this.scene.update(this.scene.frame); this.renderHud(); } },
      ...([['none', 'No overlay'], ['depth', 'Water depth'], ['speed', 'Water speed'], ['shear', 'Bed shear stress'], ['change', 'Ground change']] as const).map(([v, t]) => el('option', { value: v, selected: v === o }, t)));
    sel.className = 'card'; sel.style.height = '36px';
    let scale: HTMLElement | null = null;
    if (o !== 'none') {
      const m = OVERLAY_MAX[o], div = o === 'change';
      const f = o === 'speed' ? U.speed : o === 'shear' ? U.stress : (v: number) => U.len(v, 0);
      scale = el('div', { class: 'card scale' },
        el('div', { style: `background:linear-gradient(90deg,${div ? '#dc3c3d,#efefef,#257de0' : '#cce3fd,#338ced,#0e3d7e'})` }),
        el('span', {}, el('span', {}, div ? `Eroded ${f(m)}` : f(0)), el('span', {}, div ? `Built ${f(m)}` : `${f(m)}+`)));
    }
    this.hud.replaceChildren(sel, ...(scale ? [scale] : []), this.inspect);
  }

  private slider(label: string, v: number, [min, max, step]: [number, number, number], show: (v: number) => string, set: (v: number) => void): HTMLElement {
    const out = el('output', {}, show(v));
    const input = el('input', { type: 'range', min, max, step, 'aria-label': label, oninput: () => { const n = Number(input.value); out.textContent = show(n); input.setAttribute('aria-valuetext', show(n)); set(n); } });
    input.value = String(v); input.setAttribute('aria-valuetext', show(v));
    return el('div', { class: 'field' }, el('span', {}, label), input, out);
  }
  private select<T>(label: string, v: T, opts: [T, string][], set: (v: T) => void): HTMLElement {
    const s = el('select', { 'aria-label': label, onchange: () => set(opts[s.selectedIndex][0]) }, ...opts.map(([, t]) => el('option', {}, t)));
    s.selectedIndex = opts.findIndex((o) => o[0] === v);
    return el('div', { class: 'field' }, el('span', {}, label), s);
  }
  private rows(...r: [string, string, boolean?][]) { return el('div', { class: 'rows' }, ...r.map(([k, v, bad]) => el('div', { class: 'row' }, el('span', { class: 'muted' }, k), el('b', { class: bad ? 'num over' : 'num' }, v)))); }

  private renderPanel() {
    const s = this.state;
    if (!s) return;
    // rebuilding under an active slider would drop the drag, so wait for it to finish
    const act = document.activeElement;
    if (act instanceof HTMLInputElement && act.type === 'range' && this.panel.contains(act) && this.sliding) { this.stale = true; return; }
    const focus = act instanceof HTMLElement && this.panel.contains(act) ? act.getAttribute('aria-label') : null;
    const scroll = this.panel.scrollTop;
    this.live = [() => this.liveTop()];
    const tabs: [Tab, string][] = [['survey', 'Survey'], ['divert', 'Divert'], ['dam', 'Dam'], ['run', 'Build & test']];
    const units = el('button', { class: 'small', onclick: () => { U.setUnits(U.units() === 'us' ? 'si' : 'us'); try { localStorage.setItem('dam-units', U.units()); } catch { /* blocked */ } this.renderAll(); } }, U.units() === 'us' ? 'Use metric' : 'Use feet');
    const body = el('div', { class: 'body' }), foot = el('div', { class: 'foot' });
    if (this.tab === 'survey') { this.survey(body, foot); body.append(units); }
    if (this.tab === 'divert') this.divert(body, foot);
    if (this.tab === 'dam') this.dam(body, foot);
    if (this.tab === 'run') this.run(body, foot);
    this.panel.replaceChildren(
      el('div', { class: 'phead' }, el('h1', {}, 'Mill Creek')),
      el('div', { class: 'tabs', role: 'tablist' }, ...tabs.map(([t, n]) => el('button', { role: 'tab', 'aria-selected': String(this.tab === t), onclick: () => this.go(t) }, n))),
      body, foot);
    this.panel.scrollTop = scroll;
    if (focus) (this.panel.querySelector(`[aria-label="${focus}"]`) as HTMLElement | null)?.focus({ preventScroll: true });
    if (this.tab === 'dam') this.section.draw();
    if (this.tab === 'survey') this.drawCurve();
    if (this.tab === 'run') this.drawCharts();
    for (const f of this.live) f();
  }
  private sliding = false;
  private stale = false;

  go(t: Tab) { this.tab = t; this.tool = 'none'; this.setTool('none'); this.panel.scrollTop = 0; }

  private next(t: Tab, label: string) { return el('button', { class: 'primary', onclick: () => this.go(t) }, label); }

  // ---------- tabs ----------

  private survey(b: HTMLElement, f: HTMLElement) {
    b.append(el('section', {},
      el('h2', {}, 'Build an earth dam for the town downstream'),
      el('p', {}, `The town needs ${U.water(RULES.storage)} of stored water. The dam must survive a flood that peaks at ${U.flow(FLOW.flood.peak)}, and the flow reaching the town must stay under ${U.flow(RULES.downstreamLimit)}.`),
      this.rows(['Normal stream flow', U.flow(FLOW.base)], ['Flood during construction', U.flow(FLOW.construction.peak)], ['Design flood', U.flow(FLOW.flood.peak)], ['Funds', U.money(RULES.funds)])),
    el('section', {}, el('h3', {}, 'Choosing a site'),
      el('p', {}, `Contours are ${U.len(1)} apart, heavier every ${U.len(5)}. A narrow neck needs little fill. A wide, flat valley behind it stores more water for the same height.`),
      el('p', { class: 'muted small' }, 'Drag to orbit, scroll or pinch to zoom, right-drag or two fingers to pan.')));
    if (this.layout) b.append(el('section', {}, this.curveChart.root));
    else b.append(el('div', { class: 'note' }, 'Draw the dam axis on the Dam tab to see how much water the site can hold at each height.'));
    f.append(this.next('divert', 'Next: divert the stream'));
  }

  private drawCurve() {
    const l = this.layout;
    if (!l) return;
    const g = l.section.ground, k = U.units() === 'us' ? 1233.48 : 1; // plot in display units so ticks are round
    this.curveChart.set({
      title: 'Storage by water level', height: 150, xName: 'Level above base', xMax: undefined,
      series: [{ name: 'Storage', color: OUT, points: l.curve.map((c) => [c.z - g, c.v / k]) }],
      x: (v) => U.len(v), y: (v) => U.water(v * k), yTick: (v) => (U.units() === 'us' ? v.toFixed(0) : `${(v / 1000).toFixed(0)}k`),
      mark: { y: RULES.storage / k, label: 'Required' },
    });
  }

  private toolButtons(b: HTMLElement, list: [Tool, string][]) {
    const can = this.state!.phase === 'plan';
    b.append(el('div', { class: 'tools' }, ...list.map(([t, n]) => el('button', { disabled: !can, 'aria-pressed': String(this.tool === t), onclick: () => this.setTool(this.tool === t ? 'none' : t) }, n))));
  }

  private divert(b: HTMLElement, f: HTMLElement) {
    const s = this.state!, o = this.opt, plan = s.phase === 'plan';
    b.append(el('h2', {}, 'Move the stream out of the way'), el('p', {}, 'Fill cannot be compacted in flowing water. Lay a conduit through the dam site, then build a cofferdam just below its inlet so the stream is forced into it. A side channel also works, and is plugged at the end.'));
    if (!plan) b.append(el('div', { class: 'note' }, 'Construction has started, so the diversion is fixed.'));
    this.toolButtons(b, [['conduit', 'Conduit'], ['berm', 'Cofferdam'], ['channel', 'Channel'], ['dig', 'Dig'], ['fill', 'Fill']]);
    const mats = (v: MatId, set: (m: MatId) => void, list: readonly MatId[]) => this.select('Material', v, list.map((m) => [m, `${name(m)}, ${U.unitCost(MATERIALS[m].cost)}`]), set);
    const sec = el('section');
    if (this.tool === 'conduit') {
      const info = el('div', { class: 'note' });
      const upd = () => { info.textContent = `Carries about ${U.flow(conduitFlow(o.diameter, 110, 4, 5))} with ${U.len(4, 0)} of water at the inlet. The construction flood peaks at ${U.flow(FLOW.construction.peak)}; ponding behind the cofferdam and dam absorbs some of it. About ${U.money(conduitCost(110, o.diameter))} for ${U.len(110, 0)}.`; };
      sec.append(this.slider('Diameter', o.diameter, [0.6, 3, 0.1], (v) => U.len(v), (v) => { o.diameter = v; upd(); }), info,
        el('p', { class: 'small muted' }, 'Drag from the stream above the dam to the stream below it. Both ends must lie outside the dam. A new conduit replaces the old one at full cost, so undo instead of redrawing.'));
      upd();
    } else if (this.tool === 'berm') sec.append(
      this.slider('Height', o.bermHeight, [1, 6, 0.5], (v) => U.len(v), (v) => { o.bermHeight = v; }), mats(o.bermMat, (m) => { o.bermMat = m; }, [MAT.CLAY, MAT.SILT, MAT.GRAVEL]),
      el('p', { class: 'small muted' }, 'Drag across the valley floor. The crest is level, measured from the lowest ground on the line.'));
    else if (this.tool === 'channel') sec.append(
      this.slider('Bottom width', o.width, [2, 15, 1], (v) => U.len(v, 0), (v) => { o.width = v; }), this.slider('Depth', o.depth, [0.5, 4, 0.1], (v) => U.len(v), (v) => { o.depth = v; }),
      el('p', { class: 'small muted' }, 'Drag downhill. Ends that touch the stream or another channel join it at bed level. Keep the whole channel clear of the old stream bed under the dam.'));
    else if (this.tool === 'dig' || this.tool === 'fill') {
      sec.append(this.slider('Radius', o.radius, [5, 40, 1], (v) => U.len(v, 0), (v) => { o.radius = v; }), this.slider(this.tool === 'dig' ? 'Cut depth' : 'Fill height', o.amount, [0.2, 4, 0.1], (v) => U.len(v), (v) => { o.amount = v; }));
      if (this.tool === 'fill') sec.append(mats(o.fillMat, (m) => { o.fillMat = m; }, [MAT.CLAY, MAT.SILT, MAT.SAND, MAT.GRAVEL, MAT.RIPRAP]));
      sec.append(el('p', { class: 'small muted' }, 'Click the ground to place one load.'));
    } else sec.append(el('div', { class: 'note' }, 'Pick a tool, then draw on the ground. While a tool is active, right-drag or use two fingers to turn the view.'));
    b.append(sec);
    const st = el('div');
    b.append(el('section', {}, st));
    this.live.push(() => {
      const c = this.state!;
      st.replaceChildren(this.rows(['Conduit', c.conduit ? `${U.len(c.conduit.diameter)} × ${U.len(c.conduit.length, 0)}` : 'None'],
        ['Flow in conduit', U.flow(c.conduit?.q ?? 0)], ['Stream flow', U.flow(c.inflow)], ['Spent so far', U.money(c.spent)]));
    });
    if (plan) b.append(this.undoRow());
    f.append(this.next('dam', 'Next: design the dam'));
  }

  private undoRow() {
    return el('div', { style: 'display:flex;gap:8px' },
      el('button', { disabled: !this.state!.canUndo && this.state!.spent === 0, onclick: () => void this.cmd('undo') }, 'Undo last earthwork'),
      this.startOver());
  }

  /** Two presses, so a stray tap cannot clear the plan. */
  private startOver() {
    let armed = false;
    const b: HTMLButtonElement = el('button', {
      onclick: () => {
        if (armed) { this.design = null; void this.cmd('reset'); return; }
        armed = true; b.textContent = 'Clear everything?';
        setTimeout(() => { armed = false; b.textContent = 'Start over'; }, 3000);
      },
    }, 'Start over');
    return b;
  }

  private sendDesign(delay: number) {
    clearTimeout(this.designTimer);
    this.designTimer = window.setTimeout(() => void this.cmd('setDesign', this.design, this.spillPos), delay);
  }

  private dam(b: HTMLElement, f: HTMLElement) {
    const s = this.state!, l = this.layout, d = this.design!, plan = s.phase === 'plan';
    b.append(el('h2', {}, 'Design the dam'));
    this.toolButtons(b, [['axis', l ? 'Redraw axis' : 'Draw axis']]);
    if (!l) {
      b.append(el('div', { class: 'note' }, this.tool === 'axis' ? 'Drag across the valley. The dam extends to high ground on both sides by itself.' : 'Start by drawing the dam axis across the valley. The narrows near the middle of the map are a good first choice.'));
      f.append(el('button', { class: 'primary', disabled: true }, 'Start construction'));
      return;
    }
    const g = l.section.ground;
    this.section.editable = plan;
    this.section.set({ ...l.section, design: d }, this.analysis, null);
    const change = (p: Partial<DamDesign>) => { this.design = { ...this.design!, ...p }; this.section.set({ ...l.section, design: this.design }, null, null); this.sendDesign(180); };
    const slips: [SlipKind, string][] = [['steady', 'Full reservoir'], ['drawdown', 'Rapid drawdown'], ['construction', 'Just built']];
    b.append(el('section', {},
      el('div', { class: 'legend' }, el('span', {}, el('i', { style: 'border-color:#1757ac' }), 'Seepage line'), el('span', {}, el('i', { class: 'dash', style: 'border-color:#b92526' }), 'Weakest slip')),
      this.section.root,
      el('div', { class: 'seg', role: 'group', 'aria-label': 'Slip surface shown', style: 'margin-top:8px' }, ...slips.map(([k, n]) => el('button', { class: 'small', 'aria-pressed': String(this.section.slip === k), onclick: () => { this.section.slip = k; this.renderPanel(); } }, n)))));
    this.checks(b, l);
    if (plan) {
      const slope = (v: number) => `${v.toFixed(1)} : 1`;
      b.append(el('section', {}, el('h3', {}, 'Embankment'),
        this.slider('Height', d.crest - g, [4, 13, 0.1], (v) => U.len(v), (v) => change({ crest: g + v, spillwayCrest: Math.max(g + 2, this.design!.spillwayCrest + (g + v - this.design!.crest)) })),
        this.slider('Crest width', d.crestWidth, [3, 10, 0.5], (v) => U.len(v), (v) => change({ crestWidth: v })),
        this.slider('Upstream slope', d.upSlope, [1.5, 5, 0.1], slope, (v) => change({ upSlope: v })),
        this.slider('Downstream slope', d.downSlope, [1.5, 5, 0.1], slope, (v) => change({ downSlope: v })),
        this.select('Main fill', d.shell, SHELLS.map((m) => [m, `${name(m)}, ${U.unitCost(MATERIALS[m].cost)}`]), (m) => change({ shell: m })),
        el('p', { class: 'small muted' }, MATERIALS[d.shell].note),
        this.select<MatId | null>('Core', d.core, [[null, 'None'], [MAT.CLAY, 'Clay, keyed to bedrock'], [MAT.SILT, 'Silty loam, keyed to bedrock']], (m) => change({ core: m })),
        d.core !== null && this.slider('Core top width', d.coreWidth, [2, 5, 0.5], (v) => U.len(v), (v) => change({ coreWidth: Math.min(v, this.design!.crestWidth) })),
        this.select<DamDesign['drain']>('Drain', d.drain, [['none', 'None'], ['toe', 'Gravel toe drain'], ['blanket', 'Gravel blanket drain']], (v) => change({ drain: v })),
        this.select<MatId | null>('Downstream face', d.facing, [[null, 'Bare fill'], [MAT.TURF, 'Grass'], [MAT.RIPRAP, 'Riprap']], (m) => change({ facing: m }))),
      el('section', {}, el('h3', {}, 'Spillway'),
        this.slider('Width', d.spillwayWidth, [3, 40, 1], (v) => U.len(v, 0), (v) => change({ spillwayWidth: v })),
        this.slider('Below dam crest', d.crest - d.spillwayCrest, [0.3, 5, 0.1], (v) => U.len(v), (v) => change({ spillwayCrest: this.design!.crest - v })),
        this.slider('Position', this.spillPos, [0, 1, 0.05], (v) => (v < 0.35 ? 'Far bank' : v > 0.65 ? 'Near bank' : 'Centre'), (v) => { this.spillPos = v; this.sendDesign(180); }),
        this.select('Lining', d.spillwayLining, [[MAT.CONCRETE, 'Concrete'], [MAT.RIPRAP, 'Riprap'], [MAT.TURF, 'Grass']], (m) => change({ spillwayLining: m }))),
      this.undoRow());
    }
    const total = s.spent + (plan ? l.cost : 0);
    f.append(this.rows([plan ? 'Total when built' : 'Total cost', `${U.money(total)} of ${U.money(RULES.funds)}`, total > RULES.funds]), el('div', { style: 'height:10px' }),
      plan ? el('button', { class: 'primary', disabled: total > RULES.funds, onclick: () => void this.cmd('startBuild') }, 'Start construction') : this.next('run', 'Go to build & test'));
  }

  private checks(b: HTMLElement, l: LayoutInfo) {
    const d = this.design!, a = this.analysis;
    const head = spillHead(FLOW.flood.peak, d.spillwayWidth), room = d.crest - d.spillwayCrest - head;
    const items: { n: string; v: string; t: string; s: 'ok' | 'low' | 'fail'; why: string }[] = [];
    const fs = (n: string, v: number | undefined, target: number, fail: number, why: string) =>
      items.push({ n, v: v === undefined ? '…' : v > 20 ? '20+' : v.toFixed(2), t: `min ${target.toFixed(1)}`, s: v === undefined || v >= target ? 'ok' : v < fail ? 'fail' : 'low', why });
    items.push({ n: 'Storage', v: U.water(l.storage), t: `min ${U.water(RULES.storage)}`, s: l.storage >= RULES.storage ? 'ok' : 'fail', why: 'Water held behind the dam up to the spillway crest. Raise the spillway crest or find a wider valley to store more.' });
    items.push({ n: 'Flood freeboard', v: U.len(room), t: `min ${U.len(0.5)}`, s: room >= 0.5 ? 'ok' : room < 0 ? 'fail' : 'low', why: `Passing ${U.flow(FLOW.flood.peak)} through this spillway takes about ${U.len(head)} of water above its crest (Q = C·L·H^1.5). Freeboard is what is left below the dam crest. Storage lowers the real peak a little.` });
    fs('Slope, full reservoir', a?.steady.fs, TARGET.steady, 1, 'Strength divided by load on the weakest circle through the downstream slope, with steady seepage (Bishop method). Below 1.0 the slope slides. A drain, a core or a flatter slope raises it.');
    fs('Slope, rapid drawdown', a?.drawdown.fs, TARGET.drawdown, 1, 'The upstream slope after the reservoir drops quickly: the supporting water is gone but tight soil is still soaked. A flatter upstream slope or free-draining gravel raises it.');
    fs('Slope, just built', a?.construction.fs, TARGET.construction, 1, 'Fresh wet fill traps pore pressure while it is being loaded. Clay is the worst for this, sand and gravel the best.');
    fs('Piping', a?.piping, TARGET.piping, PIPING_START, 'Critical gradient divided by the steepest gradient where seepage leaves the soil. When it is low, seepage carries grains away and tunnels back toward the reservoir. In this game that starts below 2.5.');
    const icon = { ok: '✓', low: '!', fail: '✕' }, word = { ok: 'meets target', low: 'below target', fail: 'expected to fail' };
    b.append(el('section', { 'aria-busy': String(!a) }, el('h3', {}, 'Design checks'),
      ...items.map((i) => el('details', { class: `check ${i.s}` }, el('summary', {}, el('span', { class: 'ico', role: 'img', 'aria-label': word[i.s] }, icon[i.s]), el('span', {}, i.n), el('b', { class: 'num' }, i.v), el('span', { class: 't num' }, i.t)), el('p', {}, i.why))),
      this.rows(['Seepage loss', a ? U.flow(a.seepage * l.length * 0.6) : '…'], ['Fill volume', U.earth(l.fill)], ['Crest length', U.len(l.length, 0)], ['Dam cost', U.money(l.cost)]),
      ...l.warnings.map((w) => el('div', { class: 'note warn' }, w))));
  }

  private run(b: HTMLElement, f: HTMLElement) {
    const s = this.state!, l = this.layout, r = s.report;
    const steps = { plan: 'Ready to build', build: 'Construction', built: 'Dam complete', fill: 'Reservoir filling', full: 'Reservoir full', flood: 'Design flood', won: 'Result', failed: 'Result' } as const;
    if (r) {
      b.append(el('section', {}, el('h2', {}, r.title), r.won && el('div', { class: 'stars', role: 'img', 'aria-label': `${r.stars} of 3 stars` }, '★'.repeat(r.stars), el('s', {}, '★'.repeat(3 - r.stars))),
        el('p', {}, U.fillUnits(r.cause)), el('div', { class: r.won ? 'note' : 'note bad' }, el('b', { class: 'num' }, U.fillUnits(r.number))), r.advice && el('p', {}, r.advice),
        ...r.starNotes.map((n) => el('div', { class: 'row' }, el('span', {}, `${n.ok ? '★' : '☆'} ${U.fillUnits(n.text)}`)))));
    } else {
      const text: Record<string, string> = {
        plan: l ? 'Construction raises the dam in lifts while the stream keeps running. A flood arrives partway through.' : 'Draw a dam axis on the Dam tab first.',
        build: 'The fill rises in lifts. Watch that the stream stays in the diversion.',
        built: 'Closing the diversion lets the reservoir fill. Seepage and slope stability are rechecked as the water rises.',
        fill: 'Filling is accelerated about 60 times. Watch the downstream face.',
        full: 'The reservoir is at the spillway crest. The next test is the design flood.',
        flood: `Inflow climbs to ${U.flow(FLOW.flood.peak)}. The spillway has to carry it without water reaching the dam crest.`,
      };
      b.append(el('section', {}, el('h2', {}, steps[s.phase]), el('p', {}, text[s.phase])));
      if (s.phase === 'build') { const p = el('progress', { max: 1, 'aria-label': 'Construction progress' }); b.append(p); this.live.push(() => { p.value = this.state!.progress; }); }
    }
    const msg = el('div', { class: 'note warn', role: 'status' }), read = el('section');
    b.append(msg, read);
    this.live.push(() => {
      const c = this.state!, d = c.design;
      msg.hidden = !c.message; msg.textContent = c.message;
      const free = d.crest - c.pool;
      read.replaceChildren(this.rows(['Clock', U.clock(c.clock)], ['Inflow', U.flow(c.inflow)], ['Leaving the valley', U.flow(c.outflow), c.outflow > RULES.downstreamLimit],
        ['Reservoir', Number.isNaN(c.pool) || !l ? 'Empty' : `${U.len(Math.max(0, c.pool - l.section.ground))} deep`], ['Water below dam crest', Number.isNaN(c.pool) || c.phase === 'build' || !l ? 'n/a' : U.len(free, 2), free < 0],
        ['Running at', `${c.rate.toFixed(0)}× real time`]));
    });
    if (s.phase !== 'plan') b.append(el('section', {}, this.flowChart.root), el('section', {}, this.poolChart.root));
    const btn = (t: string, c: Command) => el('button', { class: 'primary', onclick: () => void this.cmd(c) }, t);
    if (s.phase === 'plan') f.append(l ? btn('Start construction', 'startBuild') : this.next('dam', 'Design the dam'));
    if (s.phase === 'build' || s.phase === 'fill' || s.phase === 'flood') f.append(el('button', { style: 'width:100%', onclick: () => void this.cmd('revise') }, 'Stop and return to the plan'));
    if (s.phase === 'built') f.append(btn('Close the diversion and fill', 'startFill'));
    if (s.phase === 'full') f.append(btn('Send the design flood', 'startFlood'));
    if (r) f.append(btn(r.won ? 'Try another design' : 'Revise the design', 'revise'));
  }

  private drawCharts() {
    const s = this.state, l = this.layout, h = this.history;
    if (!s || s.phase === 'plan' || !l) return;
    const xMax = s.phase === 'flood' || (s.phase === 'won') ? RULES.floodTime : undefined, g = l.section.ground, fk = U.flowValue(1), lk = U.lenValue(1);
    this.flowChart.set({ title: `Flow (${U.flowUnit()})`, height: 150, xName: 'Time', xMax, x: U.clock, y: (v) => U.flow(v / fk), yTick: (v) => v.toFixed(0),
      series: [{ name: 'Into the valley', color: IN, points: h.map((p) => [p.t, p.qin * fk]) }, { name: 'Out to the town', color: OUT, points: h.map((p) => [p.t, p.qout * fk]) }] });
    const wet = h.filter((p) => p.pool !== null && !Number.isNaN(p.pool));
    this.poolChart.set({ title: `Reservoir depth (${U.lenUnit()})`, height: 120, xName: 'Time', xMax, x: U.clock, y: (v) => U.len(v / lk, 2), yTick: (v) => v.toFixed(0),
      series: [{ name: 'Depth at the dam', color: OUT, points: wet.map((p) => [p.t, Math.max(0, p.pool - g) * lk]) }], mark: { y: (s.design.crest - g) * lk, label: 'Dam crest' } });
  }

  /** Track slider drags so the panel is not rebuilt mid-drag. */
  watchSliders() {
    this.panel.addEventListener('pointerdown', (e) => { if ((e.target as HTMLElement).matches('input[type=range]')) this.sliding = true; });
    addEventListener('pointerup', () => { this.sliding = false; if (this.stale) { this.stale = false; this.renderPanel(); } });
  }
}
