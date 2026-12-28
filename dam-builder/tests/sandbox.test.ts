import { describe, expect, it } from 'vitest';
import { MAT } from '../src/data/materials';
import { Stroke, type Brush } from '../src/sandbox/brush';
import { Sandbox } from '../src/sandbox/sandbox';

const brush = (o: Partial<Brush> = {}): Brush => ({ tool: 'dig', radius: 12, rate: 1.5, mat: MAT.CLAY, ...o });
const cell = (s: Sandbox, x: number, y: number) => Math.floor(y / 2.5) * s.water.nx + Math.floor(x / 2.5);
const DRY: [number, number] = [201.25, 91.25];

describe('sandbox ground tools', () => {
  it('digs at the set rate whatever the frame rate', () => {
    const depth = [5, 60].map((fps) => {
      const s = new Sandbox('plain', 0), k = cell(s, ...DRY), z0 = s.terrain.z[k];
      s.press(brush(), ...DRY);
      for (let i = 0; i < fps; i++) s.hold(...DRY, 1 / fps);
      return z0 - s.terrain.z[k];
    });
    expect(depth[0]).toBeCloseTo(1.5, 6);
    expect(depth[1]).toBeCloseTo(depth[0], 6);
  });

  it('never cuts below bedrock', () => {
    const s = new Sandbox('plain', 0);
    s.press(brush(), ...DRY); s.hold(...DRY, 60);
    s.terrain.z.forEach((z, k) => { if (z < s.terrain.rock[k] - 1e-9) throw new Error(`cell ${k}`); });
    expect(s.terrain.z[cell(s, ...DRY)]).toBeCloseTo(s.terrain.rock[cell(s, ...DRY)], 6);
  });

  it('flattens to the height where the stroke began, and smooths without piling up ground', () => {
    const s = new Sandbox('plain', 0), z = s.terrain.z, level = z[cell(s, ...DRY)];
    s.press(brush({ tool: 'flatten' }), ...DRY);
    for (let i = 0; i < 200; i++) s.hold(DRY[0] + 20, DRY[1], 0.1);
    expect(z[cell(s, DRY[0] + 20, DRY[1])]).toBeCloseTo(level, 6);
    const k = cell(s, 300, 90); z[k] += 4;
    s.press(brush({ tool: 'smooth' }), 301, 91); for (let i = 0; i < 30; i++) s.hold(301, 91, 0.1);
    expect(z[k] - z[k + 4]).toBeLessThan(0.6);
  });

  it('undoes strokes exactly, newest first, without touching other ground', () => {
    const s = new Sandbox('plain', 0), t = s.terrain, z0 = t.z.slice(), nat0 = t.nat.slice(), far = cell(s, 500, 90);
    s.press(brush({ tool: 'raise' }), 150, 160); s.hold(260, 160, 1); s.release();
    const z1 = t.z.slice();
    s.press(brush(), 200, 160); s.hold(230, 170, 2); s.release();
    s.undo(); expect(t.z).toEqual(z1);
    t.z[far] -= 0.5; // the river's own work stays
    s.undo();
    expect(t.z[far]).toBeCloseTo(z0[far] - 0.5, 9);
    t.z[far] = z0[far];
    expect(t.z).toEqual(z0); expect(t.nat).toEqual(nat0); expect(s.canUndo).toBe(false);
  });

  it('cancels a stroke in progress and keeps earlier ones', () => {
    const s = new Sandbox('plain', 0);
    s.press(brush(), 150, 160); s.hold(160, 160, 1); s.release();
    const z = s.terrain.z.slice();
    s.press(brush(), 250, 100); s.hold(250, 100, 0.2); s.cancel();
    expect(s.terrain.z).toEqual(z); expect(s.canUndo).toBe(true);
  });

  it('covers a fast drag without gaps', () => {
    const s = new Sandbox('plain', 0), st = new Stroke(s.terrain, brush({ radius: 8, tool: 'raise' }), 100, 100);
    st.apply(400, 100, 1);
    for (let x = 105; x < 395; x += 2.5) expect(st.before.has(cell(s, x, 100))).toBe(true);
  });
});

describe('sandbox river', () => {
  it('balances water and solids through strokes and a surge', () => {
    const s = new Sandbox('plain', 0); s.sediment.morfac = 1;
    s.advance(300);
    const w = s.water, sed = s.sediment;
    let worked = 0;
    s.surge(); s.advance(60);
    for (const [tool, x] of [['dig', 180], ['raise', 320]] as const) {
      const b = s.terrain.solidVolume();
      s.press(brush({ tool }), x, 160); s.hold(x + 30, 175, 1.5); s.release();
      worked += (s.terrain.solidVolume() - b) * 0.6;
      s.advance(120);
    }
    expect(Math.abs(w.inVolume - w.outVolume - w.volume()) / w.inVolume).toBeLessThan(1e-3);
    const start = new Sandbox('plain', 0).sediment.solids();
    const err = sed.solids() - start - worked - sed.inBedload - sed.inSuspended + sed.outBedload + w.outSediment;
    expect(Math.abs(err)).toBeLessThan(0.01 * (sed.inBedload + sed.inSuspended));
  });

  it('keeps an untouched river in its bed at ordinary flow', () => {
    const s = new Sandbox('plain', 600);
    s.advance(1500);
    let wet = 0; for (let j = 0; j < 128; j++) for (let i = 0; i < 40; i++) if (s.water.h[j * 256 + i] > 0.02) wet++;
    expect((wet * 2.5) / 40).toBeLessThan(35);
  });

  it('sends the river into a channel dug through its bank', () => {
    const s = new Sandbox('plain', 600);
    const probe = cell(s, 250, 75);
    expect(s.water.h[probe]).toBeLessThan(0.05);
    const L = s.water, start = { x: 180, y: 0 };
    // find the river at x = 180
    let best = 0; for (let j = 0; j < L.ny; j++) { const h = L.h[j * L.nx + 72]; if (h > best) { best = h; start.y = (j + 0.5) * 2.5; } }
    s.press(brush({ rate: 3 }), start.x, start.y); for (let i = 0; i <= 20; i++) s.hold(start.x + i * 3.5, start.y + ((75 - start.y) * i) / 20, 0.5); s.release();
    s.advance(300);
    expect(s.water.h[probe]).toBeGreaterThan(0.3);
  });
});
