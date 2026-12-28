import { MAT, MATERIALS, type MatId } from '../data/materials';
import { GRID } from '../level/millCreek';
import { OVERLAY_MAX, Scene, type Overlay } from '../render/scene';
import type { BrushTool } from '../sandbox/brush';
import { LANDS, type LandId } from '../sandbox/lands';
import type { FromSandbox, SandboxState, ToSandbox } from '../sandbox/worker';
import { el } from './dom';
import * as U from './units';

type Tool = BrushTool | 'look';
const TOOLS: [Tool, string, string][] = [['look', 'Look', '1'], ['dig', 'Dig', '2'], ['raise', 'Raise', '3'], ['flatten', 'Flatten', '4'], ['smooth', 'Smooth', '5']];
const HINT: Record<Tool, string> = {
  look: 'Drag to turn the view, scroll or pinch to zoom.',
  dig: 'Hold and drag to dig.', raise: 'Hold and drag to build up ground.',
  flatten: 'Press at the height you want, then drag.', smooth: 'Hold and drag to soften edges.',
};
const SOILS: MatId[] = [MAT.CLAY, MAT.SILT, MAT.SAND, MAT.GRAVEL, MAT.RIPRAP];

/** Sandbox interface: the land fills the screen, tools sit along the bottom edge. */
export class SandboxApp {
  readonly scene: Scene;
  state: SandboxState | null = null;
  tool: Tool = 'dig';
  radius = 9;
  rate = 1.5;
  mat: MatId = MAT.CLAY;
  private speed = 10;
  private down = false;
  private at: [number, number] | null = null;
  private canvas = document.getElementById('view') as HTMLCanvasElement;
  private top = document.getElementById('top')!;
  private bar = document.getElementById('hud')!;
  private side = document.getElementById('panel')!;
  private read = el('div', { class: 'readout num' });
  private undo = el('button', { onclick: () => this.send({ type: 'undo' }), title: 'Ctrl+Z' }, 'Undo');
  private surge = el('button', { class: 'surge', onclick: () => this.send({ type: 'surge' }) }, 'Send a surge');
  private inspect = el('div', { class: 'small muted num' });
  private open = innerWidth > 820;

