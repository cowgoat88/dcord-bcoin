/* Packs one region for the Region view: terrain, past events and the station records they are scored against. Not needed to play.
   node tools/build-region.js <region json> <cache folder> <land-10m.json from npm world-atlas@2.0.2>
   Weather: ERA5 through WeatherBench 2; contains modified Copernicus Climate Change Service information.
   Stations: NOAA GHCN-Daily, public domain. Terrain: Mapzen terrain tiles on AWS. Coastline: Natural Earth, public domain.
   Downloads about 15 GB the first time. Each global file is cropped on arrival and deleted. */
'use strict';
const fs = require('fs'), path = require('path'), zlib = require('zlib'), { reader, pack, fetchTo } = require('./era5.js');
const [regionFile, cache, atlas] = process.argv.slice(2), R = JSON.parse(fs.readFileSync(regionFile)), { nx: NX, ny: NY } = R, N = NX * NY, G = 9.80665;
const GHCN = 'https://noaa-ghcn-pds.s3.amazonaws.com/', TILES = 'https://elevation-tiles-prod.s3.amazonaws.com/terrarium/';
const era = reader(cache, '1959-2023_01_10-wb13-6h-1440x721.zarr/');
const PL = [50, 100, 150, 200, 250, 300, 400, 500, 600, 700, 850, 925, 1000], KEEP = PL.map((_, i) => i).slice(1), ZL = [1000, 925, 850, 700, 600, 500];
const EPOCH = Date.parse('1959-01-01T00:00Z'), indexOf = ms => Math.round((ms - EPOCH) / 216e5);
const lonAt = i => R.west + (i + 0.5) * R.dlon, latAt = j => R.south + (j + 0.5) * R.dlat;

