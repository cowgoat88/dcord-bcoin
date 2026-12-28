import type { Brush } from './brush';
import type { LandId } from './lands';
import { Sandbox } from './sandbox';

export type ToSandbox =
  | { type: 'press'; brush: Brush; x: number; y: number }
  | { type: 'move'; x: number; y: number }
  | { type: 'release' } | { type: 'cancel' } | { type: 'undo' } | { type: 'surge' }
  | { type: 'flow'; value: number } | { type: 'speed'; value: number } | { type: 'reset'; land: LandId };
export interface SandboxState { land: LandId; flow: number; inflow: number; outflow: number; surging: number; canUndo: boolean; rate: number; time: number }
export type FromSandbox =
  | { type: 'state'; state: SandboxState }
  | { type: 'frame'; z: Float32Array; h: Float32Array; speed: Float32Array; tau: Float32Array; diff: Float32Array; mat: Uint8Array };

const post = (m: FromSandbox, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);
const box = new Sandbox();
let speed = 10, rate = 0, last = performance.now(), lastFrame = 0, lastState = 0;
let held: { x: number; y: number } | null = null;

self.onmessage = (e: MessageEvent<ToSandbox>) => {
  const m = e.data;
  if (m.type === 'press') { box.press(m.brush, m.x, m.y); held = { x: m.x, y: m.y }; }
  else if (m.type === 'move') { if (held) held = { x: m.x, y: m.y }; }
  else if (m.type === 'release') {
    // a quick tap can end before the loop has run; it still counts as a short press
    if (held) box.hold(held.x, held.y, 0.05);
    held = null; box.release();
  } else if (m.type === 'undo') { held = null; box.undo(); }
  else if (m.type === 'cancel') { held = null; box.cancel(); }
  else if (m.type === 'surge') box.surge();
  else if (m.type === 'flow') box.setFlow(m.value);
  else if (m.type === 'speed') speed = m.value;
  else { held = null; box.reset(m.land); last = performance.now(); }
  if (m.type !== 'move') { lastFrame = 0; lastState = 0; }
};

function frame() {
  const w = box.water, t = box.terrain, N = w.h.length;
  const z = new Float32Array(w.z), h = new Float32Array(w.h), tau = new Float32Array(box.sediment.tau);
  const sp = new Float32Array(N), diff = new Float32Array(N), mat = new Uint8Array(N);
  for (let k = 0; k < N; k++) { sp[k] = Math.hypot(w.u[k], w.v[k]); diff[k] = w.z[k] - t.original[k]; mat[k] = t.surface(k); }
  post({ type: 'frame', z, h, speed: sp, tau, diff, mat }, [z.buffer, h.buffer, tau.buffer, sp.buffer, diff.buffer, mat.buffer]);
}

const channel = new MessageChannel();
channel.port1.onmessage = loop;
function loop() {
  const start = performance.now(), wall = Math.min(0.1, (start - last) / 1000);
  last = start;
  if (held) box.hold(held.x, held.y, wall);
  if (speed > 0 && wall > 0) {
    // while digging, give up some simulation speed to keep the ground under the pointer responsive
    const done = box.advance(speed * wall, () => performance.now() - start > (held ? 14 : 26));
    rate += (done / wall - rate) * 0.08;
  } else rate = 0;
  const now = performance.now();
  if (now - lastFrame > (held ? 22 : 45)) { lastFrame = now; frame(); }
  if (now - lastState > 150) {
    lastState = now;
    post({ type: 'state', state: { land: box.land, flow: box.flow, inflow: box.inflow, outflow: box.outflow, surging: box.surging, canUndo: box.canUndo, rate, time: box.water.time } });
  }
  const spare = 10 - (performance.now() - start);
  if (spare > 1) setTimeout(loop, spare); else channel.port2.postMessage(0);
}
frame();
loop();
