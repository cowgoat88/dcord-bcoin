/* Checks for the Region view.  node region-test.js          everything, a few at a time
                                node region-test.js <name>   one check */
const { spawn } = require('child_process'), os = require('os'), assert = require('assert');
require('./region-kernel.js'); const Sim = require('./region-sim.js'), R = require('./regions/california.js'), { L, DT } = Sim;
const say = (...a) => console.log('   ', ...a), load = id => new Sim.Outer(require(`./regions/california-${id}.js`), R);
// Made-up outside weather: the same column everywhere, with an optional steady wind
function plain({ u = 0, warm = 0, rh = 0.3 } = {}) {
  const levels = [100, 150, 200, 250, 300, 400, 500, 600, 700, 850, 925, 1000], nx = 31, ny = 27, all = v => new Float32Array(nx * ny).fill(v), T = p => Math.max(212, 288 * (p / 1013.25) ** 0.19) + warm;
  const height = p => { let z = 0; for (let x = 1013.25; x > p + 0.01; x -= 0.25) z += 287 * T(x - 0.125) / 9.80665 * Math.log(x / (x - 0.25)); return p > 1013 ? 0 : z; };
  const zlevels = [1000, 925, 850, 700, 600, 500]; return new Sim.Outer({ start: '2020-01-10T00', levels, zlevels, west: -128.5, south: 30.5, d: 0.5, nx, ny, every: 6, times: [{ u: levels.map(() => all(u)), v: levels.map(() => all(0)), T: levels.map(p => all(T(p))), q: levels.map(p => all(p < 250 ? 1e-6 : rh * Sim.qsat(T(p), p * 100))), z: zlevels.map(p => all(height(p))) }] }, R);
}
const hours = (s, h) => { for (let n = 0; n < h * 3600 / DT; n++) s.step(); }, top = a => a.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
const TESTS = {
  kernel() { // compiled loops and the plain JavaScript they replace must stay the same model
    const go = p => { Sim.plain = p; const s = new Sim(R, load('2017-02')); assert(!!s.fast === !p, 'compiled loops did not load: ' + Sim.why); for (let n = 0; n < 150; n++) s.step(); return s; }, a = go(false), b = go(true); let worst = 0;
    for (const k of ['u', 'v', 'X', 'q', 'qc', 'p', 'rain']) { let g = 0; for (let c = 0; c < a[k].length; c++) g = Math.max(g, Math.abs(a[k][c] - b[k][c])); worst = Math.max(worst, g / top(a[k])); } say('largest difference after an hour', worst.toExponential(1)); assert(worst < 1e-8);
  },
  'still air'() { const s = new Sim(R, plain()); s.physics = () => { }; hours(s, 12); const at = (a, b) => Math.max(top(s.u.subarray(a * s.N, b * s.N)), top(s.v.subarray(a * s.N, b * s.N))), low = at(5, L), high = at(0, 5); say('strongest false wind after 12 h over real mountains: lower half', low.toFixed(2), 'm/s, near the jet stream', high.toFixed(2)); assert(low < 1); assert(high < 8); },
  'water carried'() {
    const s = new Sim(R, plain({ u: 12 })); s.physics = () => { }; const { N, NX } = s, total = () => { let m = 0; for (let k = 0; k < L; k++) for (let c = 0; c < N; c++) m += s.qc[k * N + c] * s.p[c] * s.ds[k] * s.area[c / NX | 0]; return m; };
    for (let k = 4; k < 10; k++) for (let j = 40; j < 50; j++) for (let i = 25; i < 35; i++) s.qc[k * N + j * NX + i] = 1e-3; const a = total(); hours(s, 5); const b = total(), low = s.qc.reduce((m, v) => Math.min(m, v), 0); say('change in a drifting cloud', ((b / a - 1) * 100).toExponential(1) + '%', 'lowest', low); assert(Math.abs(b / a - 1) < 1e-6); assert(low >= 0);
  },
  'water in a column'() { // with evaporation off, what leaves the air must reach the ground
    const s = new Sim(R, load('2017-02')); hours(s, 3); Sim.TUNE.evap = 0; const { N, NX } = s, sum = c => { let m = 0; for (let k = 0; k < L; k++) { const a = k * N + c; m += (s.q[a] + s.qc[a] + s.qr[a]) * s.p[c] * s.ds[k] / 9.80665; } return m; }; let worst = 0, most = 0; const w0 = [], r0 = Float64Array.from(s.rain); for (let c = 0; c < N; c++) w0.push(sum(c)); s.physics();
    for (let c = NX * 3; c < N - NX * 3; c++) if (c % NX > 2 && c % NX < NX - 3) { worst = Math.max(worst, Math.abs(w0[c] - sum(c) - (s.rain[c] - r0[c]))); most = Math.max(most, s.rain[c] - r0[c]); } say('worst gap', worst.toExponential(1), 'mm; most rain in the step', most.toFixed(2), 'mm'); assert(most > 0.05); assert(worst < 1e-3);
  },
  'rain on slopes'() { // wet west wind: more on the ocean side of the Sierra than behind it
    const s = new Sim(R, plain({ u: 18, rh: 0.9 })); hours(s, 12); const at = (la, lo) => s.rain[Math.round((la - R.south) / R.dlat - 0.5) * R.NX + Math.round((lo - R.west) / R.dlon - 0.5)], mean = (lo, w) => [37.5, 38, 38.5, 39, 39.5].reduce((t, la) => t + at(la, lo + (39.5 - la) * w), 0) / 5, up = mean(-120.9, 0.75), down = mean(-118.9, 0.75); say('west slope', up.toFixed(1), 'mm, behind the crest', down.toFixed(1)); assert(up > 2 * down && up > 3); },
  dials() { const w = o => { const s = new Sim(R, load('2017-02'), o); hours(s, 24); let r = 0; // long enough for outside air to cross the map
     for (let j = 15; j < 75; j++) for (let i = 15; i < 73; i++) r += s.rain[j * R.NX + i] / 3480; return r; }, a = w({}), dry = w({ moist: 50 }), flat = w({ mount: 0 }); say('mean rain', a.toFixed(1), 'half the incoming vapor', dry.toFixed(1), 'no mountains', flat.toFixed(1)); assert(dry < 0.7 * a); assert(flat < a); }
};
for (const [name, id, d] of [['extreme storm', '2023-01', { sea: 8, moist: 130, mount: 1.5, sun: 120, co2: 8 }], ['extreme heat', '2020-09', { sun: 120, co2: 8, sea: 8 }], ['extreme cold', '2021-01', { sun: 0, co2: 0.25, sea: -8, moist: 50 }], ['extreme flat', '2017-12', { mount: 0, sea: 8 }]])
  TESTS[name] = () => { const s = new Sim(R, load(id), d); let w = 0; for (let h = 0; h < 72; h += 6) { hours(s, 6); assert(s.ok(), 'failed by hour ' + (h + 6)); w = Math.max(w, top(s.u)); } say('three days, strongest wind', w.toFixed(0), 'm/s'); };