// ---------- ERA5, cropped to a 0.25 degree box a little larger than the region ----------
const x0 = Math.floor(R.west) - 1, x1 = Math.ceil(R.west + NX * R.dlon) + 1, y0 = Math.floor(R.south) - 1, y1 = Math.ceil(R.south + NY * R.dlat) + 1;
const CX = (x1 - x0) * 4 + 1, CY = (y1 - y0) * 4 + 1; let south = true;
async function crop(name, t, levels) { // values south to north, west to east
  const key = t === null ? name + '/0.0' : `${name}/${t}.0.0${levels ? '.0' : ''}`, file = path.join(cache, `crop_${R.id}_${key.replace(/\//g, '_')}`);
  if (!fs.existsSync(file)) {
    const a = await era.get(key), L = levels || 1, o = new Float32Array(L * CX * CY);
    for (let k = 0; k < L; k++) for (let j = 0; j < CY; j++) for (let i = 0; i < CX; i++) { const la = y0 + j / 4, row = south ? (la + 90) * 4 : (90 - la) * 4; o[(k * CY + j) * CX + i] = a[(k * 721 + row) * 1440 + ((x0 * 4 + i) % 1440 + 1440) % 1440]; }
    fs.writeFileSync(file + '.part', Buffer.from(o.buffer)); fs.renameSync(file + '.part', file); fs.unlinkSync(era.file(key));
  }
  const b = fs.readFileSync(file); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
}
const spread = f => { // fill gaps (sea values over land) from their neighbours
  f = Float32Array.from(f); for (let n = 0; n < 300; n++) { const o = f.slice(); let left = 0; for (let j = 0; j < CY; j++) for (let i = 0; i < CX; i++) { const c = j * CX + i; if (f[c] === f[c]) continue; let s = 0, w = 0; for (const [a, b] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) { const x = i + a, y = j + b; if (x < 0 || y < 0 || x >= CX || y >= CY) continue; const v = f[y * CX + x]; if (v === v) { s += v; w++; } } if (w) o[c] = s / w; else left++; } f = o; if (!left) break; } return f;
};
const toGrid = f => { const o = new Float64Array(N); for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) { const x = (lonAt(i) - x0) * 4, y = (latAt(j) - y0) * 4, a = x | 0, b = y | 0, p = x - a, q = y - b, c = b * CX + a; o[j * NX + i] = (f[c] * (1 - p) + f[c + 1] * p) * (1 - q) + (f[c + CX] * (1 - p) + f[c + CX + 1] * p) * q; } return o; };
// Half-degree nodes, each averaged with its neighbours. RIM must cover the band region-sim.js blends (its RIM), checked below
const down = v => Math.floor((v - 0.2) * 2) / 2, up = v => Math.ceil((v + 0.2) * 2) / 2, w0 = down(R.west), s0 = down(R.south), e0 = up(R.west + NX * R.dlon), n0 = up(R.south + NY * R.dlat);
const HX = (e0 - w0) * 2 + 1, HY = (n0 - s0) * 2 + 1, OX = (w0 - x0) * 4, OY = (s0 - y0) * 4, RIM = 5, BAND = 9;
if (Math.max(R.west - w0, e0 - R.west - NX * R.dlon) + BAND * R.dlon > (RIM - 1) / 2 + 1e-9 || Math.max(R.south - s0, n0 - R.south - NY * R.dlat) + (BAND + 0.5) * R.dlat > (RIM - 1) / 2 + 1e-9) throw Error('outer nodes do not cover the blended band');
function half(f, off) { const o = new Float64Array(HX * HY); for (let j = 0; j < HY; j++) for (let i = 0; i < HX; i++) { let s = 0, w = 0; for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const x = OX + i * 2 + a, y = OY + j * 2 + b; if (x < 0 || y < 0 || x >= CX || y >= CY) continue; const q = (a ? 1 : 2) * (b ? 1 : 2); s += q * f[off + y * CX + x]; w += q; } o[j * HX + i] = s / w; } return o; }
const inRim = c => { const i = c % HX, j = c / HX | 0; return Math.min(i, j, HX - 1 - i, HY - 1 - j) < RIM; };
const auto = (a, T) => { let lo = Infinity, hi = -Infinity; for (const v of a) { if (v < lo) lo = v; if (v > hi) hi = v; } const n = T === Uint8Array ? 255 : 60000, s = Math.max(1e-12, (hi - lo) / n); return pack(a, T, s, T === Uint8Array ? lo : lo + s * 30000); };

