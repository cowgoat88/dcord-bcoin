/* Checks for the globe.  node globe-test.js            everything short, about 2 minutes on 4 cores
                          node globe-test.js <name>     one check
                          node globe-test.js long       60 simulated days at the dial extremes, about 5 minutes on 4 cores */
const { spawn } = require('child_process'), os = require('os'), assert = require('assert');
const GlobeSim = require('./globe-sim.js'), E = require('./earth.js'), REF = require('./tools/era5-reference.json'), { GLOBE_MISSIONS: MS, globeMeasures: M } = require('./globe-missions.js');
const D = 180 / Math.PI, NX = 96, NY = 48, lat = j => (j + 0.5) * 180 / NY - 90, w = j => Math.cos(lat(j) / D);
const zonal = f => Array.from({ length: NY }, (_, j) => { let t = 0; for (let i = 0; i < NX; i++) t += f[j * NX + i]; return t / NX; });
const avg = (a, s, n) => { let t = 0, q = 0; for (let j = 0; j < NY; j++) if (lat(j) > s && lat(j) < n) { t += a[j] * w(j); q += w(j); } return t / q; };
const peak = (a, s, n) => { let m = -1e9; for (let j = 0; j < NY; j++) if (lat(j) > s && lat(j) < n) m = Math.max(m, a[j]); return m; };
// Run, then average the zonal means over the later days
function climate(start, dials, days, from, wild) {
  const s = new GlobeSim(E, start, dials), m0 = s.mass(), t = {}; let n = 0, o; s.wild = !!wild;
  for (let h = 0; h < days * 4; h++) { for (let i = 0; i < 60; i++) s.step(); if (h >= from * 4) { o = s.snapshot(); n++; for (const k of ['u', 'uj', 'slp', 'temp', 'rain', 'ice', 'cloud']) { const z = zonal(o[k]); t[k] = t[k] ? t[k].map((v, j) => v + z[j]) : z; } t.cw = (t.cw || 0) + M.clockwise(o); } }
  for (const k in t) t[k] = Array.isArray(t[k]) ? t[k].map(v => v / n) : t[k] / n; t.mean = o.mean; t.drift = Math.abs(s.mass() / m0 - 1); t.ok = s.ok(); t.sim = s; return t;
}
const say = (...a) => console.log('   ', ...a), f = v => (+v).toFixed(1);
const earth = (start, r) => () => {
  const c = climate(start, {}, 14, 6), nj = peak(c.uj, 20, 65), sj = peak(c.uj, -65, -20), gT = c.temp.reduce((s, v, j) => s + (v - r.t2[j]) ** 2 * w(j), 0) / c.temp.reduce((s, v, j) => s + w(j), 0);
  say('jets', f(nj), f(sj), 'real', f(peak(r.u200, 20, 65)), f(peak(r.u200, -65, -20)), 'trades', f(avg(c.u, -20, 20)), 'real', f(avg(r.u10, -20, 20)), 'temperature error', f(Math.sqrt(gT)), 'rain tropics/subtropics', f(avg(c.rain, -10, 10)), f((avg(c.rain, 18, 32) + avg(c.rain, -32, -18)) / 2));
  assert(nj > 0.5 * peak(r.u200, 20, 65) && nj < 1.6 * peak(r.u200, 20, 65)); assert(sj > 0.5 * peak(r.u200, -65, -20) && sj < 1.6 * peak(r.u200, -65, -20));
  assert(avg(c.u, -20, 20) < -1); assert(peak(c.u, -65, -35) > 1); assert(Math.sqrt(gT) < 7); assert(avg(c.rain, -10, 10) > 1.2 * (avg(c.rain, 18, 32) + avg(c.rain, -32, -18)) / 2); { const real = avg(r.cloud, -90, 90), now = avg(c.cloud, -90, 90); say('cloud cover', f(100 * now) + '%', 'real', f(100 * real) + '%'); assert(Math.abs(now - real) < 0.08); } assert(c.drift < 1e-3); assert(c.cw < 25);
};
const last = (start, dials, days = 12) => climate(start, dials, days, days - 5);
const wins = (id, act, days) => () => {
  const m = MS.find(x => x.id === id), run = go => { const s = new GlobeSim(E, m.start, m.dials), b = {}; s.wild = m.wild !== false; for (const [a, c, v] of m.storms || []) s.addStorm(a / D, c / D, v); m.measure(s.snapshot(), b); let held = 0, best = -1e9; for (let h = 1; h <= days * 8; h++) { if (go) act(s, h / 8); for (let i = 0; i < 30; i++) s.step(); const o = s.snapshot(), v = m.measure(o, b); best = Math.max(best, v); held = v >= m.target ? held + 0.125 : 0; if (held > 0 && held >= m.hold && !b.lost) return { day: h / 8, best }; } return { day: 0, best }; };
  const solved = run(true), idle = run(false); say('solved on day', solved.day, 'best untouched', f(idle.best), 'target', m.target); assert(solved.day, 'the answer should win'); assert(m.stars(solved.day) >= 2); assert(!idle.day, 'it should not win by itself');
};
const once = d => { let did; return s => { if (!did) for (const k in d) s.set(k, d[k]); did = true; }; };
// The compiled loops and the plain JavaScript they replace must stay the same model
const kernel = () => {
  const go = plain => { GlobeSim.plain = plain; const s = new GlobeSim(E, 2, {}); assert(!!s.fast === !plain, 'compiled loops did not load: ' + GlobeSim.why); s.step(); s.reset(0, { spin: -1, mount: 2, sea: 3 }); for (let i = 0; i < 480; i++) s.step(); return s; };
  const a = go(true), b = go(false); let worst = 0; for (const k of ['u', 'v', 'T', 'q', 'p', 'ts', 'rain', 'snow']) { let top = 0, gap = 0; for (let c = 0; c < a[k].length; c++) { top = Math.max(top, Math.abs(a[k][c])); gap = Math.max(gap, Math.abs(a[k][c] - b[k][c])); } worst = Math.max(worst, gap / (top || 1)); }
  say('largest difference after two days', worst.toExponential(1)); assert(worst < 1e-8);
};
const TESTS = {
  kernel,
  january: earth(0, REF.jan), july: earth(2, REF.jul),
  'spin backward': () => { const a = climate(0, {}, 18, 9), c = climate(0, { spin: -1 }, 18, 9), t = x => avg(x.u, 5, 25); say('northern trades, normal and backward', f(t(a)), f(t(c)), 'clockwise lows', f(a.cw) + '%', f(c.cw) + '%'); assert(t(a) < -1); assert(t(c) > 0.5); assert(c.cw > 70 && a.cw < 25); },
  'spin stopped': () => { const j = x => Math.max(...x.uj.slice(4, 44)), a = climate(0, {}, 20, 15), c = climate(0, { spin: 0 }, 20, 15); say('strongest average jet, normal and stopped', f(j(a)), f(j(c))); assert(j(c) < 0.65 * j(a)); assert(c.ok); },
  tilt: () => { const a = last(2, { tilt: 0 }), b = last(2, { tilt: 60 }), g = c => avg(c.temp, 0, 90) - avg(c.temp, -90, 0); say('north minus south, tilt 0 and 60:', f(g(a)), f(g(b))); assert(g(b) > g(a) + 4); },
  'sunlight and gas': () => { const a = last(3, { sun: 80 }, 10), b = last(3, { sun: 120 }, 10), c = last(3, { co2: 0.25 }, 10), d = last(3, { co2: 8 }, 10); say('sun 80/120:', f(a.mean), f(b.mean), ' gas 0.25x/8x:', f(c.mean), f(d.mean), ' ice', f(100 * avg(a.ice, -90, 90)), f(100 * avg(b.ice, -90, 90))); assert(b.mean > a.mean + 8); assert(d.mean > c.mean + 2); assert(avg(a.ice, -90, 90) > avg(b.ice, -90, 90)); },
  'sea temperature': () => { const a = last(2, { sea: -5 }), b = last(2, { sea: 8 }); say('planet rain', f(avg(a.rain, -90, 90)), f(avg(b.rain, -90, 90))); assert(avg(b.rain, -90, 90) > avg(a.rain, -90, 90) * 1.15); },
  mountains: () => { const wave = m => { const s = new GlobeSim(E, 0, { mount: m }); s.wild = false; let t = null, n = 0; for (let d = 0; d < 12; d++) { for (let i = 0; i < 240; i++) s.step(); if (d > 4) { const o = s.snapshot(); n++; t = t ? t.map((v, c) => v + o.v5[c]) : Array.from(o.v5); } } let q = 0, c = 0; for (let j = 32; j < 40; j++) for (let i = 0; i < NX; i++) { q += (t[j * NX + i] / n) ** 2; c++; } return Math.sqrt(q / c); }, a = wave(0), b = wave(2); say('standing north-south wind, flat and 2x:', f(a), f(b)); assert(b > a); },
  hurricanes: () => {
    const s = new GlobeSim(E, 2); s.wild = false; const life = {}, top = {}; for (const [a, b] of [[14, 310], [45, 320], [1, 200], [22, 278]]) s.addStorm(a / D, b / D, 30); const land = { was: 0, now: 99 };
    for (let h = 0; h < 40; h++) { for (let i = 0; i < 60; i++) s.step(); for (const m of s.storms) { life[m.id] = (h + 1) / 4; top[m.id] = Math.max(top[m.id] || 0, m.v); if (m.env.land) land.now = Math.min(land.now, m.v); } }
    say('days alive: warm sea', life[1], 'cold sea', life[2], 'equator', life[3], ' strongest', f(top[1]), f(top[2]), f(top[3]), 'over land fell to', f(land.now)); assert(top[1] > 45); assert(life[1] > 5); assert(!(life[2] > 3)); assert(!(top[3] > 34)); assert(land.now < 30);
  },
  brushes: () => { const s = new GlobeSim(E, 0), at = (o, k) => o[k][30 * NX + 60]; s.wild = false; const y = lat(30) / D, x = 60.5 * 2 * Math.PI / NX, a = s.snapshot(); s.paint(y, x, 'warm', 1); const b = s.snapshot(); s.paint(y, x, 'dry', 1); const c = s.snapshot(); s.paint(y, x, 'push', 1, 1100, 15, 0); const d = s.snapshot(); assert(at(b, 'temp') > at(a, 'temp') + 3); assert(at(c, 'q') < at(b, 'q') * 0.6); assert(at(d, 'u') > at(c, 'u') + 8); for (let i = 0; i < 480; i++) s.step(); assert(s.ok()); },
  'win swirl': wins('swirl', once({ spin: -1 }), 8), 'win jet': wins('jet', once({ spin: 0.4 }), 10), 'win rain': wins('rain', once({ doy: 200, tilt: 60 }), 20), 'win seasons': wins('seasons', once({ tilt: 0 }), 14), 'win ice': wins('ice', once({ sun: 88, co2: 0.25 }), 12),
  'win cane': wins('cane', (() => { let did; return (s, t) => { if (t < 0.2) s.set('sea', 3); if (t > 3 && !did) { did = 1; s.addStorm(14 / D, 140 / D, 28); } }; })(), 12),
  'win steer': wins('steer', (s, t) => { const m = s.storms[0]; if (m && t < 5) for (let n = 0; n < 2; n++) s.paint(m.lat, m.lon, 'push', 0.3, 1100, 4, 0); }, 11)
};
const LONG = { 'backward': [0, { spin: -2 }], 'spin 4': [0, { spin: 4 }], 'spin 0': [0, { spin: 0 }], 'tilt 0': [2, { tilt: 0 }], 'tilt 90': [2, { tilt: 90 }], 'sun 80': [3, { sun: 80 }], 'sun 120': [2, { sun: 120 }], 'gas quarter': [0, { co2: 0.25 }], 'gas 8x': [2, { co2: 8 }], 'sea -5': [1, { sea: -5 }], 'sea +8': [2, { sea: 8 }], 'mountains 0': [0, { mount: 0 }], 'mountains 2': [0, { mount: 2 }], 'hot fast': [2, { spin: 4, sun: 120, co2: 8, sea: 8, mount: 2 }], 'hot stopped tilted': [2, { spin: 0, sun: 120, co2: 8, sea: 8, tilt: 90 }], 'cold backward tilted': [0, { spin: -2, sun: 80, co2: 0.25, sea: -5, tilt: 90, mount: 2 }] };
const long = k => { const [st, d] = LONG[k], s = new GlobeSim(E, st, d), m0 = s.mass(); let top = 0; for (let n = 1; n <= 60; n++) { for (let i = 0; i < 240; i++) s.step(); assert(s.ok(), 'failed on day ' + n); if (n % 5 === 0) { const o = s.snapshot(); for (let c = 0; c < o.uj.length; c++) top = Math.max(top, Math.hypot(o.uj[c], o.vj[c])); } } const dm = Math.abs(s.mass() / m0 - 1); say('mean', f(s.snapshot().mean), 'top wind', f(top), 'air mass change', dm.toExponential(1)); assert(dm < 1e-3); };
const arg = process.argv[2];
if (TESTS[arg]) TESTS[arg](); else if (LONG[arg]) long(arg);
else { // run every check in its own process, a few at a time
  const names = Object.keys(arg === 'long' ? LONG : TESTS), t0 = Date.now(); let bad = 0, busy = 0; if (arg && arg !== 'long') { console.log('Unknown check. Use one of:', [...Object.keys(TESTS), ...Object.keys(LONG), 'long'].join(', ')); process.exit(1); }
  const next = () => { while (busy < Math.max(1, os.cpus().length) && names.length) { const n = names.shift(); busy++; let out = ''; const p = spawn(process.execPath, [__filename, n]); p.stdout.on('data', d => out += d); p.stderr.on('data', d => out += d); p.on('close', c => { busy--; if (c) bad++; console.log((c ? 'FAIL ' : 'ok   ') + n + '\n' + out.trimEnd().split('\n').slice(0, c ? 14 : 4).join('\n')); if (!names.length && !busy) { console.log(bad ? bad + ' failed' : 'All passed', 'in', Math.round((Date.now() - t0) / 1000) + ' s'); process.exit(bad ? 1 : 0); } next(); }); } }; next();
}
