/* Reads ERA5 fields from WeatherBench 2 (Google Cloud public data) and packs arrays for the page. Shared by the build tools. */
'use strict';
const fs = require('fs'), path = require('path'), { execFile } = require('child_process');
const BASE = 'https://storage.googleapis.com/weatherbench2/datasets/era5/';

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

// Download to a file unless it is already there. Eight at a time.
let busy = 0; const waiting = [];
async function fetchTo(url, file) {
  if (fs.existsSync(file)) return file;
  if (busy >= 8) await new Promise(r => waiting.push(r)); busy++;
  try {
    await new Promise((ok, no) => execFile('curl', ['-sSf', '-m', '180', '--retry', '4', '-o', file + '.part', url], e => e ? no(e) : ok()));
    fs.renameSync(file + '.part', file);
  } finally { busy--; if (waiting.length) waiting.shift()(); }
  return file;
}
// One chunk of one dataset as numbers
function reader(cache, set) {
  fs.mkdirSync(cache, { recursive: true });
  const file = key => path.join(cache, key.replace(/\//g, '_'));
  return {
    file,
    async get(key) { const b = blosc(fs.readFileSync(await fetchTo(BASE + set + key, file(key)))); return new Float32Array(b.buffer, b.byteOffset, b.length / 4); },
    async southFirst() { return blosc(fs.readFileSync(await fetchTo(BASE + set + 'latitude/0', file('lat')))).readDoubleLE(0) < 0; }
  };
}
const pack = (a, T, scale, off = 0) => { const lim = { Int8Array: [-127, 127], Uint8Array: [0, 255], Int16Array: [-32767, 32767] }[T.name], o = T.from(a, v => Math.max(lim[0], Math.min(lim[1], Math.round((v - off) / scale)))); return { t: T.name, s: scale, o: off, d: Buffer.from(o.buffer).toString('base64') }; };

module.exports = { blosc, fetchTo, reader, pack };