// ---------- terrain ----------
function png(b) { // 8-bit RGB, no interlace
  let i = 8, w, h; const parts = []; while (i < b.length) { const n = b.readUInt32BE(i), t = b.toString('latin1', i + 4, i + 8); if (t === 'IHDR') { w = b.readUInt32BE(i + 8); h = b.readUInt32BE(i + 12); if (b[i + 16] !== 8 || b[i + 17] !== 2) throw Error('unexpected tile format'); } if (t === 'IDAT') parts.push(b.subarray(i + 8, i + 8 + n)); i += 12 + n; }
  const s = zlib.inflateSync(Buffer.concat(parts)), S = w * 3, o = new Uint8Array(S * h);
  for (let y = 0; y < h; y++) { const f = s[y * (S + 1)]; for (let x = 0; x < S; x++) { const l = x > 2 ? o[y * S + x - 3] : 0, u = y ? o[(y - 1) * S + x] : 0, d = y && x > 2 ? o[(y - 1) * S + x - 3] : 0, e = l + u - d, pa = Math.abs(e - l), pb = Math.abs(e - u), pc = Math.abs(e - d); o[y * S + x] = s[y * (S + 1) + 1 + x] + [0, l, u, (l + u) >> 1, pa <= pb && pa <= pc ? l : pb <= pc ? u : d][f]; } }
  return { w, h, o };
}
async function heights() { // sampler from longitude, latitude to metres
  const Z = 7, S = 1 << Z, tx = lon => (lon + 180) / 360 * S, ty = lat => { const r = lat * Math.PI / 180; return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * S; }, got = {};
  const jobs = []; for (let x = Math.floor(tx(x0)); x <= tx(x1); x++) for (let y = Math.floor(ty(y1)); y <= ty(y0); y++) jobs.push(fetchTo(`${TILES}${Z}/${x}/${y}.png`, path.join(cache, `tile_${Z}_${x}_${y}.png`)).then(f => got[x + ',' + y] = png(fs.readFileSync(f))));
  await Promise.all(jobs);
  return (lon, lat) => { const x = tx(lon), y = ty(lat), t = got[Math.floor(x) + ',' + Math.floor(y)], c = (Math.floor((y % 1) * 256) * 256 + Math.floor((x % 1) * 256)) * 3; return t.o[c] * 256 + t.o[c + 1] + t.o[c + 2] / 256 - 32768; };
}
function landMask(W, H) { // even-odd fill of Natural Earth land on the region
  const topo = JSON.parse(fs.readFileSync(atlas)), { scale, translate } = topo.transform, bits = new Uint8Array(W * H), cross = Array.from({ length: H }, () => []);
  const arcs = topo.arcs.map(a => { let x = 0, y = 0; return a.map(([dx, dy]) => [(x += dx) * scale[0] + translate[0], (y += dy) * scale[1] + translate[1]]); }), w = NX * R.dlon, h = NY * R.dlat;
  for (const g of topo.objects.land.geometries) for (const poly of g.type === 'Polygon' ? [g.arcs] : g.arcs) for (const ring of poly) for (const n of ring) { const p = arcs[n < 0 ? ~n : n]; for (let q = 0; q + 1 < p.length; q++) { const [ax, ay] = p[q], [bx, by] = p[q + 1], lo = Math.min(ay, by), hi = Math.max(ay, by); for (let j = Math.max(0, Math.floor((lo - R.south) / h * H) - 1); j < Math.min(H, (hi - R.south) / h * H + 1); j++) { const y = R.south + (j + 0.5) / H * h; if ((ay <= y) !== (by <= y)) cross[j].push(ax + (y - ay) / (by - ay) * (bx - ax)); } } }
  cross.forEach((c, j) => { c.sort((a, b) => a - b); for (let n = 0; n + 1 < c.length; n += 2) for (let i = Math.max(0, Math.ceil((c[n] - R.west) / w * W - 0.5)); i < W && R.west + (i + 0.5) / W * w < c[n + 1]; i++) bits[j * W + i] = 1; }); return bits;
}

