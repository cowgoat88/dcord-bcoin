import { Game } from './level/game';
import type { AnalysisInfo, FromWorker, ToWorker } from './protocol';

const post = (m: FromWorker, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);
const game = new Game();
let speed = 10, rate = 0, last = performance.now(), lastFrame = 0, lastState = 0, historyLength = -1, analyseAt = Infinity, saveAt = Infinity;

const PLAN_COMMANDS = new Set(['brush', 'channel', 'berm', 'layConduit', 'setAxis', 'setDesign', 'undo', 'reset', 'revise', 'load']);

self.onmessage = (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  if (m.type === 'speed') { speed = m.value; return; }
  const run = (game as unknown as Record<string, (...a: unknown[]) => string | null | undefined>)[m.name];
  const error = run.apply(game, m.args) ?? null;
  post({ type: 'reply', id: m.id, error });
  if (PLAN_COMMANDS.has(m.name) && !error) { sendLayout(); analyseAt = performance.now() + 120; if (m.name !== 'load') saveAt = performance.now() + 900; }
  lastState = 0; lastFrame = 0; historyLength = -1;
};

function sendLayout() {
  const l = game.layout;
  if (!l) { post({ type: 'layout', layout: null, ghost: null }); post({ type: 'analysis', analysis: null }); return; }
  const g = l.section.ground, H = l.design.crest - g;
  const curve = Array.from({ length: 13 }, (_, i) => { const z = g + (H * i) / 12; return { z, v: game.storageAt(z).volume }; });
  const ghost = Float32Array.from(l.target);
  post({
    type: 'layout', ghost,
    layout: {
      a: l.a, b: l.b, length: l.length, section: l.section, spill: l.spill, fill: l.fill, cut: l.cut, cost: l.cost,
      warnings: l.warnings, storage: game.storageAt(l.design.spillwayCrest).volume, curve,
    },
  }, [ghost.buffer]);
}

function sendAnalysis() {
  const c = game.analyse();
  let analysis: AnalysisInfo | null = null;
  if (c) {
    const g = c.seepage.grid, phreatic: [number, number][] = [];
    c.seepage.phreatic.forEach((z, i) => { if (!Number.isNaN(z)) phreatic.push([g.x0 + (i + 0.5) * g.dx, z]); });
    analysis = {
      steady: c.steady, drawdown: c.drawdown, construction: c.construction, piping: c.piping,
      exitGradient: c.seepage.exitGradient, critical: c.seepage.critical, exitX: c.seepage.exitX, exitZ: c.seepage.exitZ,
      seepage: c.seepage.q, phreatic,
    };
  }
  post({ type: 'analysis', analysis });
}

function sendFrame() {
  const w = game.water, t = game.terrain, N = w.h.length;
  const z = new Float32Array(w.z), h = new Float32Array(w.h), tau = new Float32Array(game.sediment.tau);
  const sp = new Float32Array(N), diff = new Float32Array(N), mat = new Uint8Array(N);
  for (let k = 0; k < N; k++) {
    sp[k] = Math.hypot(w.u[k], w.v[k]);
    diff[k] = w.z[k] - t.original[k];
    mat[k] = t.surface(k);
  }
  post({ type: 'frame', z, h, speed: sp, tau, diff, mat }, [z.buffer, h.buffer, tau.buffer, sp.buffer, diff.buffer, mat.buffer]);
}

function sendState() {
  const g = game;
  post({
    type: 'state',
    state: {
      phase: g.phase, spent: g.spent, design: g.design, spillPos: g.spillPos, conduit: g.conduit, message: g.message, report: g.report,
      progress: g.progress, inflow: g.inflow, outflow: g.outflow, pool: g.pool, poolVolume: g.poolVolume, clock: g.clock,
      rate, overtop: g.stats.overtop, canUndo: g.canUndo,
    },
  });
  if (g.history.length !== historyLength) { historyLength = g.history.length; post({ type: 'history', history: g.history }); }
}

const channel = new MessageChannel();
channel.port1.onmessage = loop;
function loop() {
  const start = performance.now(), wall = Math.min(0.1, (start - last) / 1000);
  last = start;
  if (speed > 0 && wall > 0) {
    const done = game.advance(speed * wall, () => performance.now() - start > 28);
    rate += (done / wall - rate) * 0.08;
  } else rate = 0;
  const now = performance.now();
  if (now > analyseAt) { analyseAt = Infinity; sendAnalysis(); }
  if (now > saveAt) { saveAt = Infinity; post({ type: 'save', data: game.save() }); }
  if (now - lastFrame > 55) { lastFrame = now; sendFrame(); }
  if (now - lastState > 120) { lastState = now; sendState(); }
  const spare = 12 - (performance.now() - start);
  if (spare > 1) setTimeout(loop, spare); else channel.port2.postMessage(0);
}
post({ type: 'ready' });
sendFrame(); sendState();
loop();
