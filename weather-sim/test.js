/* node test.js            run every check, spread over the CPU cores
   node test.js <name>     run one check */
'use strict';
const Sim = require('./sim.js'), { MISSIONS } = require('./missions.js');
const { NX, NZ } = Sim, assert = require('assert');

const ANSWERS = { // dial settings a player could reasonably reach
  cloud: { humidity: 70, sun: 80 },
  breeze: { sun: 90, sea: 14 },
  fog: { wind: 0, humidity: 90 },
  shadow: { wind: 13, humidity: 85 },
  snow: { air: 0, humidity: 90, sea: 11, wind: 6 },
  storm: { lapse: 7.8, humidity: 75, sun: 90 }
};
function play(m, answer) {
  const s = new Sim(m.start, m.hour); Object.assign(s.dials, answer);
  let held = 0, best = 0;
  for (let n = 1; n <= m.par * 360; n++) {
    s.step(); const v = m.measure(s); best = Math.max(best, v);
    held = v >= m.target ? held + 10 : 0;
    if (held > m.hold * 3600) return { won: true, hours: n / 360, best };
  }
  return { won: false, best };
}
const checks = {};
for (const m of MISSIONS) {
  checks[m.id + ':solved'] = () => { const r = play(m, ANSWERS[m.id]); assert(r.won, 'not solved within par, best ' + r.best.toFixed(2)); return r.hours.toFixed(1) + ' h of ' + m.par; };
  checks[m.id + ':untouched'] = () => { const r = play(m, {}); assert(!r.won, 'wins with no action after ' + r.hours); return 'best ' + r.best.toFixed(2) + ' of ' + m.target; };
}
checks['extremes:stable'] = () => {
  let out = [];
  for (const d of [{ sun: 100, air: 35, lapse: 8.5, humidity: 95, sea: 30, wind: 20, shear: 30 }, { sun: 0, air: -15, lapse: 4, humidity: 10, sea: 0, wind: -20, shear: 30 }]) {
    const s = new Sim(d, 9); let w = 0;
    for (let n = 0; n < 1500; n++) { s.step(); if (n % 200 === 0) s.paint(80, 6, ['warm', 'cool', 'moisten', 'dry', 'gust'][n / 200 % 5], 3, 3, 10, 10); }
    for (const f of ['u', 'w', 'th', 'qv', 'qc', 'qr', 'p', 'ts', 'rain']) for (const v of s[f]) assert(Number.isFinite(v), f);
    for (const v of s.w) w = Math.max(w, Math.abs(v));
    assert(s.divergence() < 2e-3); assert(w < 44, 'updraught at the safety limit'); out.push(w.toFixed(0) + ' m/s');
  }
  return out.join(', ');
};
checks['physics:basics'] = () => {
  const s = new Sim({ sun: 0, wind: 0, shear: 0, humidity: 10 }, 0);
  s.paint(75, 8, 'warm', 1, 2); for (let n = 0; n < 6; n++) s.step();
  assert(s.probe(75, 8).w > 0.2, 'warm air rises');
  assert(s.probe(75, 2).dpress < 0, 'pressure falls under warm air');
  const c = new Sim({ sun: 0, wind: 0, shear: 0, humidity: 10 }, 0);
  c.paint(75, 8, 'cool', 1, 2); for (let n = 0; n < 6; n++) c.step();
  assert(c.probe(75, 8).w < -0.2, 'cool air sinks');
  const m = new Sim({}, 12); for (let n = 0; n < 60; n++) { m.paint(75, 14, 'moisten', 1 / 60, 2.6); m.step(); }
  assert(m.probe(75, 14).cloud > 0.1, 'a second of the moisten brush makes cloud');
  const p = s.probe(20, 0); assert(p.dew <= p.T && p.p > 980 && p.p < 1020);
  return 'ok';
};
const name = process.argv[2];
if (name) { try { console.log('pass', name, checks[name]()); } catch (e) { console.log('FAIL', name, e.message); process.exitCode = 1; } }
else {
  const { execFile } = require('child_process'), q = Object.keys(checks), cores = require('os').cpus().length;
  const next = () => { const n = q.shift(); if (n) execFile(process.execPath, [__filename, n], (e, out) => { process.stdout.write(out); if (e) process.exitCode = 1; next(); }); };
  for (let i = 0; i < cores; i++) next();
}