// ---------- stations ----------
const day = ms => new Date(ms).toISOString().slice(0, 10).replace(/-/g, '');
async function stations() {
  const B = R.stations, inv = fs.readFileSync(await fetchTo(GHCN + 'ghcnd-inventory.txt', path.join(cache, 'inventory.txt')), 'utf8').split('\n'), list = [];
  for (const l of inv) { const [id, la, lo, el, a, b] = l.trim().split(/\s+/); if (el === 'PRCP' && la > B.south && la < B.north && lo > B.west && lo < B.east && a <= B.from && b >= B.to) list.push(id); }
  const info = {}; for (const l of fs.readFileSync(await fetchTo(GHCN + 'ghcnd-stations.txt', path.join(cache, 'stations.txt')), 'utf8').split('\n')) info[l.slice(0, 11)] = { lat: +l.slice(12, 20), lon: +l.slice(21, 30), elev: +l.slice(31, 37), name: l.slice(41, 71).trim() };
  const out = [];
  await Promise.all(list.map(async id => {
    const text = fs.readFileSync(await fetchTo(`${GHCN}csv/by_station/${id}.csv`, path.join(cache, id + '.csv')), 'utf8'), want = { PRCP: 0.1, TMAX: 0.1, TMIN: 0.1, AWND: 0.1, ADPT: 0.1 }, rec = {};
    for (const l of text.split('\n')) { const [, d, e, v, , q, , t] = l.split(','); if (want[e] && !q && d >= '1991') (rec[d] ||= { t: {} })[e] = +(v * want[e]).toFixed(1), rec[d].t[e] = t && t.trim(); }
    // Normals 1991-2020, months with at least 25 days
    const sum = {}; for (const d in rec) if (d < '2021' && rec[d].PRCP !== undefined) { const m = sum[d.slice(0, 6)] ||= [0, 0, 0]; m[0] += rec[d].PRCP; m[1] += rec[d].PRCP >= 1; m[2]++; }
    const rain = [], wet = []; for (let m = 1; m <= 12; m++) { const k = Object.keys(sum).filter(x => +x.slice(4) === m && sum[x][2] >= 25); rain.push(k.length > 9 ? +(k.reduce((s, x) => s + sum[x][0] / sum[x][2], 0) / k.length).toFixed(2) : null); wet.push(k.length > 9 ? +(k.reduce((s, x) => s + sum[x][1] / sum[x][2], 0) / k.length).toFixed(3) : null); }
    const s = { id, ...info[id], rain, wet, obs: {} };
    for (const e of R.events) { // each value: local date, hour the observing day ends (24 = midnight), rain, high, low, mean wind, dew point
      const t0 = Date.parse(e.start + ':00Z') + R.utc * 36e5, rows = []; for (let n = 0; n <= e.hours / 24 + 1; n++) { const d = day(t0 + n * 864e5), r = rec[d]; if (r) { const h = x => { const t = r.t[x]; return t && t !== '2400' ? +t.slice(0, 2) : 24; }; rows.push([d, h('PRCP'), ...['PRCP', 'TMAX', 'TMIN', 'AWND', 'ADPT'].map(x => r[x] ?? null)]); } } s.obs[e.id] = rows;
    }
    out.push(s);
  }));
  return out.sort((a, b) => a.id < b.id ? -1 : 1);
}

