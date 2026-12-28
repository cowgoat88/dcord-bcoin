/* Live weather from the US National Weather Service's global forecast model (GFS), read straight from NOAA's public copy on Amazon.
   Finds the newest run, downloads only the fields the Region view needs, and unpacks the GRIB2 files. Works in a page, a worker or Node. */
(function (root) {
  'use strict';
  const BASE = 'https://noaa-gfs-bdp-pds.s3.amazonaws.com/', LEVELS = [100, 200, 300, 400, 500, 600, 700, 850, 925, 1000], ZLEVELS = [1000, 925, 850, 700, 600, 500], EVERY = 6;

  // ---------- GRIB2, only the parts GFS uses: latitude-longitude grid, simple packing (5.0) and complex packing with differences (5.2, 5.3) ----------
  function decode(b) {
    const v = new DataView(b.buffer, b.byteOffset, b.length), signed = (at, n) => { let x = b[at] & 127; for (let i = 1; i < n; i++) x = x * 256 + b[at + i]; return b[at] & 128 ? -x : x; };
    if (b.length < 16 || v.getUint32(0) !== 0x47524942 || b[7] !== 2) throw Error('not a GRIB2 message');
    let at = 16, grid = null, pk = null, bits = null, data = null;
    while (at < b.length - 4) {
      const n = v.getUint32(at), sec = b[at + 4]; if (n < 5 || at + n > b.length) throw Error('damaged GRIB2 message');
      if (sec === 3) { if (v.getUint16(at + 12) !== 0) throw Error('unexpected map grid'); grid = { nx: v.getUint32(at + 30), ny: v.getUint32(at + 34), lat0: signed(at + 46, 4) / 1e6, lon0: signed(at + 50, 4) / 1e6, dlon: v.getUint32(at + 63) / 1e6, dlat: v.getUint32(at + 67) / 1e6, scan: b[at + 71] }; if (grid.scan & 0xbf) throw Error('unexpected scan order'); }
      if (sec === 5) {
        const t = v.getUint16(at + 9); pk = { t, count: v.getUint32(at + 5), R: v.getFloat32(at + 11), E: signed(at + 15, 2), D: signed(at + 17, 2), nb: b[at + 19] };
        if (t === 2 || t === 3) Object.assign(pk, { miss: b[at + 22], groups: v.getUint32(at + 31), wRef: b[at + 35], wBits: b[at + 36], lRef: v.getUint32(at + 37), lInc: b[at + 41], lLast: v.getUint32(at + 42), lBits: b[at + 46], order: t === 3 ? b[at + 47] : 0, extra: t === 3 ? b[at + 48] : 0 }); else if (t !== 0) throw Error('unexpected packing ' + t);
      }
      if (sec === 6) { if (b[at + 5] === 0) bits = b.subarray(at + 6, at + n); else if (b[at + 5] !== 255) throw Error('unexpected bitmap'); }
      if (sec === 7) data = b.subarray(at + 5, at + n);
      at += n;
    }
    if (!grid || !pk || !data) throw Error('incomplete GRIB2 message');
    let pos = 0; const read = n => { let x = 0; while (n > 0) { const have = 8 - (pos & 7), take = Math.min(have, n); x = x * 2 ** take + (data[pos >> 3] >> have - take & (1 << take) - 1); pos += take; n -= take; } return x; }, align = () => { pos = pos + 7 & ~7; };
    const x = new Float64Array(pk.count), two = 2 ** pk.E, ten = 10 ** -pk.D;
    if (pk.t === 0) for (let i = 0; i < pk.count; i++) x[i] = read(pk.nb);
    else {
      const sgn = n => { const s = read(1), m = read(n * 8 - 1); return s ? -m : m; }, h = [], N = pk.groups; let low = 0; for (let i = 0; i < pk.order; i++) h.push(sgn(pk.extra)); if (pk.order) low = sgn(pk.extra);
      const list = (n, w) => { const a = new Float64Array(n); if (w) for (let i = 0; i < n; i++) a[i] = read(w); align(); return a; }, ref = list(N, pk.nb), wid = list(N, pk.wBits), len = list(N, pk.lBits); let i = 0; const gaps = [];
      for (let g = 0; g < N; g++) { const w = pk.wRef + wid[g], n = g === N - 1 ? pk.lLast : pk.lRef + len[g] * pk.lInc, top = w ? 2 ** w - 1 : 2 ** pk.nb - 1; for (let k = 0; k < n; k++, i++) { const r = w ? read(w) : 0; if (pk.miss && (w ? r === top : ref[g] === top)) { gaps.push(i); x[i] = NaN; } else x[i] = ref[g] + r; } }
      if (pk.order) { let a = 0, c = 0, seen = 0; for (let k = 0; k < x.length; k++) { if (x[k] !== x[k]) continue; if (seen < pk.order) x[k] = h[seen]; else x[k] += low + (pk.order === 1 ? c : 2 * c - a); a = c; c = x[k]; seen++; } }
    }
    const out = new Float32Array(grid.nx * grid.ny).fill(NaN); for (let i = 0, k = 0; i < out.length; i++) if (!bits || bits[i >> 3] >> 7 - (i & 7) & 1) out[i] = (pk.R + x[k++] * two) * ten;
    return { grid, values: out };
  }

  const stamp = ms => { const d = new Date(ms).toISOString(); return { day: d.slice(0, 10).replace(/-/g, ''), hour: d.slice(11, 13) }; };
  const url = (run, h) => { const s = stamp(run); return `${BASE}gfs.${s.day}/${s.hour}/atmos/gfs.t${s.hour}z.pgrb2.1p00.f${String(h).padStart(3, '0')}`; };
  async function text(u, signal) { const r = await fetch(u, { signal }); if (!r.ok) throw Error('the server answered ' + r.status); return r.text(); }
  // The newest run whose last needed file is already there
  async function newest(hours, now = Date.now(), signal) {
    let why = null; const t0 = Math.floor(now / 216e5) * 216e5; for (let n = 0; n < 5; n++) { const run = t0 - n * 216e5; try { await text(url(run, hours) + '.idx', signal); return run; } catch (e) { if (signal && signal.aborted) throw e; why = e; } } throw Error('No recent GFS run could be reached: ' + why.message);
  }
  const WANT = [...LEVELS.flatMap(p => ['UGRD', 'VGRD', 'TMP', 'RH'].map(f => [f, p + ' mb'])), ...ZLEVELS.map(p => ['HGT', p + ' mb'])], FIRST = [['TMP', 'surface'], ['TMP', '2 m above ground'], ['SOILW', '0-0.1 m below ground'], ['WEASD', 'surface'], ['LAND', 'surface']];
  function ranges(idx, want) { // which bytes hold each field, with neighbours joined
    const rows = idx.trim().split('\n').map(l => l.split(':')), out = []; for (const [f, lev] of want) { const i = rows.findIndex(r => r[3] === f && r[4] === lev); if (i < 0 || !rows[i + 1]) throw Error('the forecast file has no ' + f + ' at ' + lev); out.push({ key: f + ':' + lev, a: +rows[i][1], b: +rows[i + 1][1] }); }
    out.sort((x, y) => x.a - y.a); const joined = []; for (const r of out) { const l = joined[joined.length - 1]; if (l && r.a === l.b) { l.parts.push(r); l.b = r.b; } else joined.push({ a: r.a, b: r.b, parts: [r] }); } return joined;
  }
  /* hours: how far ahead. Returns the plan first, so the page can show the size before anything large is fetched. */
  async function plan(hours, o = {}) {
    const run = await newest(hours, o.now, o.signal), times = Array.from({ length: hours / EVERY + 1 }, (_, n) => n * EVERY), jobs = [];
    const idx = await Promise.all(times.map(h => text(url(run, h) + '.idx', o.signal))); idx.forEach((t, n) => { for (const r of ranges(t, n ? WANT : [...WANT, ...FIRST])) jobs.push({ n, url: url(run, times[n]), ...r }); });
    return { run, times, jobs, bytes: jobs.reduce((s, j) => s + j.b - j.a, 0) };
  }
  async function fetchAll(p, region, o = {}) {
    const box = { west: Math.floor(region.west) - 1, south: Math.floor(region.south) - 1 }; box.nx = Math.ceil(region.west + region.NX * region.dlon) + 1 - box.west + 1; box.ny = Math.ceil(region.south + region.NY * region.dlat) + 1 - box.south + 1;
    const got = p.times.map(() => ({})); let done = 0, next = 0;
    const crop = m => { const { grid: g, values } = m, out = new Float32Array(box.nx * box.ny); for (let j = 0; j < box.ny; j++) for (let i = 0; i < box.nx; i++) { const lat = box.south + j, y = g.scan & 64 ? (lat - g.lat0) / g.dlat : (g.lat0 - lat) / g.dlat, x = ((box.west + i - g.lon0) / g.dlon % g.nx + g.nx) % g.nx; out[j * box.nx + i] = values[Math.round(y) * g.nx + Math.round(x)]; } return out; };
    const worker = async () => {
      while (next < p.jobs.length) {
        const j = p.jobs[next++]; let buf; for (let t = 0; ; t++) { try { const r = await fetch(j.url, { headers: { Range: `bytes=${j.a}-${j.b - 1}` }, signal: o.signal }); if (r.status !== 206) throw Error('the server answered ' + r.status); buf = new Uint8Array(await r.arrayBuffer()); if (buf.length !== j.b - j.a) throw Error('a download was cut short'); break; } catch (e) { if (t > 2 || (o.signal && o.signal.aborted)) throw e; await new Promise(r => setTimeout(r, 500 << t)); } }
        for (const q of j.parts) got[j.n][q.key] = crop(decode(buf.slice(q.a - j.a, q.b - j.a))); done += buf.length; if (o.progress) o.progress(done / p.bytes);
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker)); return shape(p, got, box, region);
  }
  const vapour = (rh, T, p) => { const c = T - 273.15, w = 611.2 * Math.exp(17.67 * c / (c + 243.5)), i = 611.2 * Math.exp(21.8745584 * (T - 273.16) / (T - 7.66)), f = T > 273.16 ? 1 : T < 253.16 ? 0 : ((T - 253.16) / 20) ** 2, e = Math.max(0, rh) / 100 * (f * w + (1 - f) * i); return 0.622 * e / (p * 100 - 0.378 * e); };
  // Into the same form as a past event from tools/build-region.js
  function shape(p, got, box, region) {
    const N = box.nx * box.ny, times = got.map(g => ({ u: LEVELS.map(l => g[`UGRD:${l} mb`]), v: LEVELS.map(l => g[`VGRD:${l} mb`]), T: LEVELS.map(l => g[`TMP:${l} mb`]), q: LEVELS.map(l => g[`RH:${l} mb`].map((r, c) => vapour(r, g[`TMP:${l} mb`][c], l))), z: ZLEVELS.map(l => g[`HGT:${l} mb`]) }));
    for (const t of times) for (const k in t) for (const f of t[k]) for (let c = 0; c < N; c++) if (!Number.isFinite(f[c])) throw Error('the forecast has gaps');
    const f0 = got[0], land = f0['LAND:surface'], where = (f, ok) => { let a = f.map((v, c) => ok(c) && Number.isFinite(v) ? v : NaN); for (let n = 0; n < 60 && a.some(v => v !== v); n++) { const o = a.slice(); for (let c = 0; c < N; c++) if (a[c] !== a[c]) { let s = 0, w = 0; const i = c % box.nx, j = c / box.nx | 0; for (const [x, y] of [[i - 1, j], [i + 1, j], [i, j - 1], [i, j + 1]]) if (x >= 0 && y >= 0 && x < box.nx && y < box.ny) { const v = a[y * box.nx + x]; if (v === v) { s += v; w++; } } if (w) o[c] = s / w; } a = o; } return a; };
    const toGrid = f => { const o = new Float32Array(region.NX * region.NY); for (let j = 0; j < region.NY; j++) for (let i = 0; i < region.NX; i++) { const x = region.west + (i + 0.5) * region.dlon - box.west, y = region.south + (j + 0.5) * region.dlat - box.south, a = x | 0, b = y | 0, u = x - a, v = y - b, c = b * box.nx + a; o[j * region.NX + i] = (f[c] * (1 - u) + f[c + 1] * u) * (1 - v) + (f[c + box.nx] * (1 - u) + f[c + box.nx + 1] * u) * v; } return o; };
    return { id: 'live', name: 'Live', start: new Date(p.run).toISOString().slice(0, 13), hours: p.times[p.times.length - 1], levels: LEVELS, zlevels: ZLEVELS, west: box.west, south: box.south, d: 1, nx: box.nx, ny: box.ny, rim: 0, every: EVERY, times,
      sst: toGrid(where(f0['TMP:surface'], c => land[c] < 0.5)), ground: toGrid(f0['TMP:2 m above ground']), soil: toGrid(where(f0['SOILW:0-0.1 m below ground'], c => land[c] > 0.5)), snow: toGrid(where(f0['WEASD:surface'], c => land[c] > 0.5)).map(v => v / 1000) };
  }
  const GFS = { decode, plan, fetchAll, newest, ranges, vapour, LEVELS };
  if (typeof module !== 'undefined') module.exports = GFS; else root.GFS = GFS;
})(typeof self !== 'undefined' ? self : globalThis);