  constructor(private worker: Worker) {
    try { if (localStorage.getItem('dam-units') === 'si') U.setUnits('si'); } catch { /* storage may be blocked */ }
    this.scene = new Scene(this.canvas, LANDS.plain);
    this.scene.camera.position.set(60, 260, 300); this.scene.controls.target.set(0, 5, 20);
    this.scene.setContours(false);
    worker.onmessage = (e: MessageEvent<FromSandbox>) => {
      if (e.data.type === 'state') { this.state = e.data.state; this.live(); return; }
      this.scene.update(e.data); document.getElementById('loading')!.hidden = true;
      if (this.at && this.down) this.ring(this.at);
    };
    worker.onerror = (e) => { const l = document.getElementById('loading')!; l.hidden = false; l.textContent = `The simulation could not start: ${e.message}`; };
    new ResizeObserver(() => this.scene.resize(this.canvas.clientWidth, this.canvas.clientHeight)).observe(this.canvas);
    this.pointer(); this.keys();
    this.pick(this.tool); this.render();
    const loop = (t: number) => { this.scene.render(t); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  }

  private send(m: ToSandbox) { this.worker.postMessage(m); }

  private pointer() {
    const c = this.canvas, touches = new Set<number>();
    let since = 0;
    const stop = () => { if (this.down) { this.down = false; this.send({ type: 'release' }); } };
    c.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') touches.add(e.pointerId);
      // a second finger means the camera, not the brush
      if (touches.size > 1) {
        // the first finger of a camera gesture lands early; take back what it dug
        if (this.down && performance.now() - since < 300) { this.down = false; this.send({ type: 'cancel' }); }
        stop(); this.scene.setPreview('none'); return;
      }
      if (this.tool === 'look' || e.button !== 0) return;
      const p = this.scene.pick(e.clientX, e.clientY);
      if (!p) return;
      this.down = true; since = performance.now(); this.at = p; c.setPointerCapture(e.pointerId);
      this.send({ type: 'press', x: p[0], y: p[1], brush: { tool: this.tool, radius: this.radius, rate: this.rate, mat: this.mat } });
      this.ring(p);
    });
    c.addEventListener('pointermove', (e) => {
      if (touches.size > 1) return;
      const p = this.scene.pick(e.clientX, e.clientY);
      this.at = p;
      if (!p) return;
      if (this.down) this.send({ type: 'move', x: p[0], y: p[1] });
      this.ring(p); this.look(p);
    });
    const up = (e: PointerEvent) => { touches.delete(e.pointerId); stop(); if (e.pointerType === 'touch') this.scene.setPreview('none'); };
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
    c.addEventListener('pointerleave', () => { if (!this.down) this.scene.setPreview('none'); });
    addEventListener('blur', stop);
  }

  private keys() {
    addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if ((e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); this.send({ type: 'undo' }); return; }
      if (e.ctrlKey || e.metaKey) return;
      const t = TOOLS.find((x) => x[2] === e.key);
      if (t) { this.pick(t[0]); this.render(); }
      if (e.key === '[' || e.key === ']') { this.radius = Math.min(40, Math.max(4, this.radius + (e.key === ']' ? 2 : -2))); this.render(); if (this.at) this.ring(this.at); }
    });
  }

  private ring(p: [number, number]) { if (this.tool === 'look') this.scene.setPreview('none'); else this.scene.setPreview('ring', p, p, this.radius); }

  pick(t: Tool) {
    this.tool = t; this.scene.setPreview('none');
    const k = this.scene.controls, look = t === 'look';
    k.mouseButtons.LEFT = (look ? 0 : null) as never; k.mouseButtons.RIGHT = (look ? 2 : 0) as never;
    k.touches.ONE = (look ? 0 : null) as never; k.touches.TWO = (look ? 2 : 3) as never;
    this.canvas.style.cursor = look ? 'grab' : 'crosshair';
  }

  private look(p: [number, number]) {
    const f = this.scene.frame;
    if (!f) return;
    const k = Math.floor(p[1] / GRID.dx) * GRID.nx + Math.floor(p[0] / GRID.dx);
    this.inspect.textContent = `${MATERIALS[f.mat[k]].name}, elev. ${U.len(f.z[k])}${f.h[k] > 0.02 ? `, water ${U.len(f.h[k])} deep at ${U.speed(f.speed[k])}` : ''}`;
  }

  private slider(label: string, v: number, [min, max, step]: [number, number, number], show: (v: number) => string, set: (v: number) => void) {
    const out = el('output', {}, show(v));
    const i = el('input', { type: 'range', min, max, step, 'aria-label': label, oninput: () => { const n = Number(i.value); out.textContent = show(n); i.setAttribute('aria-valuetext', show(n)); set(n); } });
    i.value = String(v); i.setAttribute('aria-valuetext', show(v));
    return el('div', { class: 'field' }, el('span', {}, label), i, out);
  }

  private render() {
    const speeds: [number, string][] = [[0, 'Pause'], [1, '1×'], [10, '10×'], [30, '30×']];
    this.top.replaceChildren(
      el('div', { class: 'seg', role: 'group', 'aria-label': 'Water speed' }, ...speeds.map(([v, t]) =>
        el('button', { 'aria-pressed': String(this.speed === v), onclick: () => { this.speed = v; this.send({ type: 'speed', value: v }); this.render(); } }, t))),
      this.undo,
      el('button', { 'aria-expanded': String(this.open), onclick: () => { this.open = !this.open; this.render(); } }, 'River'),
      el('button', { onclick: () => location.reload() }, 'Menu'));

    const soil = el('div', { class: 'soils', role: 'group', 'aria-label': 'Soil to build with' }, ...SOILS.map((m) =>
      el('button', { 'aria-pressed': String(this.mat === m), onclick: () => { this.mat = m; this.render(); } },
        el('i', { style: `background:#${MATERIALS[m].color.toString(16).padStart(6, '0')}` }), MATERIALS[m].name)));
    this.bar.replaceChildren(el('div', { class: 'card toolbar' },
      el('div', { class: 'seg', role: 'group', 'aria-label': 'Tool' }, ...TOOLS.map(([t, n, key]) =>
        el('button', { 'aria-pressed': String(this.tool === t), title: `Key ${key}`, onclick: () => { this.pick(t); this.render(); } }, n))),
      this.tool !== 'look' && el('div', { class: 'opts' },
        this.slider('Size', this.radius, [4, 40, 1], (v) => U.len(v * 2, 0), (v) => { this.radius = v; }),
        this.slider('Strength', this.rate, [0.2, 5, 0.1], (v) => `${U.speed(v)}`, (v) => { this.rate = v; })),
      (this.tool === 'raise' || this.tool === 'flatten') && soil,
      el('div', { class: 'small muted' }, HINT[this.tool])));

    this.side.hidden = !this.open;
    const o = this.scene.overlay;
    const over = el('select', { 'aria-label': 'Overlay', onchange: () => { this.scene.overlay = over.value as Overlay; if (this.scene.frame) this.scene.update(this.scene.frame); this.render(); } },
      ...([['none', 'None'], ['depth', 'Water depth'], ['speed', 'Water speed'], ['change', 'Ground change']] as const).map(([v, t]) => el('option', { value: v, selected: v === o }, t)));
    const land = el('select', { 'aria-label': 'Land' }, ...Object.entries(LANDS).map(([v, l]) => el('option', { value: v, selected: v === (this.state?.land ?? 'plain') }, l.name)));
    const fresh = el('button', { onclick: () => {
      if (fresh.dataset.armed) { this.newLand(land.value as LandId); return; }
      fresh.dataset.armed = '1'; fresh.textContent = 'Press again to erase your work';
      setTimeout(() => { delete fresh.dataset.armed; fresh.textContent = 'Start this land fresh'; }, 3000);
    } }, 'Start this land fresh');
    const lim = o === 'speed' ? U.speed(OVERLAY_MAX[o]) : U.len(OVERLAY_MAX[o], 0);
    this.side.replaceChildren(el('div', { class: 'body' },
      this.slider('River flow', this.state?.flow ?? LANDS.plain.flow, [0, 80, 1], U.flow, (v) => this.send({ type: 'flow', value: v })),
      this.surge, this.read,
      el('div', { class: 'field' }, el('span', {}, 'Overlay'), over),
      o !== 'none' && el('p', { class: 'small muted' }, o === 'change' ? `Red is worn away, blue is built up, full colour at ${lim}.` : `Pale is low, dark blue is ${lim} or more.`),
      el('div', { class: 'field' }, el('span', {}, 'Land'), land),
      fresh,
      el('button', { onclick: () => { U.setUnits(U.units() === 'us' ? 'si' : 'us'); try { localStorage.setItem('dam-units', U.units()); } catch { /* blocked */ } this.render(); } }, U.units() === 'us' ? 'Use metric' : 'Use feet'),
      this.inspect));
    this.live();
  }

  private newLand(l: LandId) {
    document.getElementById('loading')!.hidden = false;
    this.scene.setLand(LANDS[l]);
    this.send({ type: 'reset', land: l });
    if (this.state) { this.state.land = l; this.state.flow = LANDS[l].flow; }
    this.render();
  }

  private live() {
    const s = this.state;
    if (!s) return;
    this.undo.disabled = !s.canUndo;
    this.surge.disabled = s.surging > 0; this.surge.textContent = s.surging > 0 ? 'Surge passing…' : 'Send a surge';
    this.read.textContent = `In ${U.flow(s.inflow)}, out ${U.flow(s.outflow)}`;
  }
}
