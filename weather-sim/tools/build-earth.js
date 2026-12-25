/* Packs real Earth data into ../earth.js for the globe. Not needed to play.
   node tools/build-earth.js <cache folder> <land-50m.json from npm world-atlas@2.0.2>
   Weather, sea, ice, soil and terrain: ERA5 through WeatherBench 2 (Google Cloud public data).
   Contains modified Copernicus Climate Change Service information. Coastline: Natural Earth, public domain. */
'use strict';
const fs = require('fs'), path = require('path'), { execFile } = require('child_process');
const [cache, atlas] = process.argv.slice(2);
const URL0 = 'https://storage.googleapis.com/weatherbench2/datasets/era5/1959-2023_01_10-6h-240x121_equiangular_with_poles_conservative.zarr/';
const NX = 96, NY = 48, L = 9, SIG = [0, 0.06, 0.15, 0.25, 0.37, 0.51, 0.66, 0.80, 0.92, 1];
const PL = [50, 100, 150, 200, 250, 300, 400, 500, 600, 700, 850, 925, 1000], G = 9.80665, RD = 287;

// ---------- Zarr chunks: Blosc container, LZ4 blocks, byte shuffle ----------
function lz4(s, i, e, out, o) {
  while (i < e) {
    const t = s[i++]; let n = t >> 4, b;
    if (n === 15) do { b = s[i++]; n += b; } while (b === 255);
    for (let k = 0; k < n; k++) out[o++] = s[i++];
    if (i >= e) break;
    const f = s[i] | s[i + 1] << 8; i += 2; let m = t & 15;
    if (m === 15) do { b = s[i++]; m += b; } while (b === 255);
    for (m += 4; m > 0; m--) { out[o] = out[o - f]; o++; }
  }
}
function blosc(s) {
  const fl = s[2], ts = s[3], nb = s.readUInt32LE(4), bs = s.readUInt32LE(8), out = Buffer.alloc(nb);
  if (fl & 2) { s.copy(out, 0, 16); return out; }
  for (let b = 0; b * bs < nb; b++) {
    let i = s.readInt32LE(16 + 4 * b); const len = Math.min(bs, nb - b * bs);
    const split = !(fl & 16) && len === bs && ts <= 16 && bs / ts >= 128 ? ts : 1, ne = len / split, tmp = Buffer.alloc(len);
    for (let q = 0; q < split; q++) { const c = s.readInt32LE(i); i += 4; if (c === ne) s.copy(tmp, q * ne, i, i + c); else lz4(s, i, i + c, tmp, q * ne); i += c; }
    if (fl & 1) { const n = len / ts | 0; for (let j = 0; j < ts; j++) for (let k = 0; k < n; k++) out[b * bs + k * ts + j] = tmp[j * n + k]; } else tmp.copy(out, b * bs);
  }
  return out;
}
let busy = 0; const waiting = [];
async function get(key) {
  const file = path.join(cache, key.replace(/\//g, '_'));
  if (!fs.existsSync(file)) {
    if (busy >= 8) await new Promise(r => waiting.push(r)); busy++;
    await new Promise((ok, no) => execFile('curl', ['-sSf', '-m', '90', '--retry', '3', '-o', file + '.part', URL0 + key], e => e ? no(e) : ok()));
    fs.renameSync(file + '.part', file); busy--; if (waiting.length) waiting.shift()();
  }
  const b = blosc(fs.readFileSync(file)); return new Float32Array(b.buffer, b.byteOffset, b.length / 4);
}
const chunkOf = day => Math.floor((Date.parse(day + 'T00:00Z') - Date.parse('1959-01-01T00:00Z')) / 36e5 / 6 / 8);
let south = true; // latitude order in the files, set at start

// Mean over a target cell, sampled bilinearly from the 1.5 degree grid. off: offset of the 2D field in the array
function regrid(a, off, nx = NX, ny = NY, m = 4) {
  const out = new Float64Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    let s = 0, w = 0;
    for (let q = 0; q < m; q++) for (let p = 0; p < m; p++) {
      const y = (j + (q + 0.5) / m) / ny * 120, x = (i + (p + 0.5) / m) / nx * 240, y0 = Math.min(119, y | 0), x0 = x | 0, c = Math.cos((y / 120 - 0.5) * Math.PI);
      for (const [dx, dy, ww] of [[0, 0, (1 - x + x0) * (1 - y + y0)], [1, 0, (x - x0) * (1 - y + y0)], [0, 1, (1 - x + x0) * (y - y0)], [1, 1, (x - x0) * (y - y0)]]) {
        const yy = south ? y0 + dy : 120 - y0 - dy, v = a[off + ((x0 + dx) % 240) * 121 + yy];
        if (v === v) { s += v * ww * c; w += ww * c; }
      }
    }
    out[j * nx + i] = w > 1e-6 ? s / w : NaN;
  }
  return out;
}
const meanT = (a, n) => { const o = new Float32Array(n); for (let t = 0; t < 8; t++) for (let i = 0; i < n; i++) o[i] += a[t * n + i] / 8; return o; };
function fill(f) { // spread sea values over land so interpolation near coasts stays sane
  for (let n = 0; n < 200; n++) {
    const o = f.slice(); let left = 0;
    for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) if (!(f[j * NX + i] === f[j * NX + i])) {
      let s = 0, w = 0; for (const [a, b] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) { const y = j + b; if (y < 0 || y >= NY) continue; const v = f[y * NX + (i + a + NX) % NX]; if (v === v) { s += v; w++; } }
      if (w) o[j * NX + i] = s / w; else left++;
    }
    f = o; if (!left) break;
  }
  return f;
}
const pack = (a, T, scale, off = 0) => { const lim = { Int8Array: [-127, 127], Uint8Array: [0, 255], Int16Array: [-32767, 32767] }[T.name], o = T.from(a, v => Math.max(lim[0], Math.min(lim[1], Math.round((v - off) / scale)))); return { t: T.name, s: scale, o: off, d: Buffer.from(o.buffer).toString('base64') }; };

