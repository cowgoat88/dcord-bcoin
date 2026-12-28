/* Checks the rainy season as a whole, not only chosen storms: 40 three-day runs spread over October to April of 2010-2020, scored against stations.
   node tools/region-climate.js <cache folder used by build-region.js>     prints the table in the README (about 20 minutes on 4 cores)
   Weather: ERA5 at 1 degree through WeatherBench 2, the same spacing the live start uses. Downloads several GB the first time; each file is cropped and deleted. */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), { spawn } = require('child_process'), { reader } = require('./era5.js'), Sim = require('../region-sim.js'); require('../region-kernel.js');
const R = require('../regions/california.js'), REF = require('./california-reference.json'), [cache, only] = process.argv.slice(2), HOURS = 72, G = 9.80665;
const STARTS = []; for (let y = 2010; y < 2020; y++) [[9, 5], [10, 25], [0, 15], [2, 5]].forEach(([m, d], n) => STARTS.push(Date.UTC(n > 1 ? y + 1 : y, m, d + (y - 2010) * 4 + (n & 1), 12))); // midday UTC is 4 AM Pacific
const PL = [50, 100, 150, 200, 250, 300, 400, 500, 600, 700, 850, 925, 1000], KEEP = PL.slice(1), ZL = [1000, 925, 850, 700, 600, 500];
const W = Math.floor(R.west) - 1, S = Math.floor(R.south) - 1, nx = Math.ceil(R.west + R.NX * R.dlon) + 2 - W, ny = Math.ceil(R.south + R.NY * R.dlat) + 2 - S;
async function event(t0) {
  const file = path.join(cache, `sample_${R.id}_${new Date(t0).toISOString().slice(0, 10)}.json`); if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file));
  const set = reader(cache, '1959-2023_01_10-6h-360x181_equiangular_with_poles_conservative.zarr/'), first = (t0 - Date.parse('1959-01-01T00:00Z')) / 216e5, want = {}, drop = new Set();
  const lat0 = await set.get('latitude/0'), south = new Float64Array(lat0.buffer, lat0.byteOffset, 181)[0] < 0; // stored longitude first
  const at = async (name, n, deep) => { const t = first + n, key = `${name}/${t >> 2}.0.0${deep ? '.0' : ''}`; drop.add(key); const a = await (want[key] ||= set.get(key)), L = deep ? 13 : 1, o = []; for (let k = 0; k < L; k++) { const f = new Array(nx * ny); for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const la = S + j, v = a[(((t & 3) * L + k) * 360 + (W + i + 360) % 360) * 181 + (south ? la + 90 : 90 - la)]; f[j * nx + i] = v === v ? +v.toPrecision(6) : null; } o.push(f); } return deep ? o : o[0]; };
  const times = []; for (let n = 0; n <= HOURS / 6; n++) { const [u, v, T, q, z] = await Promise.all(['u_component_of_wind', 'v_component_of_wind', 'temperature', 'specific_humidity', 'geopotential'].map(x => at(x, n, true))); times.push({ u: u.slice(1), v: v.slice(1), T: T.slice(1), q: q.slice(1), z: ZL.map(p => z[PL.indexOf(p)].map(x => x / G)) }); }
  const fill = f => { f = f.slice(); for (let n = 0; n < 60 && f.includes(null); n++) { const o = f.slice(); f.forEach((v, c) => { if (v !== null) return; const i = c % nx, l = [i && f[c - 1], i < nx - 1 && f[c + 1], f[c - nx], f[c + nx]].filter(x => typeof x === 'number'); if (l.length) o[c] = l.reduce((a, b) => a + b) / l.length; }); f = o; } return f; };
  const grid = f => Array.from({ length: R.NX * R.NY }, (_, c) => { const x = R.west + (c % R.NX + 0.5) * R.dlon - W, y = R.south + ((c / R.NX | 0) + 0.5) * R.dlat - S, a = x | 0, b = y | 0, p = x - a, q = y - b, d = b * nx + a; return +((f[d] * (1 - p) + f[d + 1] * p) * (1 - q) + (f[d + nx] * (1 - p) + f[d + nx + 1] * p) * q).toPrecision(5); });
  const [sst, ground, soil, snow] = await Promise.all(['sea_surface_temperature', '2m_temperature', 'volumetric_soil_water_layer_1', 'snow_depth'].map(async n => grid(fill(await at(n, 0)))));
  const o = { id: 'sample', name: 'Sample', start: new Date(t0).toISOString().slice(0, 13), hours: HOURS, levels: KEEP, zlevels: ZL, west: W, south: S, d: 1, nx, ny, rim: 0, every: 6, times, sst, ground, soil, snow };
  fs.writeFileSync(file, JSON.stringify(o)); for (const k of drop) fs.unlinkSync(set.file(k)); return o;
}
async function sample(t0) { // station days as [station, simulated, measured]
  const ev = await event(t0), s = new Sim(R, new Sim.Outer(ev, R)), hourly = [], out = [], st = REF.stations.map(q => { const x = (q.lon - R.west) / R.dlon - 0.5, y = (q.lat - R.south) / R.dlat - 0.5, a = x | 0, b = y | 0, p = x - a, r = y - b, c = b * R.NX + a; return f => (f[c] * (1 - p) + f[c + 1] * p) * (1 - r) + (f[c + R.NX] * (1 - p) + f[c + R.NX + 1] * p) * r; });
  hourly.push(st.map(() => 0)); for (let h = 1; h <= HOURS; h++) { for (let n = 0; n < 3600 / Sim.DT; n++) s.step(); hourly.push(st.map(g => g(s.rain))); } if (!s.ok()) throw Error('unstable');
  REF.stations.forEach((q, n) => { const rec = {}; for (const l of fs.readFileSync(path.join(cache, q.id + '.csv'), 'utf8').split('\n')) { const [, d, e, v, , bad, , t] = l.split(','); if (e === 'PRCP' && !bad && d >= '2010') rec[d] = [v * 0.1, t && t.trim() && t.trim() !== '2400' ? +t.trim().slice(0, 2) : 24]; }
    for (let d = 0; d <= 4; d++) { const ms = Math.floor(t0 / 864e5) * 864e5 + d * 864e5, r = rec[new Date(ms).toISOString().slice(0, 10).replace(/-/g, '')]; if (!r) continue; const b = (ms + (r[1] - R.utc) * 36e5 - t0) / 36e5; if (b - 24 < 0 || b > HOURS) continue; out.push([n, +(hourly[b][n] - hourly[b - 24][n]).toFixed(2), +r[0].toFixed(1)]); } });
  return out;
}
if (only) sample(+only).then(o => process.stdout.write(JSON.stringify(o)), e => { console.error(e); process.exit(1); });
else {
  const all = {}, todo = STARTS.slice(); let busy = 0, bad = 0;
  const next = () => { while (busy < Math.min(4, os.cpus().length) && todo.length) { const t = todo.shift(); busy++; let s = ''; const p = spawn(process.execPath, [__filename, cache, t]); p.stdout.on('data', d => s += d); p.stderr.pipe(process.stderr); p.on('close', c => { busy--; if (c) bad++; else all[t] = JSON.parse(s); const m = k => (c ? NaN : all[t].reduce((a, r) => a + r[k], 0) / all[t].length).toFixed(1); console.log(new Date(t).toISOString().slice(0, 10), 'mm a day: simulated', m(1), 'measured', m(2)); next(); }); } if (!busy && !todo.length) done(); };
  const done = () => {
    const rows = Object.values(all).flat(), mean = (l, f) => l.reduce((a, r) => a + f(r), 0) / l.length, line = (name, l) => l.length && console.log(name.padEnd(26), `${l.length} station days, mm a day ${mean(l, r => r[1]).toFixed(2)} simulated ${mean(l, r => r[2]).toFixed(2)} measured; wet days ${(100 * mean(l, r => r[1] >= 1)).toFixed(0)}% and ${(100 * mean(l, r => r[2] >= 1)).toFixed(0)}%; over 25 mm ${(100 * mean(l, r => r[1] >= 25)).toFixed(1)}% and ${(100 * mean(l, r => r[2] >= 25)).toFixed(1)}%`);
    line('All', rows); line('2015 on, never tuned on', Object.entries(all).filter(([t]) => +t >= Date.UTC(2015, 0, 28)).flatMap(x => x[1])); [['October', 9, 9], ['November to December', 10, 11], ['January to February', 0, 1], ['March to April', 2, 3]].forEach(([n, a, b]) => line(n, Object.entries(all).filter(([t]) => { const m = new Date(+t).getUTCMonth(); return m >= a && m <= b; }).flatMap(x => x[1])));
    const q = r => REF.stations[r[0]]; line('Below 300 m', rows.filter(r => q(r).elev < 300)); line('300 to 1500 m', rows.filter(r => q(r).elev >= 300 && q(r).elev < 1500)); line('Above 1500 m', rows.filter(r => q(r).elev >= 1500));
    line('East of 118 W, desert', rows.filter(r => q(r).lon > -118)); if (bad) { console.log(bad, 'samples failed'); process.exit(1); }
  }; next();
}
