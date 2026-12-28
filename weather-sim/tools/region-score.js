/* Runs past events and scores them against stations.  node tools/region-score.js [event ...] [tune.name=value ...] [plain] */
'use strict';
const path = require('path'), { spawn } = require('child_process'), RegionSim = require('../region-sim.js'); try { require('../region-kernel.js'); } catch { }
const REGION = require('../regions/california.js'), REF = require('./california-reference.json');
const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
const stat = p => { if (p.length < 5) return null; const x = p.map(q => q[0]), y = p.map(q => q[1]), mx = mean(x), my = mean(y); let a = 0, b = 0, c = 0, e = 0, ab = 0; p.forEach(([u, v]) => { a += (u - mx) * (v - my); b += (u - mx) ** 2; c += (v - my) ** 2; e += (u - v) ** 2; ab += Math.abs(u - v); }); return { n: p.length, sim: +mx.toFixed(1), real: +my.toFixed(1), mae: +(ab / p.length).toFixed(2), rmse: +Math.sqrt(e / p.length).toFixed(2), r: +(a / Math.sqrt(b * c)).toFixed(2) }; };
function run(id, tune = {}) {
  Object.assign(RegionSim.TUNE, tune); const ev = require(`../regions/california-${id}.js`), s = new RegionSim(REGION, new RegionSim.Outer(ev, REGION)), { NX, NY, N } = s, H = ev.hours, per = 3600 / RegionSim.DT;
  const at = q => { const x = (q.lon - REGION.west) / REGION.dlon - 0.5, y = (q.lat - REGION.south) / REGION.dlat - 0.5, a = x | 0, b = y | 0, p = x - a, r = y - b, c = b * NX + a; return f => (f[c] * (1 - p) + f[c + 1] * p) * (1 - r) + (f[c + NX] * (1 - p) + f[c + NX + 1] * p) * r; };
  const st = REF.stations.map(q => ({ ...q, get: at(q), c: Math.round((q.lat - REGION.south) / REGION.dlat - 0.5) * NX + Math.round((q.lon - REGION.west) / REGION.dlon - 0.5), h: [] })), t0 = Date.now(); let gust = 0;
  for (let h = 0; h <= H; h++) {
    if (h) for (let n = 0; n < per; n++) s.step(); if (!s.ok()) { console.log('unstable at hour', h); return null; }
    if (h) for (const q of st) q.h.push([q.get(s.rain), s.t2[q.c] - 273.15 + 0.0065 * (s.zs[q.c] - q.elev), s.w10[q.c], s.q2[q.c], s.p[q.c]]); else for (const q of st) q.h.push([0, NaN, NaN, NaN, NaN]);
    for (let c = 0; c < s.u.length; c += 3) gust = Math.max(gust, Math.abs(s.u[c]));
  }
  const secs = (Date.now() - t0) / 1000 / H, P = { rain: [], normal: [], era5: [], high: [], low: [], wind: [], dew: [] }, start = Date.parse(ev.start + ':00Z');
  for (const q of st) {
    const days = q.obs[id].filter(r => r[2] !== null).map(r => { const end = (Date.parse(`${r[0].slice(0, 4)}-${r[0].slice(4, 6)}-${r[0].slice(6)}T00:00Z`) + (r[1] - REGION.utc) * 36e5 - start) / 36e5; return { r, a: end - 24, b: end }; }).filter(d => d.a >= 0 && d.b <= H);
    if (days.length >= 2) { const m = +id.slice(5) - 1, sim = days.reduce((x, d) => x + q.h[d.b][0] - q.h[d.a][0], 0), real = days.reduce((x, d) => x + d.r[2], 0); P.rain.push([sim, real]); if (q.rain[m] !== null) P.normal.push([q.rain[m] * days.length, real]); P.era5.push([q.get(REF.era5rain[id]) * days.length * 24 / H, real]); }
    for (const r of q.obs[id]) { const e = (Date.parse(`${r[0].slice(0, 4)}-${r[0].slice(4, 6)}-${r[0].slice(6)}T00:00Z`) + (24 - REGION.utc) * 36e5 - start) / 36e5; if (r[1] !== 24 || e - 24 < 6 || e > H) continue; const w = q.h.slice(e - 23, e + 1), avg = k => mean(w.map(x => x[k])); if (r[3] !== null) P.high.push([Math.max(...w.map(x => x[1])), r[3]]); if (r[4] !== null) P.low.push([Math.min(...w.map(x => x[1])), r[4]]); if (r[5] !== null) P.wind.push([avg(2), r[5]]); if (r[6] !== null) { const qv = avg(3), e2 = qv * avg(4) / (0.622 + 0.378 * qv), l = Math.log(e2 / 610.94); P.dew.push([243.04 * l / (17.625 - l), r[6]]); } }
  }
  return { id, secs: +secs.toFixed(2), top: +gust.toFixed(0), ...Object.fromEntries(Object.entries(P).map(([k, v]) => [k, stat(v)])), sim: s };
}
module.exports = { run, stat, REGION, REF };
if (require.main === module) {
  const args = process.argv.slice(2), tune = Object.fromEntries(args.filter(a => a.includes('=')).map(a => { const [k, v] = a.split('='); return [k, +v]; })), ids = args.filter(a => /^\d{4}-/.test(a)); if (args.includes('plain')) RegionSim.plain = true;
  if (ids.length === 1) { const o = run(ids[0], tune); if (!o) process.exit(1); console.log(`${o.id}  ${o.secs} s per simulated hour, top wind ${o.top} m/s`); for (const k of ['rain', 'normal', 'era5', 'high', 'low', 'wind', 'dew']) if (o[k]) console.log('  ', k.padEnd(7), JSON.stringify(o[k])); }
  else { const list = ids.length ? ids : REGION.events.map(e => e.id); let n = 0; const next = () => { const id = list[n++]; if (!id) return; let t = ''; const p = spawn(process.execPath, [__filename, id, ...args.filter(a => !ids.includes(a))]); p.stdout.on('data', d => t += d); p.stderr.on('data', d => t += d); p.on('close', () => { console.log(t.trimEnd()); next(); }); }; for (let i = 0; i < 4; i++) next(); }
}
