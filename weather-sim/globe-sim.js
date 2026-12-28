/* Whole-Earth atmosphere: primitive equations on a rotating sphere, 96 x 48 cells, 9 levels.
   u sits on the east face of each cell, v on the north face; heat, moisture and pressure at centres.
   Vertical coordinate sigma = pressure / surface pressure; level 0 is the top.
   Plain script: defines GlobeSim (page), runs itself as a worker, or module.exports (Node). */
(function (root) {
  'use strict';
  const { sin, cos, exp, log, sqrt, abs, min, max, floor, PI, tanh, hypot } = Math;
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const G = 9.80665, RD = 287, CP = 1004.6, KAP = RD / CP, LV = 2.5e6, SB = 5.67e-8, A = 6.371e6, OMEGA = 7.292e-5, S0 = 1361;
  const DT = 360, NP = 5, DTP = DT * NP; // airflow step; heat, moisture and surface every fifth step

  // Saturation vapour pressure table, Pa, 150 to 350 K
  const ES = new Float64Array(2002); for (let i = 0; i < 2002; i++) { const c = 150 + i / 10 - 273.15; ES[i] = c < -100 ? 1e-3 : 610.94 * exp(17.625 * c / (c + 243.04)); }
  const qsat = (T, p) => { const x = clamp((T - 150) * 10, 0, 2000), i = x | 0, e = min(ES[i] + (x - i) * (ES[i + 1] - ES[i]), 0.4 * p); return 0.622 * e / (p - 0.378 * e); };
  const unpack = f => { const s = atob(f.d), b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); const a = new ({ Int8Array, Uint8Array, Int16Array }[f.t])(b.buffer), o = new Float32Array(a.length); for (let i = 0; i < a.length; i++) o[i] = a[i] * f.s + f.o; return o; };

  const DEFAULTS = { spin: 1, tilt: 23.4, sun: 100, co2: 1, sea: 0, mount: 1 };

  // Tuned against ERA5 seasonal averages
  const TUNE = { ent: 0.5, mix: 0.1, cdSea: 0.001, cdLand: 0.007, rh: 0.85, tau: 14400, kd: 0.02, top: 15, sink: 30, wet: 0.65 };

  function leap(now, old, d, dt, nu) { for (let c = 0, m = now.length; c < m; c++) { const x = old[c] + dt * d[c], y = now[c]; old[c] = y + nu * (x - 2 * y + old[c]); now[c] = x; } } // leapfrog with a light time filter

  // Compiled versions of the hottest loops. Every grid array then lives in the kernel's memory. Null where WebAssembly is not allowed.
  const KERNEL = ['u', 'v', 'T', 'q', 'zs', 'du', 'dv', 'dT', 'dps', 'um', 'vm', 'Tm', 'uw', 'vw', 'Tw', 'qw', 'pw', 'lp', 'pu', 'pv', 'pcI', 'U', 'V', 'D', 'W', 'phi', 'dpw', 'sum', 'pvq', 'ke', 'zw', 'gain', 'dxC', 'dxV', 'area', 'areaV', 'cosC', 'sinV', 'ds', 'ln', 'al', 'sm', 'SIG'];
  function kernel(earth) {
    if (GlobeSim.plain || !root.GLOBE_KERNEL || earth.NX !== 96 || earth.NY !== 48 || earth.L !== 9) return null;
    try {
      const code = atob(root.GLOBE_KERNEL), b = new Uint8Array(code.length); for (let i = 0; i < b.length; i++) b[i] = code.charCodeAt(i);
      const memory = new WebAssembly.Memory({ initial: 160, maximum: 160 }), x = new WebAssembly.Instance(new WebAssembly.Module(b), { env: { memory } }).exports; let at = x.heap() + 63 & ~63;
      return { x, F(n) { const a = new Float64Array(memory.buffer, at, n); at += n * 8 + 63 & ~63; return a; }, link(s) { const t = new Uint32Array(memory.buffer, x.table(), KERNEL.length); KERNEL.forEach((n, i) => t[i] = s[n].byteOffset); } };
    } catch (e) { GlobeSim.why = e.message; return null; }
  }

  const SAVED = ['u', 'v', 'T', 'q', 'p', 'um', 'vm', 'Tm', 'pm', 'zs', 'ts', 'soil', 'snow', 'iceF', 'sst', 'anom', 'rain', 'cloud', 'cloudHi', 'sinkW'];

  class GlobeSim {
    constructor(earth, start, dials) {
      const s = this, { NX, NY, L, SIG } = earth, N = NX * NY; s.earth = earth;
      const wasm = kernel(earth), F = wasm ? wasm.F : n => new Float64Array(n); s.fast = wasm && wasm.x;
      Object.assign(s, { NX, NY, L, N, SIG: F(L + 1) }); s.SIG.set(SIG);
      s.E = new Int32Array(NX); s.Wt = new Int32Array(NX); for (let i = 0; i < NX; i++) { s.E[i] = (i + 1) % NX; s.Wt[i] = (i + NX - 1) % NX; }
      const dl = 2 * PI / NX, dp = PI / NY; s.dl = dl; s.dp = dp; s.dy = A * dp;
      s.lat = F(NY); s.cosC = F(NY); s.sinC = F(NY); s.cosV = F(NY); s.sinV = F(NY); s.dxC = F(NY); s.dxV = F(NY); s.area = F(NY); s.areaV = F(NY); s.pole = F(NY);
      for (let j = 0; j < NY; j++) {
        const p = -PI / 2 + (j + 0.5) * dp, n = p + dp / 2; s.lat[j] = p; s.cosC[j] = cos(p); s.sinC[j] = sin(p); s.cosV[j] = j === NY - 1 ? 0 : cos(n); s.sinV[j] = sin(n);
        s.dxC[j] = A * cos(p) * dl; s.dxV[j] = A * s.cosV[j] * dl; s.area[j] = A * A * dl * (sin(n) - sin(p - dp / 2));
        s.areaV[j] = j < NY - 1 ? A * A * dl * (sin(p + dp) - sin(p)) : A * A * 2 * PI * (1 - sin(p));
        // Near the poles cells are narrow, so east-west ripples there are smoothed to keep the step stable
        const r = min(1, cos(p) / cos(40 * PI / 180)); if (r < 0.999) { const a = (1 / (r * r) - 1) / 4 * 1.2, b = 1 + a / 2; s.pole[j] = (b - sqrt(b * b - a * a / 4)) / (a / 2); }
      }
      s.areaSum = 0; for (let j = 0; j < NY; j++) s.areaSum += s.area[j] * NX;
      s.ds = F(L); s.sm = F(L); s.ln = F(L); s.al = F(L); s.exn = F(L);
      for (let k = 0; k < L; k++) { s.ds[k] = SIG[k + 1] - SIG[k]; s.sm[k] = (SIG[k + 1] + SIG[k]) / 2; s.ln[k] = k ? log(SIG[k + 1] / SIG[k]) : 0; s.al[k] = k ? 1 - SIG[k] / s.ds[k] * s.ln[k] : log(2); s.exn[k] = s.sm[k] ** KAP; }
      for (const n of ['u', 'v', 'T']) { s[n] = F(N * L); s[n + 'm'] = F(N * L); s['d' + n] = F(N * L); s[n + 'b'] = F(N * L); }
      s.q = F(N * L); s.p = F(N); s.pm = F(N); s.dps = F(N);
      s.row = F(NX);
      // Airflow works on copies with a two-cell border, so neighbours are always one fixed step away
      const R = s.R = NX + 4, M = s.M = R * (NY + 4); s.edge = 2 * R + 2;
      for (const n of ['uw', 'vw', 'Tw', 'qw', 'U', 'V', 'D', 'phi']) s[n] = F(M * L);
      s.W = F(M * (L + 1)); for (const n of ['pw', 'lp', 'pu', 'pv', 'pcI', 'dpw', 'sum', 'pvq', 'ke', 'zw', 'gain']) s[n] = F(M);
      // Fixed ratios between neighbouring levels, used when lifting air
      s.dryUp = F(L); s.half = F(L); s.mid0 = F(L); s.mid1 = F(L);
      for (let k = 0; k < L - 1; k++) { const x = s.sm[k] / s.sm[k + 1]; s.dryUp[k] = x ** KAP; s.half[k] = log(x) / 2; s.mid0[k] = x ** 0.25; s.mid1[k] = x ** 0.75; }
      s.zs = F(N); s.ts = F(N); s.soil = F(N); s.snow = F(N); s.iceF = F(N); s.sst = F(N); s.anom = F(N); s.rain = F(N); s.cloud = F(N); s.cloudHi = F(N); s.mix1 = F(N); s.mix2 = F(N); s.drag = F(N); s.sinkW = F(N);
      s.land = unpack(earth.land); s.veg = unpack(earth.veg); s.z0 = unpack(earth.zs); s.sstC = unpack(earth.sst); s.iceC = unpack(earth.ice);
      s.sstMean = F(N); for (let c = 0; c < N; c++) for (let m = 0; m < 12; m++) s.sstMean[c] += s.sstC[m * N + c] / 12;
      s.tp = F(L); s.qr = F(L); s.lev = Array.from({ length: L }, F.bind(null, 0));
      s.sunNow = F(NY); s.sunRef = F(NY); s.annual(23.4, 100, s.sunRef);
      s.pairs = [[s.u, s.um, s.du], [s.v, s.vm, s.dv], [s.T, s.Tm, s.dT], [s.p, s.pm, s.dps]]; if (wasm) wasm.link(s);
      s.reset(start, dials);
    }

    reset(start = 0, dials) {
      const s = this, { N, NX, NY, L, earth } = s, st = earth.states[start]; s.start = start;
      s.dials = Object.assign({}, DEFAULTS, dials); s.spin = s.dials.spin; s.mountNow = 1; s.doy = st.doy; s.hour = 0; s.time = 0; s.count = 0; s.error = false;
      const u = unpack(st.u), v = unpack(st.v), T = unpack(st.T), q = unpack(st.q), p = unpack(st.ps), ts = unpack(st.ts), soil = unpack(st.soil), snow = unpack(st.snow);
      for (let c = 0; c < N; c++) { s.p[c] = p[c]; s.zs[c] = s.z0[c]; s.ts[c] = ts[c]; s.soil[c] = clamp(soil[c] / 0.42, 0, 1) * 150; s.snow[c] = s.land[c] > 0.5 ? snow[c] >= 0.25 ? 9e3 : snow[c] * 1000 : 0; }
      s.anom.fill(0); s.rain.fill(0); s.sinkW.fill(0); s.cloud.fill(0.3); s.cloudHi.fill(0);
      for (let k = 0; k < L; k++) for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
        const c = j * NX + i, a = k * N + c; s.T[a] = T[a]; s.q[a] = max(1e-7, q[a]);
        s.u[a] = (u[a] + u[k * N + j * NX + s.E[i]]) / 2; s.v[a] = j < NY - 1 ? (v[a] + v[a + NX]) / 2 : 0;
      }
      for (const n of ['u', 'v', 'T', 'p']) s[n + 'm'].set(s[n]);
      s.annual(s.dials.tilt, s.dials.sun, s.sunNow); s.sea(true); s.mass0 = s.mass(); s.first = true; s.storms = []; s.nextId = 1; s.seed = 4242;
    }

    set(k, v) { const s = this; if (k === 'doy') { s.doy = v; return; } s.dials[k] = v; if (k === 'tilt' || k === 'sun') s.annual(s.dials.tilt, s.dials.sun, s.sunNow); }
    mass() { let m = 0; const { NX, NY, p, area } = this; for (let j = 0, c = 0; j < NY; j++) for (let i = 0; i < NX; i++, c++) m += p[c] * area[j]; return m / this.areaSum; }
    declination(doy = this.doy, tilt = this.dials.tilt) { return Math.asin(sin(tilt * PI / 180) * sin(2 * PI * (doy - 80.5) / 365)); }
    annual(tilt, sun, out) { // yearly mean sunlight at each latitude
      out.fill(0); const n = 48;
      for (let d = 0; d < n; d++) { const de = this.declination(d * 365 / n, tilt); for (let j = 0; j < this.NY; j++) { const x = clamp(-Math.tan(this.lat[j]) * Math.tan(clamp(de, -1.57, 1.57)), -1, 1), h = Math.acos(x); out[j] += S0 * sun / 100 / PI * (h * this.sinC[j] * sin(de) + this.cosC[j] * cos(de) * sin(h)) / n; } }
    }

    // ---------- airflow ----------
    smoothRow(f, o, j) { // exact two-pass recursive filter around a latitude circle
      const r = this.pole[j]; if (!r) return; const n = this.NX, g = (1 - r) * (1 - r), y = this.row, rn = 1 / (1 - r ** n); let a = f[o], w = r;
      for (let i = n - 1; i > 0 && w > 1e-18; i--) { a += w * f[o + i]; w *= r; } y[0] = a *= rn; for (let i = 1; i < n; i++) y[i] = a = f[o + i] + r * a;
      a = y[n - 1]; w = r; for (let i = 0; i < n - 1 && w > 1e-18; i++) { a += w * y[i]; w *= r; } a *= rn; f[o + n - 1] = g * a; for (let i = n - 2; i >= 0; i--) { a = y[i] + r * a; f[o + i] = g * a; }
    }

    smoothPoles(k) { const s = this; for (let j = 0; j < s.NY; j++) if (s.pole[j]) { const b = k * s.N + j * s.NX; s.smoothRow(s.du, b, j); s.smoothRow(s.dT, b, j); if (j < s.NY - 1) s.smoothRow(s.dv, b, j); } }

    pad(src, from, out, to) { // copy one level, wrapping east-west and repeating the edge rows
      const { NX, NY, R } = this;
      for (let j = 0, a = from; j < NY; j++, a += NX) { const b = to + (j + 2) * R + 2; for (let i = 0; i < NX; i++) out[b + i] = src[a + i]; out[b - 1] = src[a + NX - 1]; out[b - 2] = src[a + NX - 2]; out[b + NX] = src[a]; out[b + NX + 1] = src[a + 1]; }
      const lo = to + 2 * R, hi = to + (NY + 1) * R; for (let i = 0; i < R; i++) { out[lo - R + i] = out[lo + i]; out[hi + R + i] = out[hi + i]; }
    }

    tendencies() {
      const s = this, { NX, NY, L, N, R, M, edge, uw, vw, Tw, qw, pw, lp, pu, pv, pcI, U, V, D, W, phi, dps, dpw, dT, du, dv, dxC, dxV, dy, area, areaV, cosC, ds, ln, al, sum, pvq, ke, zw } = s, f0 = 2 * OMEGA * s.spin;
      s.pad(s.p, 0, pw, 0); s.pad(s.zs, 0, zw, 0); if (s.fast) s.fast.pads(); else for (let k = 0; k < L; k++) { const o = k * N, m = k * M; s.pad(s.u, o, uw, m); s.pad(s.v, o, vw, m); s.pad(s.T, o, Tw, m); s.pad(s.q, o, qw, m); }
      for (let j = 0; j < NY; j++) for (let c = edge + j * R - 2, e = c + NX + 3, top = j === NY - 1; c < e; c++) { const a = pw[c], b = pw[c + 1]; lp[c] = log(a); pu[c] = (a + b) / 2; pv[c] = top ? 0 : (a + pw[c + R]) / 2; pcI[c] = top ? 1 / a : 4 / (a + b + pw[c + R] + pw[c + R + 1]); }
      if (s.fast) {
        s.fast.flow(f0, s.p[0], dy, G, RD, KAP, A, s.dl); for (let k = 0; k < L; k++) s.smoothPoles(k);
        for (let j = 0; j < NY; j++) s.smoothRow(dps, j * NX, j); return;
      }
      dpw.fill(0); sum.fill(0);
      // Mass flow, and how much piles up in each cell
      for (let k = 0; k < L; k++) for (let j = 0; j < NY; j++) {
        const m = k * M, c0 = edge + j * R, ia = 1 / area[j], dx = dxV[j], d = ds[k];
        for (let c = c0 - 2, e = c0 + NX + 1; c < e; c++) { U[m + c] = uw[m + c] * pu[c] * dy; V[m + c] = vw[m + c] * pv[c] * dx; }
        for (let c = c0, e = c0 + NX + 1; c < e; c++) { const a = m + c, x = (U[a] - U[a - 1] + V[a] - V[a - R]) * ia; D[a] = x; dpw[c] -= x * d; }
      }
      // Vertical motion and heights
      for (let k = 0; k < L; k++) { const m = k * M, d = ds[k], t = s.SIG[k + 1]; for (let j = 0; j < NY; j++) for (let c = edge + j * R, e = c + NX + 1; c < e; c++) { sum[c] += D[m + c] * d; W[m + M + c] = k === L - 1 ? 0 : -sum[c] - t * dpw[c]; } }
      for (let c = 0; c < M; c++) sum[c] = G * zw[c];
      for (let k = L - 1; k >= 0; k--) { const m = k * M, x = al[k], y = ln[k]; for (let j = 0; j < NY; j++) for (let c = edge + j * R, e = c + NX + 1; c < e; c++) { const rt = RD * Tw[m + c] * (1 + 0.608 * qw[m + c]); phi[m + c] = sum[c] + x * rt; sum[c] += rt * y; } }
      sum.fill(0);
      for (let k = 0; k < L; k++) {
        const o = k * N, m = k * M, up = k ? -M : 0, dn = k < L - 1 ? M : 0, dk = ds[k], idk = 1 / dk, h = 0.5 / dk, lnk = ln[k], alk = al[k] * dk;
        // Spin of the flow plus spin of the planet, per unit mass, at cell corners
        let ns = 0, ss = 0; for (let i = 0; i < NX; i++) { ns += uw[m + edge + (NY - 1) * R + i]; ss += uw[m + edge + i]; }
        pvq.fill((-ss * dxC[0] / areaV[NY - 1] - f0) / s.p[0], edge - R - 1, edge - R + NX);
        for (let j = 0; j < NY; j++) {
          const top = j === NY - 1, f = top ? f0 + ns * dxC[j] / areaV[j] : f0 * s.sinV[j], ia = 1 / areaV[j], xa = dxC[j], xb = top ? 0 : dxC[j + 1], c0 = edge + j * R;
          if (top) for (let c = c0 - 1, e = c0 + NX; c < e; c++) pvq[c] = f * pcI[c];
          else for (let c = c0 - 1, e = c0 + NX; c < e; c++) { const a = m + c; pvq[c] = (((vw[a + 1] - vw[a]) * dy - uw[a + R] * xb + uw[a] * xa) * ia + f) * pcI[c]; }
          for (let c = c0, e = c0 + NX + 1; c < e; c++) { const a = uw[m + c], b = uw[m + c - 1], x = vw[m + c], y = j ? vw[m + c - R] : 0; ke[c] = 0.25 * (a * a + b * b + x * x + y * y); }
        }
        for (let j = 0; j < NY; j++) {
          const ia = 0.5 / area[j], ix = 1 / dxC[j], iy = 1 / dy, vb = 0.25 / (cosC[j] * A * s.dl), c0 = edge + j * R, top = j === NY - 1; let n = o + j * NX;
          for (let c = c0, e = c0 + NX; c < e; c++, n++) {
            const a = m + c, t = Tw[a], te = Tw[a + 1], u = uw[a], v = vw[a], vs = j ? vw[a - R] : 0, Ua = U[a], Uw = U[a - 1], Va = V[a], Vs = V[a - R], l = lp[c], le = lp[c + 1], ln1 = top ? l : lp[c + R], ls = j ? lp[c - R] : l, wt = W[a], wb = W[a + M], ip = 1 / pw[c], K = KAP * t * (1 + 0.608 * qw[a]);
            // Heat carried by wind, and warming where air is compressed
            const omega = -(lnk * sum[c] + alk * D[a]) * ip * idk + 0.5 * ((u * (le - l) + uw[a - 1] * (l - lp[c - 1])) * ix + (v * (ln1 - l) + vs * (l - ls)) * iy);
            dT[n] = -ip * (ia * (Ua * (te - t) + Uw * (t - Tw[a - 1]) + Va * (Tw[a + R] - t) + Vs * (t - Tw[a - R])) + h * (wb * (Tw[a + dn] - t) + wt * (t - Tw[a + up]))) + K * omega;
            // East-west wind: turning, pressure push, height push, vertical carry
            du[n] = 0.5 * (pvq[c] + pvq[c - R]) * (Va + V[a + 1] + Vs + V[a - R + 1]) * vb - (phi[a + 1] - phi[a] + ke[c + 1] - ke[c] + RD * 0.5 * (t + te) * (le - l)) * ix - 0.5 * h / pu[c] * ((wb + W[a + M + 1]) * (uw[a + dn] - u) + (wt + W[a + 1]) * (u - uw[a + up]));
            if (top) dv[n] = 0;
            else dv[n] = -0.125 * (pvq[c] + pvq[c - 1]) * (Ua + Uw + U[a + R] + U[a + R - 1]) * iy - (phi[a + R] - phi[a] + ke[c + R] - ke[c] + RD * 0.5 * (t + Tw[a + R]) * (ln1 - l)) * iy - 0.5 * h / pv[c] * ((wb + W[a + M + R]) * (vw[a + dn] - v) + (wt + W[a + R]) * (v - vw[a + up]));
            sum[c] += D[a] * dk;
          }
        }
        s.smoothPoles(k);
      }
      for (let j = 0, n = 0; j < NY; j++) for (let i = 0, c = edge + j * R; i < NX; i++) dps[n++] = dpw[c++];
      for (let j = 0; j < NY; j++) s.smoothRow(dps, j * NX, j);
    }

    moistureFlow(dt) { // second-order limited transport that never makes negative vapour; each face feeds only the cell it blows into
      if (this.fast) { this.fast.moist(dt); return; }
      const { NX, NY, L, N, R, M, edge, U, V, W, q, qw: Q, pw, area, ds, gain } = this;
      const face = (cr, up, x, to) => { if (cr > 0.9) cr = 0.9; const a = x - up, b = to - x, ab = a * b; return cr * (x + (ab > 0 ? (1 - cr) * ab / (a + b) : 0) - to); };
      for (let k = 0; k < L; k++) {
        const m = k * M, z = dt / ds[k], u1 = k ? m - M : m, u2 = k > 1 ? u1 - M : u1, d1 = k < L - 1 ? m + M : m, d2 = k < L - 2 ? d1 + M : d1; gain.fill(0);
        for (let j = 0; j < NY; j++) {
          const r = dt / area[j], rn = j < NY - 1 ? dt / area[j + 1] : 0, c0 = edge + j * R;
          for (let c = c0 - 1, e = c0 + NX; c < e; c++) { const a = m + c, f = U[a]; if (f > 0) gain[c + 1] += face(f * r / pw[c + 1], Q[a - 1], Q[a], Q[a + 1]); else if (f < 0) gain[c] += face(-f * r / pw[c], Q[a + 2], Q[a + 1], Q[a]); }
          for (let c = c0, e = c0 + NX; c < e; c++) {
            const a = m + c, x = Q[a]; let f = V[a]; if (f > 0) gain[c + R] += face(f * rn / pw[c + R], Q[a - R], x, Q[a + R]); else if (f < 0) gain[c] += face(-f * r / pw[c], Q[a + 2 * R], Q[a + R], x);
            f = W[a]; if (f > 0) gain[c] += face(f * z / pw[c], Q[u2 + c], Q[u1 + c], x); f = W[a + M]; if (f < 0) gain[c] += face(-f * z / pw[c], Q[d2 + c], Q[d1 + c], x);
          }
        }
        for (let j = 0, n = k * N; j < NY; j++) for (let i = 0, c = edge + j * R; i < NX; i++, c++, n++) { const x = Q[m + c] + gain[c]; q[n] = x > 1e-7 ? x : 1e-7; }
      }
    }

    step() {
      const s = this, nu = 0.06; s.tendencies();
      if (s.count % 2 === 0) s.moistureFlow(DT * 2);
      const dt = s.first ? DT : 2 * DT; s.first = false;
      for (const [now, old, d] of s.pairs) if (s.fast) s.fast.leap(now.byteOffset, old.byteOffset, d.byteOffset, dt, nu, now.length); else leap(now, old, d, dt, nu);
      s.count++; s.time += DT; s.hour = (s.hour + DT / 3600) % 24; s.doy = (s.doy + DT / 86400) % 365;
      if (s.count % NP === 0) s.physics();
    }

    // ---------- heat, moisture, surface ----------
    sea(now) { // sea temperature: observed month plus the response to the dials, sped up
      const s = this, { N, NX, NY, sst, sstC, sstMean, iceC, iceF, anom, dials } = s, m = (s.doy / 365 * 12 - 0.5 + 12) % 12, a = floor(m), b = (a + 1) % 12, f = m - a, season = min(2.2, sin(dials.tilt * PI / 180) / sin(23.4 * PI / 180));
      let mean = 0; for (let j = 0; j < NY; j++) mean += (s.sunNow[j] - s.sunRef[j]) * s.area[j] * NX / s.areaSum;
      const rate = now ? 1 : DTP / 86400 / 8, gh = 5.35 * log(dials.co2);
      for (let j = 0, c = 0; j < NY; j++) for (let i = 0; i < NX; i++, c++) {
        const ice0 = iceC[a * N + c] * (1 - f) + iceC[b * N + c] * f, base = sstMean[c] + (sstC[a * N + c] * (1 - f) + sstC[b * N + c] * f - sstMean[c]) * season;
        const force = 0.66 * (0.45 * (s.sunNow[j] - s.sunRef[j]) + 0.55 * mean) + gh * (1 + 0.5 * s.sinC[j] ** 2) - 0.08 * s.sunNow[j] * (iceF[c] - ice0) * (now ? 0 : 1);
        const eq = force / 2.1, soft = eq > 0 ? 14 * tanh(eq / 14) : 45 * tanh(eq / 45); anom[c] += (soft - anom[c]) * (now && s.time === 0 && !force ? 1 : now ? 0 : rate);
        const t = base + anom[c] + dials.sea, d = anom[c] + dials.sea; sst[c] = now ? t : sst[c] + (t - sst[c]) * min(1, DTP / 86400 / 2);
        const ice = d > 0 ? ice0 - d * 0.06 : max(ice0 * (season > 0.2 ? 1 : 0.9), clamp((272.6 - t) / 8, 0, 1) * (d < -0.3 ? 1 : 0)); iceF[c] = clamp(now ? ice : iceF[c] + (ice - iceF[c]) * min(1, DTP / 86400 / 2), 0, 1); if (iceF[c] < 0.02) iceF[c] = 0; if (sst[c] < 271.35) sst[c] = 271.35;
      }
    }

    physics() {
      const s = this, { N, NX, NY, L, E, W, T, q, u, v, p, ts, land, ds, sm, exn, SIG, dials, R, M: MW, edge, dryUp, half, mid0, mid1, rain: rainF, veg, zs, snow, soil, iceF, sst, drag, cloud, cloudHi, sinkW, mix1, mix2, sinC, cosC } = s;
      s.ub.set(u); s.vb.set(v); s.Tb.set(T);
      s.spin += clamp(dials.spin - s.spin, -DTP / 43200, DTP / 43200); s.mountains(); s.sea(false);
      const de = s.declination(), sd = sin(de), cd = cos(de), sun = S0 * dials.sun / 100, tp = s.tp, qr = s.qr, tau = new Float64Array(L), down = new Float64Array(L + 1), Bk = new Float64Array(L), cl = new Float64Array(L), gh = 0.2 * log(dials.co2), dir = s.spin < 0 ? -1 : 1;
      s.sub = [PI - dir * s.hour / 24 * 2 * PI, de]; // point with the sun overhead
      for (let j = 0, c = 0; j < NY; j++) for (let i = 0; i < NX; i++, c++) {
        const ps = p[c], b = (L - 1) * N + c, M = ps / G, w = (j * NX) + s.Wt[i], ub = (u[b] + u[(L - 1) * N + w]) / 2, vb = (v[b] + (j ? v[b - NX] : 0)) / 2;
        const wet = land[c] < 0.5, ice = wet && iceF[c] > 0.5, open = wet && !ice; let rain = 0;
        // Convection: relax unstable columns toward a moist adiabat, raining out the surplus
        sinkW[c] += (W[4 * MW + edge + j * R + i] - sinkW[c]) * DTP / 86400; const ent = TUNE.ent * clamp(1 + TUNE.sink * sinkW[c], 0.5, 3); // sinking air smothers storms, rising air helps them
        let t = T[b], qq = q[b], P = ps * sm[L - 1], kt = L, sat = false; tp[L - 1] = t;
        for (let k = L - 2; k >= 1; k--) {
          const P2 = ps * sm[k], a = k * N + c;
          if (!sat) { const td = t * dryUp[k]; if (qsat(td, P2) < qq) sat = true; else t = td; }
          if (sat) { const n = 2, dl = half[k]; for (let z = 0; z < n; z++) { const pm = P * (z ? mid1[k] : mid0[k]), r = qsat(t, pm); let g = RD * t / CP * (1 + LV * r / (RD * t)) / (1 + LV * LV * r * 0.622 / (CP * RD * t * t)); const th = t + g * dl / 2, r2 = qsat(th, pm); g = RD * th / CP * (1 + LV * r2 / (RD * th)) / (1 + LV * LV * r2 * 0.622 / (CP * RD * th * th)); t += g * dl; } }
          if (sat) { const a1 = k * N + c; t -= ent * LV / CP * max(0, qsat(T[a1], P2) - q[a1]); } // rising air mixes with its surroundings, so dry air stifles storms
          tp[k] = t; P = P2;
          if (t > T[a] - 0.1) kt = k; else if (sat) break;
        }
        if (sat && kt < L - 1) {
          let Pq = 0, Pt = 0; const rh = TUNE.rh; for (let k = kt; k < L; k++) { const a = k * N + c; qr[k] = rh * qsat(tp[k], ps * sm[k]); Pq += (q[a] - qr[k]) * ds[k]; Pt += (tp[k] - T[a]) * CP / LV * ds[k]; }
          if (Pt > 0) {
            while (Pq <= 0 && kt < L - 2) { const a = kt * N + c; Pq -= (q[a] - qr[kt]) * ds[kt]; Pt -= (tp[kt] - T[a]) * CP / LV * ds[kt]; kt++; }
            const span = SIG[L] - SIG[kt], r = DTP / TUNE.tau; let shT, shQ = 0; if (Pq > 0 && Pt > 0) { shT = (Pq - Pt) * LV / CP / span; rain += Pq * M * r; } else { shT = -Pt * LV / CP / span; shQ = Pq / span; }
            for (let k = kt; k < L; k++) { const a = k * N + c; T[a] += (tp[k] + shT - T[a]) * r; q[a] = max(1e-7, q[a] + (qr[k] + shQ - q[a]) * r); }
          }
        }
        // Large-scale condensation, with some rain evaporating on the way down
        let fall = 0, lowC = 0, midC = 0, hiC = 0;
        for (let k = 0; k < L; k++) {
          const a = k * N + c, pk = ps * sm[k]; let qs = qsat(T[a], pk);
          if (q[a] > qs) { const x = (q[a] - qs) / (1 + LV * LV * qs / (CP * 461.5 * T[a] * T[a])); q[a] -= x; T[a] += LV / CP * x; fall += x * ds[k] * M; }
          else if (fall > 0 && q[a] < 0.85 * qs) { const x = min(fall / (ds[k] * M), 0.25 * (0.85 * qs - q[a]) / (1 + LV * LV * qs / (CP * 461.5 * T[a] * T[a]))); q[a] += x; T[a] -= LV / CP * x; fall -= x * ds[k] * M; }
          const rh = q[a] / qs, rc = k > 6 ? 0.82 : 0.72, f = clamp((rh - rc) / (1 - rc), 0, 1); cl[k] = f * f; if (k > 6) lowC = max(lowC, cl[k]); else if (k > 3) midC = max(midC, cl[k]); else if (k > 0) hiC = max(hiC, cl[k]);
        }
        rain += fall; const rate = rain * 86400 / DTP; rainF[c] += (rate - rainF[c]) * 0.15;
        if (open) { const inv = T[(L - 3) * N + c] / exn[L - 3] - ts[c] * (1e5 / ps) ** KAP; lowC = max(lowC, clamp((inv - 11) / 14, 0, 0.75)); }
        hiC = max(hiC, clamp(rainF[c] / 22, 0, 0.7)); midC = max(midC, clamp(rainF[c] / 30, 0, 0.6));
        const ct = 1 - (1 - 0.75 * lowC) * (1 - 0.8 * midC) * (1 - 0.55 * hiC); const quick = s.count <= NP ? 1 : 0.2; cloud[c] += (ct - cloud[c]) * quick; cloudHi[c] += (max(hiC, midC) - cloudHi[c]) * quick;
        // Sunlight
        const mu = max(0, sinC[j] * sd + cosC[j] * cd * cos((i + 0.5) * s.dl - s.sub[0])), warm = ts[c] - 273.15, snowy = land[c] > 0.5 ? clamp(snow[c] / 12, 0, 1) : 0;
        const alb = ice ? (warm > -1 ? 0.5 : 0.65) : wet ? 0.07 : (0.32 - 0.17 * veg[c]) * (1 - snowy) + snowy * (0.72 - 0.3 * veg[c]);
        const S = sun * mu, abs1 = 0.2, sfcDown = S * (1 - abs1 - 0.06) * (1 - 0.56 * cloud[c]), swNet = sfcDown * (1 - alb);
        // Infrared, one broad band: vapour, greenhouse gas and cloud all trap heat
        down[0] = 0; for (let k = 0; k < L; k++) { const a = k * N + c, t4 = T[a] * T[a]; Bk[k] = SB * t4 * t4; tau[k] = exp(-(0.8678 + 1997.9 * q[a] + gh + (k > 0 ? 1.1 * cl[k] + 0.9 * cloud[c] * (k > 5 ? 1 : 0.35) : 0)) * ds[k] * ps * 1e-5); down[k + 1] = down[k] * tau[k] + Bk[k] * (1 - tau[k]); }
        // Surface exchange
        const spd = sqrt(ub * ub + vb * vb + 9), tl = T[b] / exn[L - 1], stable = tl > ts[c] ? 1 / (1 + 6 * (tl - ts[c]) / spd) : 1, rho = ps / (RD * T[b]);
        const ch = (wet ? 0.0013 : 0.0035) * stable * spd * rho, beta = wet ? 1 : snow[c] > 1 ? 0.7 : min(1, soil[c] / 100) * (0.35 + 0.65 * veg[c]);
        drag[c] = (wet ? TUNE.cdSea : TUNE.cdLand + 0.004 * min(1, zs[c] / 1500)) * spd * rho * G / (ps * ds[L - 1]) * (stable > 0.5 ? 1 : 0.7);
        const qg = qsat(ts[c], ps), ev = ch * beta * (qg - q[b]), LE = max(-2e-5, ev) * LV;
        if (open) ts[c] = sst[c];
        else {
          const C = ice ? 3e5 : snowy > 0.5 ? 2.5e5 : 4e5, hold = ice ? 2.5 : 0, t3 = ts[c] * ts[c] * ts[c], dq = LV * ch * beta * qg * LV / (461.5 * ts[c] * ts[c]);
          let d = (swNet + down[L] - SB * t3 * ts[c] - ch * CP * (ts[c] - tl) - LE + hold * (271.3 - ts[c])) / (C / DTP + 4 * SB * t3 + ch * CP + (LE > 0 ? dq : 0) + hold);
          if ((ice || snow[c] > 1) && ts[c] + d > 273.15) { if (!ice) snow[c] = max(0, snow[c] - (ts[c] + d - 273.15) * C / 3.34e5 - (snow[c] < 5e3 ? 0.05 : 0)); d = 273.15 - ts[c]; }
          ts[c] = clamp(ts[c] + d, 150, 350);
        }
        const lost = LE / LV * DTP, H = ch * CP * (ts[c] - tl) * DTP / (M * ds[L - 1] * CP); T[b] += clamp(H, -8, 8); q[b] = max(1e-7, q[b] + lost / (M * ds[L - 1]));
        if (!wet) { if (T[b] < 272.5) snow[c] = min(9e3, snow[c] + rain); else soil[c] += rain; if (snow[c] < 1) soil[c] = clamp(soil[c] - max(0, lost), 0, 150); }
        // Apply infrared and sunlight to the air
        let up = SB * ts[c] ** 4, heat = 0; const wv = S * abs1;
        for (let k = L - 1; k >= 0; k--) { const a = k * N + c, up2 = up * tau[k] + Bk[k] * (1 - tau[k]), net = up - up2 + down[k] - down[k + 1] + wv * (k ? ds[k] : ds[k] * 1.5); heat = net * DTP / (M * ds[k] * CP); T[a] = clamp(T[a] + clamp(heat, -4, 4), 150, 345); up = up2; }
        s.olr = up;
        // Stirring near the ground: strong when the surface is warm, weak when the air is stable. Vapour stops rising into air that is already damp
        for (const [k, mx, amt] of [[L - 1, mix1, TUNE.mix], [L - 2, mix2, 0.25]]) { const a = k * N + c, th = T[a] / exn[k], t2 = T[a - N] / exn[k - 1]; mx[c] = amt * (t2 < th + 0.5 ? 1 : 1 / (1 + (t2 - th) * 1.2)); const m = ds[k] * ds[k - 1] / (ds[k] + ds[k - 1]) * mx[c], dth = (t2 - th) * m, dq = (q[a - N] - q[a]) * m * (k === L - 2 ? clamp((TUNE.wet - q[a - N] / qsat(T[a - N], ps * sm[k - 1])) / 0.3, 0, 1) : 1); T[a] += dth / ds[k] * exn[k]; T[a - N] -= dth / ds[k - 1] * exn[k - 1]; q[a] = max(1e-7, q[a] + dq / ds[k]); q[a - N] = max(1e-7, q[a - N] - dq / ds[k - 1]); }
        for (let k = L - 2; k > 0; k--) { const a = k * N + c, x = T[a] / exn[k], y = T[a - N] / exn[k - 1]; if (y < x) { const m = (x * ds[k] + y * ds[k - 1]) / (ds[k] + ds[k - 1]); T[a] = m * exn[k]; T[a - N] = m * exn[k - 1]; } }
      }
      s.friction(); s.smooth(); s.mixPoles(); s.hurricanes();
      for (const n of ['u', 'v', 'T']) { const a = s[n], o = s[n + 'b'], m = s[n + 'm']; for (let c = 0; c < a.length; c++) m[c] += a[c] - o[c]; }
    }

    friction() {
      const s = this, { N, NX, NY, L, E, ds } = s;
      for (const [f, dir] of [[s.u, 0], [s.v, 1]]) for (let j = 0, c = 0; j < NY - dir; j++) for (let i = 0; i < NX; i++, c++) {
        const o = dir ? c + NX : j * NX + E[i], b = (L - 1) * N + c; f[b] /= 1 + DTP * (s.drag[c] + s.drag[o]) / 2;
        for (const [k, mx] of [[L - 1, s.mix1], [L - 2, s.mix2]]) { const a = k * N + c, d = (f[a - N] - f[a]) * (mx[c] + mx[o]) / 2 * ds[k] * ds[k - 1] / (ds[k] + ds[k - 1]); f[a] += d / ds[k]; f[a - N] -= d / ds[k - 1]; }
        // Breaking waves cap extreme winds; tighter beside the poles, where the grid cannot carry air straight across
        const e = min(j, NY - 1 - j), cap = e < 2 ? 22 : e < 5 ? 40 : 65; for (let k = 0; k < L; k++) { const a = k * N + c, x = abs(f[a]); if (x > cap) f[a] /= 1 + (x - cap) / cap * (e < 5 ? 1.2 : 0.35); }
        f[c] *= 1 - DTP / 86400 / TUNE.top; f[N + c] *= 1 - DTP / 86400 / (TUNE.top * 7);
      }
    }

    smooth() { // remove ripples only one or two cells wide
      const s = this, { NX, NY, L, N, R, edge, zs, sm, uw: r } = s, w = TUNE.kd / 4; if (s.fast) { s.fast.ripple(w); return; }
      for (const f of [s.u, s.v, s.T]) for (let k = 0; k < L; k++) {
        const o = k * N, terr = f === s.T ? 0.0065 * sm[k] : 0, ny = f === s.v ? NY - 1 : NY; s.pad(f, o, r, 0); if (terr) { s.pad(zs, 0, s.vw, 0); for (let c = 0, z = s.vw, e = s.M; c < e; c++) r[c] += terr * z[c]; }
        for (let j = 0, n = o; j < ny; j++) for (let c = edge + j * R, e = c + NX, mid = j > 1 && j < ny - 2; c < e; c++, n++) {
          let d = r[c + 2] + r[c - 2] - 4 * (r[c + 1] + r[c - 1]) + 6 * r[c]; if (mid) d += r[c + 2 * R] + r[c - 2 * R] - 4 * (r[c + R] + r[c - R]) + 6 * r[c]; f[n] -= w * d;
        }
      }
    }

    mixPoles() { // cells touching the poles are only a few km wide, so real air would blend across them within minutes
      const s = this, { NX, NY, N, L } = s;
      for (const f of [s.T, s.q]) for (let k = 0; k < L; k++) for (const j of [0, NY - 1]) { const a = k * N + j * NX; let m = 0; for (let i = 0; i < NX; i++) m += f[a + i] / NX; for (let i = 0; i < NX; i++) f[a + i] += 0.5 * (m - f[a + i]); }
    }

    mountains() { // raise or flatten the land over a couple of days, keeping total air the same
      const s = this, want = s.dials.mount; if (abs(want - s.mountNow) < 1e-6) return;
      const step = clamp(want - s.mountNow, -DTP / 172800, DTP / 172800); s.mountNow += step;
      for (let c = 0; c < s.N; c++) { const dz = s.z0[c] * step; s.zs[c] += dz; const f = exp(-G * dz / (RD * (s.T[(s.L - 1) * s.N + c] + 0.003 * s.zs[c]))); s.p[c] *= f; s.pm[c] *= f; }
      const f = s.mass0 / s.mass(); for (let c = 0; c < s.N; c++) { s.p[c] *= f; s.pm[c] *= f; }
    }

    // ---------- hurricanes: separate objects carried by the wind, because a cell is wider than their core ----------
    rand() { this.seed = (this.seed * 16807) % 2147483647; return this.seed / 2147483647; }
    cell(lat, lon) { const { NX, NY } = this; return clamp(floor((lat / PI + 0.5) * NY), 0, NY - 1) * NX + ((floor(lon / (2 * PI) * NX) % NX) + NX) % NX; }
    around(lat, lon) { // average conditions within about 700 km
      const s = this, { NX, NY, L, N } = s, o = { sst: 0, u: 0, v: 0, us: 0, vs: 0, rh: 0, land: s.land[s.cell(lat, lon)] }; let w = 0, ws = 0;
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
        const la = lat + a * 0.07, c = s.cell(clamp(la, -1.55, 1.55), lon + b * 0.07 / max(0.2, cos(lat))), g = a || b ? a && b ? 0.5 : 0.75 : 1; w += g;
        if (s.land[c] < 0.5) { o.sst += g * s.sst[c]; ws += g; }
        for (const [k, f] of [[4, 0.3], [5, 0.3], [6, 0.25], [7, 0.15]]) { o.u += g * f * s.u[k * N + c]; o.v += g * f * s.v[k * N + c]; }
        o.us += g * (s.u[2 * N + c] - s.u[7 * N + c]); o.vs += g * (s.v[2 * N + c] - s.v[7 * N + c]); o.rh += g * min(1, s.q[5 * N + c] / qsat(s.T[5 * N + c], s.p[c] * s.sm[5]));
      }
      for (const k of ['u', 'v', 'us', 'vs', 'rh']) o[k] /= w; o.sst = ws ? o.sst / ws - 273.15 : 0; o.shear = hypot(o.us, o.vs); return o;
    }
    addStorm(lat, lon, v = 20) { if (this.storms.length > 11) this.storms.shift(); const m = { id: this.nextId++, lat, lon, v, peak: v, age: 0, landed: false, track: [[lat, lon, v]] }, e = this.around(lat, lon); m.env = { sst: e.sst, shear: e.shear, rh: e.rh, limit: 0, spin: 0, land: e.land > 0.5 }; this.storms.push(m); return m; }
    hurricanes() {
      const s = this, d = DTP / 86400;
      for (const m of s.storms) {
        const e = s.around(m.lat, m.lon), f = 2 * OMEGA * s.spin * sin(m.lat), sg = m.lat < 0 ? -1 : 1, turn = min(1, abs(s.spin));
        const limit = e.sst > 26 ? 28.2 + 55.8 * exp(0.1813 * (min(e.sst, 30.5) - 30)) : 0;
        const dry = clamp((e.rh - 0.15) / 0.35, 0.3, 1), calm = clamp(1 - (e.shear - 7) / 24, 0, 1), spin = clamp((abs(f) - 5e-6) / 8e-6, 0, 1), goal = limit * dry * calm * spin;
        const over = e.land > 0.5; m.v += (over ? (6 - m.v) / 0.55 : (goal - m.v) / (goal > m.v ? 2.2 : 1.6)) * d;
        if (over && m.v > 17) m.landed = true; m.peak = max(m.peak, m.v); m.age += d; m.env = { sst: e.sst, shear: e.shear, rh: e.rh, limit, spin, land: over };
        const u = e.u - 1 * turn, v = e.v + 1.6 * turn * sg; m.u = u; m.w = v;
        m.lat = clamp(m.lat + v * DTP / A, -1.45, 1.45); m.lon = (m.lon + u * DTP / (A * cos(m.lat)) + 2 * PI) % (2 * PI);
        const t = m.track[m.track.length - 1]; if (abs(t[0] - m.lat) + abs(((t[1] - m.lon + 3 * PI) % (2 * PI)) - PI) > 0.02) { m.track.push([m.lat, m.lon, m.v]); if (m.track.length > 120) m.track.shift(); }
      }
      s.storms = s.storms.filter(m => m.v > 11 && m.age < 40);
      if (s.wild === false || s.storms.length > 6 || s.count % (NP * 4)) return;
      for (let n = 0; n < 24; n++) { // look for warm, moist, calm, spinning spots
        const la = (6 + 16 * s.rand()) * PI / 180 * (s.rand() < 0.5 ? -1 : 1), lo = s.rand() * 2 * PI, x = s.rand(), c = s.cell(la, lo); if (s.land[c] > 0.5 || s.sst[c] < 300) continue;
        const e = s.around(la, lo), z = ((s.v[7 * s.N + s.cell(la, lo + 0.1)] - s.v[7 * s.N + s.cell(la, lo - 0.1)]) - (s.u[7 * s.N + s.cell(la + 0.1, lo)] - s.u[7 * s.N + s.cell(la - 0.1, lo)])) * Math.sign(la * s.spin);
        if (e.sst < 26.7 || e.shear > 13 || e.rh < 0.35 || z < 2 || abs(s.spin) < 0.2) continue;
        if (x < 0.017 && !s.storms.some(m => hypot(m.lat - la, m.lon - lo) < 0.3)) { s.addStorm(la, lo, 16); break; }
      }
    }

    // Brush: lat, lon in radians, size in km, push in m/s
    paint(lat, lon, kind, amt, size = 1100, du = 0, dv = 0) {
      const s = this, { NX, NY, N, L } = s, x0 = cos(lat) * cos(lon), y0 = cos(lat) * sin(lon), z0 = sin(lat);
      for (let j = 0; j < NY; j++) if (abs(s.lat[j] - lat) * A / 1000 < size * 2.6) for (let i = 0, c = j * NX; i < NX; i++, c++) {
        const l = (i + 0.5) * s.dl, d = Math.acos(clamp(s.cosC[j] * (x0 * cos(l) + y0 * sin(l)) + s.sinC[j] * z0, -1, 1)) * A / 1000 / size, g = exp(-d * d) * amt; if (g < 0.004) continue;
        if (kind === 'warm' || kind === 'cool') { const t = kind === 'warm' ? 6 * g : -6 * g; for (let k = 3; k < L; k++) { s.T[k * N + c] += t; s.Tm[k * N + c] += t; } s.ts[c] += t; if (s.land[c] < 0.5) { s.anom[c] += t * 0.6; s.sst[c] = clamp(s.sst[c] + t * 0.6, 271.35, 309); } }
        else if (kind === 'moisten') for (let k = 3; k < L; k++) { const a = k * N + c, m = qsat(s.T[a], s.p[c] * s.sm[k]) * 1.02; s.q[a] += max(0, m - s.q[a]) * min(1, 3 * g); }
        else if (kind === 'dry') for (let k = 2; k < L; k++) s.q[k * N + c] *= 1 - min(0.9, 1.5 * g);
        else if (kind === 'push') for (let k = 2; k < L; k++) { const a = k * N + c; s.u[a] = clamp(s.u[a] + du * g, -70, 70); s.um[a] = clamp(s.um[a] + du * g, -70, 70); if (j < NY - 1) { s.v[a] = clamp(s.v[a] + dv * g, -60, 60); s.vm[a] = clamp(s.vm[a] + dv * g, -60, 60); } }
      }
    }

    slp(c) { const T0 = this.T[(this.L - 1) * this.N + c] + 2, z = this.zs[c], t = min(T0 + 0.00325 * z, 292 + 0.001 * z); return this.p[c] * exp(G * z / (RD * t)); }
    airTemp(c) { const b = (this.L - 1) * this.N + c; return 0.5 * this.ts[c] + 0.5 * this.T[b] / this.exn[this.L - 1]; }

    // Fields for drawing and reading, all at cell centres
    snapshot() {
      const s = this, { N, NX, NY, L, Wt } = s, mk = () => new Float32Array(N), o = { time: s.time, doy: s.doy, hour: s.hour, sub: s.sub || [PI, s.declination()], spin: s.spin, dials: Object.assign({}, s.dials) };
      for (const n of ['slp', 'u', 'v', 'uj', 'vj', 'u5', 'v5', 'temp', 'cloud', 'cloudHi', 'rain', 'ice', 'snow', 'sst', 'q', 'rh', 't5', 'ground', 'zs', 'drag']) o[n] = mk();
      const b = (L - 1) * N, m = 4 * N, h = 2 * N; let gt = 0, w = 0;
      for (let j = 0, c = 0; j < NY; j++) for (let i = 0; i < NX; i++, c++) {
        const x = j * NX + Wt[i], ax = (k, f) => (f[k + c] + f[k + x]) / 2, ay = (k, f) => (f[k + c] + (j ? f[k + c - NX] : 0)) / 2;
        o.slp[c] = s.slp(c) / 100; o.u[c] = ax(b, s.u); o.v[c] = ay(b, s.v); o.uj[c] = ax(h, s.u); o.vj[c] = ay(h, s.v); o.u5[c] = ax(m, s.u); o.v5[c] = ay(m, s.v);
        o.temp[c] = s.airTemp(c) - 273.15; o.cloud[c] = s.cloud[c]; o.cloudHi[c] = s.cloudHi[c]; o.rain[c] = s.rain[c]; o.ice[c] = s.land[c] < 0.5 ? s.iceF[c] : 0; o.snow[c] = s.snow[c]; o.sst[c] = s.sst[c] - 273.15; o.ground[c] = s.ts[c] - 273.15;
        o.q[c] = s.q[b + c] * 1000; o.rh[c] = 100 * min(1, s.q[b + c] / qsat(s.T[b + c], s.p[c] * s.sm[L - 1])); o.t5[c] = s.T[m + c] - 273.15; o.zs[c] = s.zs[c]; o.drag[c] = s.drag[c]; gt += o.temp[c] * s.area[j]; w += s.area[j];
      }
      o.mean = gt / w; o.storms = s.storms.map(m => ({ id: m.id, lat: m.lat, lon: m.lon, v: m.v, peak: m.peak, age: m.age, landed: m.landed, u: m.u || 0, w: m.w || 0, env: m.env, track: m.track.slice() })); return o;
    }
    // Everything needed to carry on elsewhere from this moment; the Region view runs its own copy of the planet
    save() { const o = { start: this.start, dials: { ...this.dials }, arrays: {} }; for (const n of SAVED) o.arrays[n] = Float32Array.from(this[n]); for (const n of ['doy', 'hour', 'time', 'count', 'spin', 'mountNow']) o[n] = this[n]; return o; }
    resume(o) { const s = this; s.reset(o.start, o.dials); for (const n of SAVED) s[n].set(o.arrays[n]); for (const n of ['doy', 'hour', 'time', 'count', 'spin', 'mountNow']) s[n] = o[n]; s.first = false; s.annual(o.dials.tilt, o.dials.sun, s.sunNow); s.mass0 = s.mass(); s.wild = false; }
    ok() { for (let c = 0; c < this.N; c += 7) if (!(this.p[c] > 2e4 && this.p[c] < 1.3e5)) return false; for (let c = 0; c < this.u.length; c += 11) if (!(abs(this.u[c]) < 300)) return false; return true; }
  }
  // Keeps the model running at a chosen pace and hands out snapshots
  class Runner {
    constructor(earth, post, slice) { this.earth = earth; this.post = post; this.slice = slice; this.rate = 0; this.owed = 0; this.dirty = true; this.last = 0; this.sent = 0; this.tag = 0; this.tick = this.tick.bind(this); }
    tell(m) {
      const r = this;
      if (m.cmd === 'load') { if (r.sim) r.sim.reset(m.start, m.dials); else r.sim = new GlobeSim(r.earth, m.start, m.dials); r.sim.wild = m.wild !== false; for (const s of m.storms || []) r.sim.addStorm(...s); r.start = m; r.tag = m.tag; r.owed = 0; r.sent = 0; }
      else if (m.cmd === 'save') { if (r.sim) r.post({ saved: r.sim.save(), tag: r.tag }); return; }
      else if (m.cmd === 'rate') { r.rate = m.v; r.owed = 0; } else if (m.cmd === 'set') r.sim.set(m.k, m.v);
      else if (m.cmd === 'paint') r.sim.paint(m.lat, m.lon, m.kind, m.amt, m.size, m.du, m.dv); else if (m.cmd === 'storm') r.sim.addStorm(m.lat, m.lon, m.v);
      r.dirty = true; if (!r.on) { r.on = true; r.last = Date.now(); r.tick(); }
    }
    tick() {
      const r = this, s = r.sim, t = Date.now(); setTimeout(r.tick, 4); if (!s) return;
      r.owed = min(r.owed + (t - r.last) / 1000 * r.rate * 3600 / DT, 40); r.last = t;
      while (r.owed >= 1 && Date.now() - t < r.slice) { s.step(); r.owed--; r.dirty = true; }
      if (r.dirty && t - r.sent > 110) { if (!s.ok()) { const d = Object.assign({}, s.dials); s.reset(s.start, d); s.recovered = true; } r.sent = t; r.dirty = false; const o = s.snapshot(); o.tag = r.tag; o.recovered = s.recovered; s.recovered = false; r.post(o); }
    }
  }
  Object.assign(GlobeSim, { Runner, DEFAULTS, TUNE, DT, OMEGA, qsat, unpack });
  if (typeof importScripts === 'function' && typeof document === 'undefined' && !root.REGION_WORKER) { // running as a background worker
    importScripts('earth.js', 'globe-kernel.js');
    const run = new Runner(root.EARTH, o => root.postMessage(o, Object.values(o).filter(v => v instanceof Float32Array).map(v => v.buffer)), 60);
    root.onmessage = e => run.tell(e.data);
  }
  if (typeof module !== 'undefined') { require('./globe-kernel.js'); module.exports = GlobeSim; } else root.GlobeSim = GlobeSim;
})(typeof self !== 'undefined' ? self : globalThis);