// Storms and heat never used for tuning. Limits are the scores in the README plus about 5%: average miss for rain in mm, day's high and low in C
for (const [id, rain, high, low] of [['2021-01', 22.6, 1.75, 1.8], ['2022-12', 25.2, 2.25, 1.9], ['2023-01', 15.3, 2.3, 1.75], ['2020-09', 0.1, 4.3, 4.95]])
  TESTS['score ' + id] = () => { const o = require('./tools/region-score.js').run(id); assert(o, 'unstable'); say(`average miss: rain ${o.rain.mae} mm (monthly normal ${o.normal.mae}, ERA5 ${o.era5.mae}), high ${o.high.mae} C, low ${o.low.mae} C`); assert(o.rain.mae <= rain && o.rain.mae <= o.normal.mae); assert(o.high.mae <= high); assert(o.low.mae <= low); };
const arg = process.argv[2];
if (TESTS[arg]) TESTS[arg]();
else {
  const names = Object.keys(TESTS), t0 = Date.now(); let bad = 0, busy = 0;
  const next = () => { while (busy < Math.max(1, os.cpus().length) && names.length) { const n = names.shift(); busy++; let out = ''; const p = spawn(process.execPath, [__filename, n]); p.stdout.on('data', d => out += d); p.stderr.on('data', d => out += d); p.on('close', c => { busy--; if (c) bad++; console.log((c ? 'FAIL ' : 'ok   ') + n + '\n' + out.trimEnd()); next(); }); } if (!busy && !names.length) { console.log(bad ? bad + ' failed' : `All passed in ${Math.round((Date.now() - t0) / 1000)} s`); process.exit(bad ? 1 : 0); } }; next();
}