// Natural Earth land polygons to a 1-bit 1024 x 512 mask
function coast(file, W = 1024, H = 512) {
  const topo = JSON.parse(fs.readFileSync(file)), { scale, translate } = topo.transform, bits = new Uint8Array(W * H / 8);
  const arcs = topo.arcs.map(a => { let x = 0, y = 0; return a.map(([dx, dy]) => [(x += dx) * scale[0] + translate[0], (y += dy) * scale[1] + translate[1]]); });
  const ring = r => { const pts = []; for (const i of r) { const a = i < 0 ? arcs[~i].slice().reverse() : arcs[i]; pts.push(...(pts.length ? a.slice(1) : a)); } return pts; };
  const geoms = topo.objects.land.geometries || [topo.objects.land];
  for (const g of geoms) for (const poly of g.type === 'Polygon' ? [g.arcs] : g.arcs) for (const r of poly) {
    // Rings may cross the date line, so longitudes run on past 180. A ring that circles the pole is closed through it.
    const p = ring(r).map(q => q.slice()), cross = Array.from({ length: H }, () => []);
    for (let n = 1; n < p.length; n++) p[n][0] += 360 * Math.round((p[n - 1][0] - p[n][0]) / 360);
    const end = p[p.length - 1]; if (Math.abs(end[0] - p[0][0]) > 180) p.push([end[0], -91], [p[0][0], -91], p[0]);
    for (let n = 0; n + 1 < p.length; n++) {
      const [x0, y0] = p[n], [x1, y1] = p[n + 1]; if (y0 === y1) continue;
      for (let j = Math.max(0, Math.floor((Math.min(y0, y1) + 90) / 180 * H - 1)); j < Math.min(H, (Math.max(y0, y1) + 90) / 180 * H + 1); j++) {
        const y = (j + 0.5) / H * 180 - 90; if ((y0 <= y) !== (y1 <= y)) cross[j].push(x0 + (y - y0) / (y1 - y0) * (x1 - x0));
      }
    }
    cross.forEach((c, j) => { c.sort((a, b) => a - b); for (let n = 0; n + 1 < c.length; n += 2) for (let i = Math.ceil(c[n] / 360 * W - 0.5); (i + 0.5) * 360 / W < c[n + 1]; i++) { const k = j * W + ((i % W) + W) % W; bits[k >> 3] ^= 1 << (k & 7); } });
  }
  return bits;
}