(async () => {
  south = await era.southFirst(); const dir = path.join(__dirname, '../regions'); fs.mkdirSync(dir, { recursive: true });
  const credit = 'ERA5 via WeatherBench 2: contains modified Copernicus Climate Change Service information. Stations: NOAA GHCN-Daily. Terrain: Mapzen terrain tiles. Coastline: Natural Earth.';
  const js = (file, name, o) => { const f = path.join(dir, file); fs.writeFileSync(f, `/* Generated by tools/build-region.js. ${credit} */\n(typeof self !== "undefined" ? self : globalThis).${name} = ${JSON.stringify(o)};\nif (typeof module !== "undefined") module.exports = globalThis.${name};\n`); console.log(file, (fs.statSync(f).size / 1e3).toFixed(0), 'KB'); };

  // Geography: five map pixels to a cell
  const M = 5, W = NX * M, H = NY * M, z = await heights(), mask = landMask(W, H), fine = new Float64Array(W * H), land = new Float64Array(N); let zs = new Float64Array(N);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { let s = 0; for (let b = 0; b < 3; b++) for (let a = 0; a < 3; a++) s += z(R.west + (i + (a + 0.5) / 3) * R.dlon / M, R.south + (j + (b + 0.5) / 3) * R.dlat / M); const c = (j / M | 0) * NX + (i / M | 0), n = j * W + i; fine[n] = mask[n] ? Math.max(0, s / 9) : 0; zs[c] += fine[n] / M / M; land[c] += mask[n] / M / M; }
  { const o = zs.slice(); for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) { const u = Math.min(NY - 1, j + 1), d = Math.max(0, j - 1), e = Math.min(NX - 1, i + 1), w = Math.max(0, i - 1); o[j * NX + i] = 0.5 * zs[j * NX + i] + 0.125 * (zs[j * NX + e] + zs[j * NX + w] + zs[u * NX + i] + zs[d * NX + i]); } zs = o.map((v, c) => land[c] > 0 ? v : 0); }
  const lo = await crop('low_vegetation_cover', null), hi = await crop('high_vegetation_cover', null);
  const sst = new Float64Array(12 * N); await Promise.all(Array.from({ length: 12 }, async (_, m) => { for (let y = 2017; y < 2021; y++) toGrid(spread(await crop('sea_surface_temperature', indexOf(Date.UTC(y, m, 15))))).forEach((v, c) => sst[m * N + c] += v / 4); }));
  const { id, name, west, dlon, dlat, utc } = R;
  js(id + '.js', 'REGION', { id, name, west, south: R.south, dlon, dlat, NX, NY, utc, credit, zs: pack(zs, Int16Array, 0.25), land: pack(land, Uint8Array, 1 / 255), forest: pack(toGrid(hi), Uint8Array, 1 / 255), grass: pack(toGrid(lo), Uint8Array, 1 / 255), sst: auto(sst, Uint8Array), zone: R.zone, places: R.places, live: R.live, map: { W, H, land: Buffer.from(mask.reduce((b, v, n) => { b[n >> 3] |= v << (n & 7); return b; }, new Uint8Array(W * H / 8))).toString('base64'), height: pack(fine, Uint8Array, 18) }, events: R.events });

  // Past events
  const st = await stations(); console.log(st.length, 'stations');
  for (const e of R.events) {
    const t0 = indexOf(Date.parse(e.start + ':00Z')), steps = e.hours / 6 + 1, rain = [];
    const times = await Promise.all(Array.from({ length: steps }, async (_, n) => {
      const [u, v, T, q, z] = await Promise.all(['u_component_of_wind', 'v_component_of_wind', 'temperature', 'specific_humidity', 'geopotential'].map(x => crop(x, t0 + n, 13))); if (n) rain[n - 1] = toGrid(await crop('total_precipitation_6hr', t0 + n));
      const take = (f, ks, Kind) => ks.map(k => { let a = Array.from(half(f, k * CX * CY)); if (n) a = a.filter((_, c) => inRim(c)); return auto(a, Kind); });
      return { u: take(u, KEEP, Uint8Array), v: take(v, KEEP, Uint8Array), T: take(T, KEEP, Uint8Array), q: take(q, KEEP, Uint8Array), z: take(z.map(x => x / G), ZL.map(p => PL.indexOf(p)), Int16Array) };
    }));
    const flat = async (n, f = x => x) => auto(toGrid(f(await crop(n, t0))), Uint8Array);
    js(`${id}-${e.id}.js`, `REGION_EVENT`, { id: e.id, name: e.name, start: e.start, hours: e.hours, levels: KEEP.map(k => PL[k]), zlevels: ZL, west: w0, south: s0, d: 0.5, nx: HX, ny: HY, rim: RIM, every: 6, times,
      sst: await flat('sea_surface_temperature', spread), ground: await flat('2m_temperature'), soil: await flat('volumetric_soil_water_layer_1', spread), snow: await flat('snow_depth'),
      stations: st.filter(s => s.obs[e.id].length).map(s => [s.name, s.lat, s.lon, Math.round(s.elev), s.obs[e.id]]) });
    fs.writeFileSync(path.join(cache, `rain_${R.id}_${e.id}.json`), JSON.stringify(rain.map(a => Array.from(a, v => +(v * 1000).toFixed(2)))));
  }
  fs.writeFileSync(path.join(__dirname, id + '-reference.json'), JSON.stringify({ stations: st, era5rain: Object.fromEntries(R.events.map(e => [e.id, JSON.parse(fs.readFileSync(path.join(cache, `rain_${R.id}_${e.id}.json`))).reduce((s, a) => s.map((v, i) => +(v + a[i]).toFixed(1)))])) }));
  console.log('reference', (fs.statSync(path.join(__dirname, id + '-reference.json')).size / 1e3).toFixed(0), 'KB');
})().catch(e => { console.error(e); process.exit(1); });