(async () => {
  fs.mkdirSync(cache, { recursive: true });
  const latFile = path.join(cache, 'lat');
  await new Promise((ok, no) => execFile('curl', ['-sSf', '-m', '30', '-o', latFile, URL0 + 'latitude/0'], e => e ? no(e) : ok()));
  south = blosc(fs.readFileSync(latFile)).readDoubleLE(0) < 0;
  const E = { NX, NY, L, SIG, credit: 'ERA5 via WeatherBench 2: contains modified Copernicus Climate Change Service information. Coastline: Natural Earth.' };
  const S = 240 * 121;

  // ---------- geography ----------
  const st = async n => get(n + '/0.0'), zsF = await st('geopotential_at_surface'), lsm = await st('land_sea_mask'), lo = await st('low_vegetation_cover'), hi = await st('high_vegetation_cover');
  const land = regrid(lsm, 0), veg = regrid(Float32Array.from(lo, (v, i) => Math.min(1, v * 0.8 + hi[i])), 0);
  let zs = regrid(zsF, 0).map(v => Math.max(0, v / G));
  for (let n = 0; n < 2; n++) { const o = zs.slice(); for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) { const a = j * NX, u = Math.min(NY - 1, j + 1) * NX, d = Math.max(0, j - 1) * NX; o[a + i] = 0.5 * zs[a + i] + 0.125 * (zs[a + (i + 1) % NX] + zs[a + (i + NX - 1) % NX] + zs[u + i] + zs[d + i]); } zs = o; }
  for (let j of [0, 1, NY - 2, NY - 1]) { let m = 0; for (let i = 0; i < NX; i++) m += zs[j * NX + i] / NX; const f = j === 0 || j === NY - 1 ? 1 : 0.5; for (let i = 0; i < NX; i++) zs[j * NX + i] += f * (m - zs[j * NX + i]); }
  E.land = pack(land, Uint8Array, 1 / 255); E.veg = pack(veg, Uint8Array, 1 / 255); E.zs = pack(zs, Int16Array, 0.25);
  E.fine = { W: 256, H: 128, height: pack(regrid(zsF, 0, 256, 128, 2).map(v => Math.max(0, v / G)), Uint8Array, 25), veg: pack(regrid(Float32Array.from(lo, (v, i) => Math.min(1, v * 0.7 + hi[i])), 0, 256, 128, 2), Uint8Array, 1 / 255) };
  E.coast = { W: 1024, H: 512, d: Buffer.from(coast(atlas)).toString('base64') };

  // ---------- sea by month (2019) ----------
  const months = await Promise.all(Array.from({ length: 12 }, async (_, m) => {
    const c = chunkOf(`2019-${String(m + 1).padStart(2, '0')}-15`) + '.0.0', [t, i] = await Promise.all([get('sea_surface_temperature/' + c), get('sea_ice_cover/' + c)]);
    return [fill(regrid(t, 0)), fill(regrid(i, 0))];
  }));
  const join = l => { const o = new Float64Array(l.length * l[0].length); l.forEach((a, n) => o.set(a, n * a.length)); return o; };
  E.sst = pack(join(months.map(m => m[0])), Int16Array, 0.01, 273.15); E.ice = pack(join(months.map(m => m[1])), Uint8Array, 1 / 255);

  // ---------- one real day per season ----------
  E.states = await Promise.all([['Real day, 15 January 2020', '2020-01-15', 15], ['Real day, 15 April 2020', '2020-04-15', 105], ['Real day, 15 July 2020', '2020-07-15', 196], ['Real day, 15 October 2020', '2020-10-15', 288]].map(async ([name, day, doy]) => {
    const c = chunkOf(day), [u, v, t, q, ps, sk, soil, snow] = await Promise.all([...['u_component_of_wind', 'v_component_of_wind', 'temperature', 'specific_humidity'].map(n => get(`${n}/${c}.0.0.0`)), ...['surface_pressure', '2m_temperature', 'volumetric_soil_water_layer_1', 'snow_depth'].map(n => get(`${n}/${c}.0.0`))]);
    const lev = a => PL.map((_, l) => regrid(a, l * S)), U = lev(u), V = lev(v), T = lev(t), Q = lev(q), z0 = regrid(zsF, 0), p0 = regrid(ps, 0), t2 = regrid(sk, 0), N = NX * NY;
    const P = new Float64Array(N), out = [0, 1, 2, 3].map(() => new Float64Array(N * L));
    for (let c = 0; c < N; c++) {
      P[c] = p0[c] * Math.exp((z0[c] - zs[c] * G) / (RD * (t2[c] + 1))); // same air column over the smoothed terrain
      for (let k = 0; k < L; k++) {
        const p = P[c] / 100 * (SIG[k] + SIG[k + 1]) / 2; let a = 0; while (a < 11 && PL[a + 1] < p) a++;
        const f = Math.max(0, Math.min(1.3, Math.log(p / PL[a]) / Math.log(PL[a + 1] / PL[a])));
        [U, V, T, Q].forEach((F, n) => out[n][k * N + c] = Math.max(n === 3 ? 1e-6 : -1e9, F[a][c] * (1 - f) + F[a + 1][c] * f));
      }
    }
    return { name, doy, u: pack(out[0], Int8Array, 0.7), v: pack(out[1], Int8Array, 0.7), T: pack(out[2], Int16Array, 0.01, 250), q: pack(out[3], Int16Array, 1e-6), ps: pack(P, Int16Array, 2, 75000), ts: pack(t2, Int16Array, 0.01, 273.15), soil: pack(regrid(soil, 0), Uint8Array, 1 / 400), snow: pack(regrid(snow, 0), Uint8Array, 1 / 1000) };
  }));
  fs.writeFileSync(path.join(__dirname, '../earth.js'), '/* Generated by tools/build-earth.js. ' + E.credit + ' */\n(typeof self !== "undefined" ? self : globalThis).EARTH = ' + JSON.stringify(E, null, 1) + ';\nif (typeof module !== "undefined") module.exports = globalThis.EARTH || self.EARTH;\n');

  // ---------- averages the tests compare against ----------
  const ref = {};
  for (const [name, mo] of [['jan', '01'], ['jul', '07']]) {
    const acc = {}, days = []; for (const y of [2017, 2018, 2019, 2020]) for (const d of ['08', '22']) days.push(`${y}-${mo}-${d}`);
    await Promise.all(days.map(async day => {
      const c = chunkOf(day), [u, us, sl, t2, pr, tc] = await Promise.all([get(`u_component_of_wind/${c}.0.0.0`), ...['10m_u_component_of_wind', 'mean_sea_level_pressure', '2m_temperature', 'total_precipitation_24hr', 'total_cloud_cover'].map(n => get(`${n}/${c}.0.0`))]);
      for (const [k, f] of [['u200', regrid(u, 3 * S)], ['u10', regrid(us, 0)], ['slp', regrid(sl, 0)], ['t2', regrid(t2, 0)], ['rain', regrid(pr, 0)], ['cloud', regrid(tc, 0)]]) { const a = acc[k] ||= new Float64Array(NY); for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) a[j] += f[j * NX + i] / NX / days.length; }
    }));
    ref[name] = Object.fromEntries(Object.entries(acc).map(([k, a]) => [k, Array.from(a, v => +(k === 'rain' ? v * 1000 : k === 'slp' ? v / 100 : k === 't2' ? v - 273.15 : v).toFixed(2))]));
  }
  fs.writeFileSync(path.join(__dirname, 'era5-reference.json'), JSON.stringify(ref));
  console.log('earth.js', (fs.statSync(path.join(__dirname, '../earth.js')).size / 1e6).toFixed(2), 'MB');
})().catch(e => { console.error(e.message); process.exit(1); });
