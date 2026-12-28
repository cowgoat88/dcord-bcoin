/* Regional atmosphere: hydrostatic flow over real terrain on a limited area, about 15 km cells and 12 levels.
   u sits on the east face of each cell, v on the north face; everything else at centres. Level 0 is the top.
   Vertical coordinate sigma = pressure / surface pressure. Outside weather enters through the outer cells.
   Plain script: defines RegionSim (page), runs itself as a worker, or module.exports (Node). */
(function (root) {
  'use strict';
  const { sin, cos, exp, log, sqrt, abs, min, max, floor, PI, hypot } = Math;
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const G = 9.80665, RD = 287, CP = 1004.6, KAP = RD / CP, LV = 2.5e6, LF = 3.34e5, SB = 5.67e-8, A = 6.371e6, OMEGA = 7.292e-5, S0 = 1361;
  const SIG = [0, 0.07, 0.17, 0.29, 0.42, 0.55, 0.67, 0.78, 0.885, 0.925, 0.958, 0.983, 1], L = 12;
  const DT = 24, NQ = 5, NP = 10, RIM = 9; // airflow step, s; water carried every NQ steps, physics every NP
  const PI0 = 1e5, TA = 200, TB = 88, TE = 0.737; // reference air: T = TA + TB (p / 1000 hPa)^TE

  const ES = new Float64Array(2002); for (let i = 0; i < 2002; i++) { const c = 150 + i / 10 - 273.15; ES[i] = c < -100 ? 1e-3 : 610.94 * exp(17.625 * c / (c + 243.04)); }
  const qsat = (T, p) => { const x = clamp((T - 150) * 10, 0, 2000), i = x | 0, e = min(ES[i] + (x - i) * (ES[i + 1] - ES[i]), 0.4 * p); return 0.622 * e / (p - 0.378 * e); };
  const bytes = d => { const s = atob(d), b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); return b; };
  const unpack = f => { const a = new ({ Int8Array, Uint8Array, Int16Array }[f.t])(bytes(f.d).buffer), o = new Float32Array(a.length); for (let i = 0; i < a.length; i++) o[i] = a[i] * f.s + f.o; return o; };

  const DEFAULTS = { sun: 100, co2: 1, sea: 0, moist: 100, mount: 1, spin: 1 };
  // Tuned against station records; see tools/region-score.js
  const TUNE = { tau: 5400, ent: 0.4, auto: 1e-3, crit: 3e-4, critIce: 5e-5, patchy: 0.8, drying: 0.08, snowFall: 1.2, rainFall: 6, evap: 1, z0land: 0.1, z0tree: 0.6, soil: 0.76, wilt: 0.29, kg: 5, store: 0.7, gust: 1.5, kh: 1, div: 0.06, cloudIR: 90, window: 0.24, damp: 30000, thick: 2.5 };

  // Compiled versions of flow, carry and edge. Every array then lives in the kernel's memory. Null where WebAssembly is not allowed.
  const KERNEL = ['u', 'v', 'X', 'q', 'qc', 'qr', 'p', 'lp', 'pT', 'U', 'V', 'D', 'W', 'phi', 'Tv', 'dps', 'dX', 'du', 'dv', 'dX1', 'du1', 'dv1', 'aU', 'aV', 'aW', 'zs', 'sum', 'phS', 'area', 'dxC', 'dxV', 'fC', 'fV', 'tanC', 'tanV', 'ds', 'ln', 'al', 'sm737', 'sig', 'p0', 'fl', 'm0', 'm1', 'pull', 'rimF', 'e0', 'e1', 'tmp'];
  function kernel(N) {
    if (RegionSim.plain || !root.REGION_KERNEL) return null;
    try {
      const pages = Math.ceil(N * L * 8 * 36 / 65536) + 16, memory = new WebAssembly.Memory({ initial: pages, maximum: pages }), x = new WebAssembly.Instance(new WebAssembly.Module(bytes(root.REGION_KERNEL)), { env: { memory } }).exports; let at = x.heap() + 63 & ~63;
      return { x, F(n) { const a = new Float64Array(memory.buffer, at, n); at += n * 8 + 63 & ~63; return a; }, link(s) { const t = new Uint32Array(memory.buffer, x.table(), KERNEL.length); KERNEL.forEach((n, i) => { if (s[n].buffer !== memory.buffer) throw Error(n + " is outside kernel memory"); t[i] = s[n].byteOffset; }); } };
    } catch (e) { RegionSim.why = e.message; return null; }
  }

  class RegionSim {
    /* region: geography from regions/<name>.js. outer: outside weather, see Outer below. */
    constructor(region, outer, dials) {
      const s = this, { NX, NY } = region, N = NX * NY, wasm = kernel(N), F = wasm ? wasm.F : n => new Float64Array(n); s.region = region; s.fast = wasm && wasm.x; s.link = wasm && wasm.link;
      Object.assign(s, { NX, NY, L, N });
      const dl = region.dlon * PI / 180, dp = region.dlat * PI / 180; s.dy = A * dp;
      s.lat = F(NY); s.dxC = F(NY); s.dxV = F(NY); s.area = F(NY); s.fC = F(NY); s.fV = F(NY); s.tanC = F(NY); s.tanV = F(NY); s.lon = F(NX);
      for (let i = 0; i < NX; i++) s.lon[i] = (region.west + (i + 0.5) * region.dlon) * PI / 180;
      for (let j = 0; j < NY; j++) { const p = (region.south + (j + 0.5) * region.dlat) * PI / 180, n = p + dp / 2; s.lat[j] = p; s.dxC[j] = A * cos(p) * dl; s.dxV[j] = A * cos(n) * dl; s.area[j] = A * A * dl * (sin(n) - sin(p - dp / 2)); s.fC[j] = 2 * OMEGA * sin(p); s.fV[j] = 2 * OMEGA * sin(n); s.tanC[j] = Math.tan(p) / A; s.tanV[j] = Math.tan(n) / A; }
      s.sig = F(L + 1); s.sig.set(SIG); s.ds = F(L); s.sm = F(L); s.ln = F(L); s.al = F(L); s.sm737 = F(L);
      for (let k = 0; k < L; k++) { s.ds[k] = SIG[k + 1] - SIG[k]; s.sm[k] = (SIG[k + 1] + SIG[k]) / 2; s.ln[k] = k ? log(SIG[k + 1] / SIG[k]) : 0; s.al[k] = k ? 1 - SIG[k] / s.ds[k] * s.ln[k] : log(2); s.sm737[k] = s.sm[k] ** TE; }
      // X is temperature above the reference air. Working with the difference keeps still air still beside steep slopes
      for (const n of ['u', 'v', 'X', 'du', 'dv', 'dX', 'du1', 'dv1', 'dX1', 'U', 'V', 'D', 'phi', 'Tv', 'q', 'qc', 'qr', 'T', 'aU', 'aV']) s[n] = F(N * L);
      s.W = F(N * (L + 1)); s.aW = F(N * (L + 1)); s.fl = F(N * (L + 1)); s.m0 = F(N * L); s.m1 = F(N * L);
      for (const n of ['p', 'lp', 'dps', 'pe', 'pT', 'phS', 'sum', 'p0', 'zs', 'ts', 'deep', 'soil', 'snow', 'sst', 'z0', 'rain', 'rate', 'snowRate', 'cloud', 'cloudLow', 'cloudHi', 'pbl', 't2', 'q2', 'w10', 'sun', 'tmp']) s[n] = F(N);
      s.land = unpack(region.land); s.forest = unpack(region.forest); s.grass = unpack(region.grass); s.zReal = unpack(region.zs); s.sstMonth = unpack(region.sst);
      s.rim = []; for (let c = 0; c < N; c++) { const i = c % NX, j = c / NX | 0, d = min(i, j, NX - 1 - i, NY - 1 - j); if (d < RIM) s.rim.push(c); } s.rim = Int32Array.from(s.rim);
      s.pull = F(s.rim.length); s.rim.forEach((c, n) => { const i = c % NX, j = c / NX | 0, d = min(i, j, NX - 1 - i, NY - 1 - j); s.pull[n] = d < 2 ? 1 : 0.12 * exp(-(d - 2) / 1.6); });
      s.rimF = F(s.rim.length); s.rimF.set(s.rim); s.e0 = F(s.rim.length * (1 + 3 * L)); s.e1 = F(s.rim.length * (1 + 3 * L)); if (s.link) s.link(s);
      s.reset(outer, dials);
    }

    reset(outer, dials) {
      const s = this, { N, NX, NY, region } = s; s.dials = Object.assign({}, DEFAULTS, dials); s.outer = outer || s.outer; const o = s.outer;
      s.time = 0; s.count = 0; s.start = o.start; s.mount = s.dials.mount;
      for (let j = 0; j < NY; j++) { s.fC[j] = 2 * OMEGA * sin(s.lat[j]) * s.dials.spin; s.fV[j] = 2 * OMEGA * sin(s.lat[j] + region.dlat * PI / 360) * s.dials.spin; }
      for (let c = 0; c < N; c++) { s.zs[c] = s.zReal[c] * s.mount; s.z0[c] = s.land[c] > 0.5 ? TUNE.z0land * 0.3 + TUNE.z0tree * s.forest[c] + min(0.4, s.zs[c] / 4000) : 2e-4; }
      const b = o.columns(0, s); for (const n of ['u', 'v', 'q']) s[n].set(b[n]); s.p.set(b.p); s.reference(); for (let c = 0; c < N * L; c++) s.X[c] = b.T[c];
      for (let k = 0; k < L; k++) for (let c = 0; c < N; c++) { s.X[k * N + c] -= TA + s.pT[c] * s.sm737[k]; s.q[k * N + c] = max(1e-7, s.q[k * N + c]); }
      for (const n of ['qc', 'qr', 'du1', 'dv1', 'dX1', 'aU', 'aV', 'aW', 'rain', 'rate', 'snowRate', 'cloud', 'cloudLow', 'cloudHi']) s[n].fill(0);
      s.edges = [b, o.columns(min(1, o.count - 1), s)]; s.edgeAt = s.lastAt = 0; s.first = true; s.pack();
      const doy = s.doy; for (let c = 0; c < N; c++) {
        const m = ((doy / 365 * 12 - 0.5) + 12) % 12, a = m | 0, f = m - a; s.sst[c] = (o.sst ? o.sst[c] : s.sstMonth[a * N + c] * (1 - f) + s.sstMonth[(a + 1) % 12 * N + c] * f) ;
        const g = o.ground ? o.ground[c] : b.T[(L - 1) * N + c]; s.deep[c] = g; s.ts[c] = s.land[c] > 0.5 ? g : s.sst[c] + s.dials.sea; s.soil[c] = o.soil ? clamp(o.soil[c] / 0.42, 0.02, 1) : 0.4; s.snow[c] = s.land[c] > 0.5 && o.snow ? o.snow[c] * 1000 : 0; if (s.snow[c] < 3) s.snow[c] = 0;
      }
      s.temperature(); s.p0.set(s.p); s.pbl.fill(500); s.water0 = 0;
    }

    pack() { // the two bracketing times, outer cells only, for the compiled loops
      const { rim, edges, N, e0, e1 } = this, m = rim.length; if (!this.fast) return;
      for (const [b, e] of [[edges[0], e0], [edges[1], e1]]) { let n = 0; for (let i = 0; i < m; i++) e[n++] = b.p[rim[i]]; for (const f of [b.T, b.u, b.v]) for (let k = 0; k < L; k++) for (let i = 0; i < m; i++) e[n++] = f[k * N + rim[i]]; }
    }
    get now() { return this.start + this.time * 1000; }
    get doy() { return (this.now - Date.UTC(new Date(this.now).getUTCFullYear(), 0, 1)) / 864e5; }
    set(k, v) { this.dials[k] = v; }
    reference() { const { N, p, lp, pT } = this; for (let c = 0; c < N; c++) { lp[c] = log(p[c]); pT[c] = TB * (p[c] / PI0) ** TE; } }
    temperature() { const { N, X, T, pT, sm737 } = this; for (let k = 0, a = 0; k < L; k++) for (let c = 0; c < N; c++, a++) T[a] = X[a] + TA + pT[c] * sm737[k]; }

    // ---------- airflow ----------
    /* One step: air piles up or thins out, temperature follows, then the wind feels the new pressure. */
    flow() {
      const s = this, { N, NX, NY, u, v, X, q, qc, qr, p, lp, pT, U, V, D, W, phi, Tv, dps, dX, du, dv, dX1, du1, dv1, aU, aV, aW, zs, sum, phS, area, dxC, dxV, dy, ds, sm, ln, al, sm737, fC, fV, tanC, tanV, sig } = s;
      const a1 = s.first ? 1 : 1.55, a2 = s.first ? 0 : 0.55, iy = 1 / dy, swap = () => { [s.dX, s.dX1] = [dX1, dX]; [s.du, s.du1] = [du1, du]; [s.dv, s.dv1] = [dv1, dv]; }; s.first = false;
      if (s.fast) { s.fast.flow(NX, NY, s.rim.length, DT, a1, a2, dy, TUNE.div, s.edgeF); swap(); s.link(s); return; }
      dps.fill(0); W.fill(0); sum.fill(0); D.fill(0);
      for (let k = 0; k < L; k++) {
        const o = k * N;
        for (let j = 0; j < NY - 1; j++) for (let c = j * NX, e = c + NX - 1; c < e; c++) { const a = o + c; U[a] = u[a] * (p[c] + p[c + 1]) * 0.5 * dy; V[a] = v[a] * (p[c] + p[c + NX]) * 0.5 * dxV[j]; aU[a] += U[a]; aV[a] += V[a]; }
        for (let j = 1; j < NY - 1; j++) { const ia = 1 / area[j], d = ds[k]; for (let c = j * NX + 1, e = c + NX - 2; c < e; c++) { const a = o + c; D[a] = (U[a] - U[a - 1] + V[a] - V[a - NX]) * ia; dps[c] -= D[a] * d; } }
      }
      for (let k = 0; k < L - 1; k++) { const o = k * N, d = ds[k], t = sig[k + 1]; for (let c = 0; c < N; c++) { sum[c] += D[o + c] * d; W[o + N + c] = -sum[c] - t * dps[c]; aW[o + N + c] += W[o + N + c]; } }
      // Temperature: carried sideways (upwind), carried vertically, and changed by squeezing
      sum.fill(0);
      for (let k = 0; k < L; k++) {
        const o = k * N, up = k ? N : 0, dn = k < L - 1 ? N : 0, h = 0.5 / ds[k], lk = ln[k] / ds[k], ak = al[k], ref = TE * sm737[k];
        for (let j = 1; j < NY - 1; j++) {
          const ix = 1 / dxC[j], inner = j > 1 && j < NY - 2;
          for (let c = j * NX + 1, e = c + NX - 2, i = 1; c < e; c++, i++) {
            const a = o + c, ue = u[a], uw = u[a - 1], vn = v[a], vs = v[a - NX], uc = (ue + uw) * 0.5, vc = (vn + vs) * 0.5, x = X[a]; let ad;
            if (inner && i > 1 && i < NX - 2) {
              const xe = X[a + 1], xw = X[a - 1], xn = X[a + NX], xs = X[a - NX], xee = X[a + 2], xww = X[a - 2], xnn = X[a + 2 * NX], xss = X[a - 2 * NX];
              ad = -(uc * (8 * (xe - xw) - xee + xww) + (abs(uc) + 2) * (xee + xww - 4 * (xe + xw) + 6 * x)) * ix / 12 - (vc * (8 * (xn - xs) - xnn + xss) + (abs(vc) + 2) * (xnn + xss - 4 * (xn + xs) + 6 * x)) * iy / 12;
            } else ad = -(uc > 0 ? uc * (x - X[a - 1]) : uc * (X[a + 1] - x)) * ix - (vc > 0 ? vc * (x - X[a - NX]) : vc * (X[a + NX] - x)) * iy;
            dX[a] = ad;
          }
        }
        for (let j = 1; j < NY - 1; j++) { // a second pass, so every cell above saw its neighbours' old values
          const ix = 1 / dxC[j];
          for (let c = j * NX + 1, e = c + NX - 2; c < e; c++) {
            const a = o + c, ue = u[a], uw = u[a - 1], vn = v[a], vs = v[a - NX], x = X[a], ad = dX[a];
            const ip = 1 / p[c], l = lp[c], w = -(lk * sum[c] + ak * D[a]) * ip + 0.5 * ((ue * (lp[c + 1] - l) + uw * (l - lp[c - 1])) * ix + (vn * (lp[c + NX] - l) + vs * (l - lp[c - NX])) * iy);
            const t = x + TA + pT[c] * sm737[k];
            X[a] = x + DT * (a1 * ad - a2 * dX1[a] - ip * h * (W[a + N] * (X[a + dn] - x) + W[a] * (x - X[a - up])) + w * (KAP * t - ref * pT[c]));
            sum[c] += D[a] * ds[k];
          }
        }
        // The next level needs this level's old value above it, so vertical carry uses a mix of old and new; the error is second order in the step
      }
      for (let j = 1; j < NY - 1; j++) for (let c = j * NX + 1, e = c + NX - 2; c < e; c++) p[c] += DT * dps[c];
      s.edge(true); s.reference();
      // Heights above the reference air, summed up from the ground
      for (let c = 0; c < N; c++) { const r = p[c] / PI0; phS[c] = G * zs[c] + RD * (TA * log(r) + TB / TE * (r ** TE - 1)); }
      for (let k = L - 1; k >= 0; k--) { const o = k * N, y = ln[k], x = al[k], sk = sm737[k]; for (let c = 0; c < N; c++) { const a = o + c, d = X[a] + (X[a] + TA + pT[c] * sk) * (0.608 * q[a] - qc[a] - qr[a]); Tv[a] = d; phi[a] = phS[c] + RD * x * d; phS[c] += RD * y * d; } }
      // Wind
      const kd = TUNE.div * dy * dy / DT;
      for (let k = 0; k < L; k++) {
        const o = k * N, up = k ? N : 0, dn = k < L - 1 ? N : 0, h = 0.25 / ds[k];
        for (let j = 1; j < NY - 1; j++) {
          const ix = 1 / dxC[j], ixv = 1 / dxV[j], f = fC[j], g = fV[j], tc = tanC[j], tv = tanV[j], inner = j > 1 && j < NY - 2;
          for (let c = j * NX + 1, e = c + NX - 2, i = 1; c < e; c++, i++) {
            const a = o + c, uu = u[a], vv = v[a], deep = inner && i > 1 && i < NX - 2;
            { const b = (v[a] + v[a + 1] + v[a - NX] + v[a - NX + 1]) * 0.25, ue = u[a + 1], uw = u[a - 1], un = u[a + NX], us = u[a - NX]; let ad;
              if (deep) { const e2 = u[a + 2], w2 = u[a - 2], n2 = u[a + 2 * NX], s2 = u[a - 2 * NX]; ad = -(uu * (8 * (ue - uw) - e2 + w2) + (abs(uu) + 2) * (e2 + w2 - 4 * (ue + uw) + 6 * uu)) * ix / 12 - (b * (8 * (un - us) - n2 + s2) + (abs(b) + 2) * (n2 + s2 - 4 * (un + us) + 6 * uu)) * iy / 12; }
              else ad = -(uu > 0 ? uu * (uu - uw) : uu * (ue - uu)) * ix - (b > 0 ? b * (uu - us) : b * (un - uu)) * iy;
              du[a] = ad + (f + uu * tc) * b - h / (0.5 * (p[c] + p[c + 1])) * ((W[a + N] + W[a + N + 1]) * (u[a + dn] - uu) + (W[a] + W[a + 1]) * (uu - u[a - up])); }
            { const b = (u[a] + u[a - 1] + u[a + NX] + u[a + NX - 1]) * 0.25, ve = v[a + 1], vw = v[a - 1], vn = v[a + NX], vs = v[a - NX]; let ad;
              if (deep) { const e2 = v[a + 2], w2 = v[a - 2], n2 = v[a + 2 * NX], s2 = v[a - 2 * NX]; ad = -(b * (8 * (ve - vw) - e2 + w2) + (abs(b) + 2) * (e2 + w2 - 4 * (ve + vw) + 6 * vv)) * ixv / 12 - (vv * (8 * (vn - vs) - n2 + s2) + (abs(vv) + 2) * (n2 + s2 - 4 * (vn + vs) + 6 * vv)) * iy / 12; }
              else ad = -(b > 0 ? b * (vv - vw) : b * (ve - vv)) * ixv - (vv > 0 ? vv * (vv - vs) : vv * (vn - vv)) * iy;
              dv[a] = ad - (g + b * tv) * b - h / (0.5 * (p[c] + p[c + NX])) * ((W[a + N] + W[a + N + NX]) * (v[a + dn] - vv) + (W[a] + W[a + NX]) * (vv - v[a - up])); }
          }
        }
        for (let j = 1; j < NY - 1; j++) {
          const ix = 1 / dxC[j];
          for (let c = j * NX + 1, e = c + NX - 2, i = 1; c < e; c++, i++) {
            const a = o + c, l = lp[c], dv0 = D[a] / p[c];
            if (i < NX - 2) u[a] += DT * (a1 * du[a] - a2 * du1[a] - (phi[a + 1] - phi[a] + RD * 0.5 * (Tv[a] + Tv[a + 1]) * (lp[c + 1] - l)) * ix + kd * (D[a + 1] / p[c + 1] - dv0) * ix);
            if (j < NY - 2) v[a] += DT * (a1 * dv[a] - a2 * dv1[a] - (phi[a + NX] - phi[a] + RD * 0.5 * (Tv[a] + Tv[a + NX]) * (lp[c + NX] - l)) * iy + kd * (D[a + NX] / p[c + NX] - dv0) * iy);
          }
        }
      }
      s.edge(false);
      swap();
    }

    // Outside weather: fixed in the two outermost cells, then a pull that fades inward
    edge(mass) {
      const s = this, { rim, pull, N, sm737 } = s, [b0, b1] = s.edges, f = s.edgeF, m = rim.length;
      if (mass) { for (let n = 0; n < m; n++) { const c = rim[n]; s.p[c] += pull[n] * (b0.p[c] + f * (b1.p[c] - b0.p[c]) - s.p[c]); } }
      for (let k = 0; k < L; k++) for (let n = 0; n < m; n++) {
        const c = rim[n], a = k * N + c, w = pull[n];
        if (mass) { const r = TA + TB * exp(TE * log(s.p[c] / PI0)) * sm737[k]; s.X[a] += w * (b0.T[a] + f * (b1.T[a] - b0.T[a]) - r - s.X[a]); }
        else { s.u[a] += w * (b0.u[a] + f * (b1.u[a] - b0.u[a]) - s.u[a]); s.v[a] += w * (b0.v[a] + f * (b1.v[a] - b0.v[a]) - s.v[a]); }
      }
    }

    // ---------- water carried by the wind ----------
    /* Uses the air mass actually moved over the last NQ steps, so water is neither made nor lost. One direction at a time, never negative. */
    carry() {
      const s = this, { N, NX, NY, p, p0, aU, aV, aW, area, ds, fl, m0, m1 } = s;
      const lim = (a, b) => a * b > 0 ? 2 * a * b / (a + b) : 0;
      if (s.fast) { s.hops = s.fast.carry(NX, NY, DT, s.flip ? 1 : 0); s.flip = !s.flip; } else {
      for (let k = 0; k < L; k++) for (let c = 0; c < N; c++) m0[k * N + c] = p0[c] * ds[k]; // pressure thickness before
      const scale = DT, dirs = s.flip ? [1, 0] : [0, 1]; s.flip = !s.flip;
      for (const q of [s.q, s.qc, s.qr]) {
        m1.set(m0);
        for (const d of dirs) {
          const st = d ? NX : 1, F = d ? aV : aU;
          for (let k = 0; k < L; k++) {
            const o = k * N, dk = ds[k] * scale; fl.fill(0, 0, N);
            for (let j = 1; j < NY - 2 + (d ? 0 : 1); j++) for (let c = j * NX + 1, e = c + NX - 2 - (d ? 0 : 1); c < e; c++) {
              const a = o + c, f = F[a] * dk; if (!f) continue; let v;
              if (f > 0) { const cr = f / (m1[a] * area[j]); v = q[a] + 0.5 * (1 - cr) * lim(q[a] - q[a - st], q[a + st] - q[a]); }
              else { const b = a + st, cr = -f / (m1[b] * area[j]); v = q[b] - 0.5 * (1 - cr) * lim(q[b] - q[b - st], q[b + st] - q[b]); }
              fl[c] = f * v;
            }
            for (let j = 2; j < NY - 2; j++) { const ia = 1 / area[j]; for (let c = j * NX + 2, e = c + NX - 4; c < e; c++) { const a = o + c, m = m1[a], n = m - (F[a] - F[a - st]) * dk * ia; q[a] = (q[a] * m - (fl[c] - fl[c - st]) * ia) / n; m1[a] = n; } }
          }
        }
        // Up and down, in as many short hops as the fastest column needs
        let top = 0; for (let k = 1; k < L; k++) for (let j = 2; j < NY - 2; j++) for (let c = j * NX + 2, e = c + NX - 4; c < e; c++) { const w = aW[k * N + c] * scale, x = w > 0 ? w / m1[(k - 1) * N + c] : -w / m1[k * N + c]; if (x > top) top = x; }
        const hops = max(1, Math.ceil(top / 0.8)); s.hops = hops;
        for (let n = 0; n < hops; n++) {
          fl.fill(0);
          for (let k = 1; k < L; k++) for (let j = 2; j < NY - 2; j++) for (let c = j * NX + 2, e = c + NX - 4; c < e; c++) {
            const a = k * N + c, w = aW[a] * scale / hops; if (!w) continue; let v;
            if (w > 0) { const b = a - N; v = q[b] + (k > 1 ? 0.5 * (1 - w / m1[b]) * lim(q[b] - q[b - N], q[a] - q[b]) : 0); } else v = q[a] - (k < L - 1 ? 0.5 * (1 + w / m1[a]) * lim(q[a] - q[a - N], q[a + N] - q[a]) : 0);
            fl[a] = w * v;
          }
          for (let k = 0; k < L; k++) for (let j = 2; j < NY - 2; j++) for (let c = j * NX + 2, e = c + NX - 4; c < e; c++) { const a = k * N + c, m = m1[a], w1 = aW[a + N] * scale / hops * (k < L - 1), w0 = aW[a] * scale / hops, nn = m - w1 + w0; q[a] = max(0, (q[a] * m - fl[a + N] + fl[a]) / nn); m1[a] = nn; }
        }
      }
      }
      const { rim, pull } = s, [b0, b1] = s.edges, f = s.edgeF, wet = s.dials.moist / 100;
      for (let k = 0; k < L; k++) for (let n = 0; n < rim.length; n++) { const a = k * N + rim[n], w = min(1, pull[n] * NQ); s.q[a] += w * ((b0.q[a] + f * (b1.q[a] - b0.q[a])) * wet - s.q[a]); if (pull[n] === 1) s.qc[a] = s.qr[a] = 0; }
      aU.fill(0); aV.fill(0); aW.fill(0); p0.set(p);
    }

    // ---------- heat, clouds, rain, ground ----------
    physics() {
      const s = this, { N, NX, NY, T, X, q, qc, qr, u, v, p, pT, zs, ts, deep, soil, snow, sst, land, forest, grass, z0, ds, sm, sm737, sig, dials } = s, dt = DT * NP, TU = TUNE;
      const doy = s.doy, de = 0.40928 * sin(2 * PI * (doy - 80.5) / 365), sd = sin(de), cd = cos(de), hour = (doy % 1) * 24, sun = S0 * dials.sun / 100, gh = 0.2 * log(dials.co2);
      const t = new Float64Array(L), w = new Float64Array(L), c0 = new Float64Array(L), r0 = new Float64Array(L), uu = new Float64Array(L), vv = new Float64Array(L), ex = new Float64Array(L), P = new Float64Array(L), dz = new Float64Array(L), zc = new Float64Array(L), K = new Float64Array(L + 1), A1 = new Float64Array(L), B1 = new Float64Array(L), tau = new Float64Array(L), dn = new Float64Array(L + 1), Bk = new Float64Array(L), tp = new Float64Array(L), qp = new Float64Array(L), cf = new Float64Array(L), mass = new Float64Array(L), veil = new Float64Array(L);
      const cd1 = s.cdrag ||= new Float64Array(N), KM = s.KM ||= new Float64Array(N * (L + 1)); s.temperature();
      const radNow = s.count % (NP * 3) === 0 || !s.heat; s.heat ||= new Float64Array(N * L); s.lw ||= new Float64Array(N); s.trans ||= new Float64Array(N);
      for (let j = 1; j < NY - 1; j++) for (let i = 1; i < NX - 1; i++) {
        const c = j * NX + i, ps = p[c], M = ps / G, sea = land[c] <= 0.5;
        for (let k = 0; k < L; k++) { const a = k * N + c; t[k] = T[a]; w[k] = q[a]; c0[k] = qc[a]; r0[k] = qr[a]; uu[k] = (u[a] + u[a - 1]) / 2; vv[k] = (v[a] + v[a - NX]) / 2; P[k] = ps * sm[k]; ex[k] = (P[k] / 1e5) ** KAP; }
        { let z = 0; for (let k = L - 1; k >= 0; k--) { dz[k] = RD * t[k] / G * (k ? s.ln[k] : 1.4); zc[k] = z + dz[k] / 2; z += dz[k]; } }

        // Ground: wind drag, heat and moisture exchange
        const b = L - 1, zb = zc[b], th0 = t[b] / ex[b], thg = ts[c] / (ps / 1e5) ** KAP, puff = thg > th0 ? TU.gust * (G / th0 * (thg - th0) * 0.002 * max(300, s.pbl[c]) * 3) ** (1 / 3) : 0, wind = hypot(uu[b], vv[b]), spd = max(0.7, hypot(wind, puff)), rho = ps / (RD * t[b]);
        const Ri = clamp(G * zb * (th0 - thg) / (th0 * spd * spd), -5, 1), rough = sea ? min(3e-3, 1e-4 + 0.018 * 0.0013 * spd * spd / G) : z0[c], cn = (0.4 / log(zb / rough + 1)) ** 2, zh = sea ? 1e-4 : rough / 8, chn = 0.16 / (log(zb / rough + 1) * log(zb / zh + 1));
        const st = Ri > 0 ? 1 / (1 + 10 * Ri / sqrt(1 + 5 * Ri)) : 0, fm = Ri > 0 ? st : 1 - 9.4 * Ri / (1 + 7.4 * 9.4 * cn * sqrt(zb / rough * -Ri)), fh = Ri > 0 ? st : 1 - 9.4 * Ri / (1 + 5.3 * 9.4 * chn * sqrt(zb / zh * -Ri));
        const cm = cn * fm * spd, ch = chn * fh * spd * rho, ust = sqrt(cm * spd); cd1[c] = cm * G * rho / (ps * ds[b]);
        const qg = qsat(ts[c], ps) * (sea ? 0.98 : 1), snowy = clamp(snow[c] / 15, 0, 1), beta = sea ? 1 : max(snowy * 0.8, clamp((soil[c] - TU.wilt) / (TU.soil - TU.wilt), 0.01, 1) * (0.25 + 0.5 * max(forest[c], grass[c])));
        const ev = ch * (sea ? 1 : qg > w[b] ? beta : 1) * (qg - w[b]) * TU.evap, H = ch * CP * (thg - th0);

        // Sun and infrared
        const lon = s.lon[i], mu = max(0, sin(s.lat[j]) * sd + cos(s.lat[j]) * cd * cos((hour - 12) / 12 * PI + lon));
        if (radNow) {
          let lwp = 0, low = 0, hi = 0; const g2 = SB;
          for (let k = 0; k < L; k++) { const dm = ds[k] * M, path = (c0[k] + 0.3 * r0[k]) * dm, rh = w[k] / qsat(t[k], P[k]), part = clamp((rh - 0.88) / 0.12, 0, 1); cf[k] = max(part * part * 0.7, 1 - exp(-path / 0.02)); lwp += path + part * part * 0.015; if (zc[k] < 2500) low = max(low, cf[k]); else hi = max(hi, cf[k]); const t2 = t[k] * t[k]; Bk[k] = g2 * t2 * t2; mass[k] = ds[k] * ps * 1e-5; veil[k] = TU.cloudIR * path + 0.6 * part * part; }
          s.cloudLow[c] = low; s.cloudHi[c] = hi; s.cloud[c] = 1 - (1 - low) * (1 - hi); const od = lwp * 110; s.trans[c] = 0.76 / (1 + 0.075 * od) ; s.lw[c] = 0; for (let k = 0; k < L; k++) s.heat[k * N + c] = sun * mu * 0.2 * ds[k] / (M * ds[k] * CP);
          // Two infrared bands: most of it, where vapor and greenhouse gas block well, and a window that only damp air and cloud close
          for (let n = 0; n < 2; n++) {
            const share = n ? TU.window : 1 - TU.window; dn[0] = 0; for (let k = 0; k < L; k++) { tau[k] = exp(-(n ? 0.03 + TU.damp * w[k] * w[k] : (0.8678 + 1997.9 * w[k] + gh) * TU.thick) * mass[k] - veil[k]); dn[k + 1] = dn[k] * tau[k] + Bk[k] * share * (1 - tau[k]); }
            s.lw[c] += dn[L]; let up = SB * ts[c] ** 4 * share; for (let k = L - 1; k >= 0; k--) { const u2 = up * tau[k] + Bk[k] * share * (1 - tau[k]); s.heat[k * N + c] += (up - u2 + dn[k] - dn[k + 1]) / (M * ds[k] * CP); up = u2; }
          }
        }
        const swd = sun * mu * s.trans[c]; s.sun[c] = swd; for (let k = 0; k < L; k++) t[k] += clamp(s.heat[k * N + c], -1.5e-3, 1.5e-3) * dt;
        if (sea) ts[c] = sst[c] + dials.sea;
        else {
          const alb = (0.24 - 0.11 * forest[c] - 0.04 * grass[c]) * (1 - snowy) + snowy * (0.7 - 0.35 * forest[c]), t3 = ts[c] ** 3, LE = ev * LV, C = snowy > 0.5 ? 6e4 : (6e4 + 9e4 * soil[c]) * TU.store, kg = snowy > 0.5 ? 2 : TU.kg, dq = ev > 0 ? ch * beta * LV * qg * 5423 / (ts[c] * ts[c]) : 0;
          let d = (swd * (1 - alb) + 0.98 * (s.lw[c] - SB * t3 * ts[c]) - H - LE - kg * (ts[c] - deep[c])) / (C / dt + 4 * SB * t3 + ch * CP + dq + kg);
          if (snow[c] > 1 && ts[c] + d > 273.15) { const melt = (ts[c] + d - 273.15) * (C / dt + ch * CP + 4 * SB * t3) * dt / LF; snow[c] = max(0, snow[c] - melt); soil[c] = min(1, soil[c] + melt / 150); d = 273.15 - ts[c]; }
          ts[c] += clamp(d, -12, 12); deep[c] += (ts[c] - deep[c]) * dt / 86400 / 1.5; soil[c] = clamp(soil[c] - ev * dt / 150, 0.02, 1);
        }

        // Stirred layer: from the ground up to where it meets lighter air
        const ths = th0 * (1 + 0.608 * w[b]) + (H > 0 ? min(3, 7 * H / (rho * CP) / max(0.1, ust)) : 0); let h = zc[b] * 2, kt = b;
        for (let k = b - 1; k > 1; k--) { const tv = t[k] / ex[k] * (1 + 0.608 * w[k]) - LV / CP * c0[k] / ex[k], sh = max(1, (uu[k] - uu[b]) ** 2 + (vv[k] - vv[b]) ** 2 + 100 * ust * ust); if (G * (tv - ths) * zc[k] / (ths * sh) > 0.25) break; h = zc[k] + dz[k] / 2; kt = k; }
        s.pbl[c] = h; const ws = (ust ** 3 + (H > 0 ? 0.6 * 0.4 * G / th0 * H / (rho * CP) * h : 0)) ** (1 / 3); K[0] = K[L] = 0;
        for (let k = b; k > 0; k--) { // interface between k and k - 1
          const z = zc[k] + dz[k] / 2, gap = zc[k - 1] - zc[k], thl = t[k] / ex[k], th2 = t[k - 1] / ex[k - 1], sh2 = ((uu[k - 1] - uu[k]) ** 2 + (vv[k - 1] - vv[k]) ** 2) / (gap * gap) + 1e-7, wet = c0[k] > 1e-6 && c0[k - 1] > 1e-6; let n2 = G / thl * (th2 - thl) / gap; if (wet) n2 *= 0.4;
          const ri = n2 / sh2, l = 1 / (1 / (0.4 * z) + 1 / 60); let kk = l * l * sqrt(sh2) * (ri < 0 ? sqrt(1 - 16 * ri) : max(0, 1 - ri / 0.3) ** 2) + 0.05; if (z < h) kk = max(kk, 0.4 * ws * z * (1 - z / h) ** 2 / (H > 0 ? 1 : 1 + 5 * max(0, Ri) * 4));
          // Cloud tops cool and overturn the air below them
          if (c0[k] > 2e-5 && c0[k - 1] < 1e-5 && z < 2500) kk = max(kk, 2); if (c0[k - 1] > 2e-5 && z < 2500) kk = max(kk, 15);
          K[k] = min(kk, 600) * TU.kh * (P[k] / (RD * t[k])) / gap * dt * G / ps; KM[k * N + c] = K[k];
        }
        const mix = (f, src) => { // implicit, so any strength is stable
          let g = 0, y = 0; for (let k = 0; k < L; k++) { const lo = K[k] / ds[k], hiK = K[k + 1] / ds[k], m = 1 / (1 + lo * (1 - g) + hiK); y = (f[k] + (k === b ? src : 0) + lo * y) * m; g = hiK * m; A1[k] = g; B1[k] = y; } for (let k = L - 1, x = 0; k >= 0; k--) { x = B1[k] + (k < b ? A1[k] * x : 0); f[k] = x; }
        };
        // Heat and water mix in forms that condensing does not change, then cloud is worked out again
        for (let k = 0; k < L; k++) { t[k] = (t[k] - LV / CP * c0[k]) / ex[k]; w[k] += c0[k]; }
        mix(t, H * dt / (CP * M * ds[b]) / ex[b]); mix(w, ev * dt / (M * ds[b]));
        for (let k = 0; k < L; k++) { t[k] = t[k] * ex[k]; c0[k] = 0; if (w[k] < 1e-7) w[k] = 1e-7; }

        // Showers too small for the grid: relax toward a rising parcel that rains out its surplus
        let rain = 0, snowed = 0; {
          let tq = t[b], qq = w[b], src = b; for (let k = b; k > b - 5; k--) { if (t[k] + LV / CP * w[k] + G / CP * zc[k] > tq + LV / CP * qq + G / CP * zc[src] + 0.5) { tq = t[k]; qq = w[k]; src = k; } }
          let x = tq, sat = false, top = L, neg = 0, pos = 0; tp.fill(0);
          for (let k = src; k > 0; k--) {
            if (k < src) { const r = P[k] / P[k + 1]; if (!sat) { const d = x * r ** KAP; if (qsat(d, P[k]) < qq) sat = true; else x = d; } if (sat) { const lr = log(r), rs = qsat(x, P[k + 1]), g = RD * x / CP * (1 + LV * rs / (RD * x)) / (1 + LV * LV * rs * 0.622 / (CP * RD * x * x)), xm = x + g * lr / 2, r2 = qsat(xm, (P[k] + P[k + 1]) / 2); x += RD * xm / CP * (1 + LV * r2 / (RD * xm)) / (1 + LV * LV * r2 * 0.622 / (CP * RD * xm * xm)) * lr; x -= TU.ent * LV / CP * max(0, qsat(t[k], P[k]) - w[k]) * min(1, dz[k] / 1500); } }
            tp[k] = x; const buoy = (x - t[k]) / t[k] * G * dz[k]; if (buoy > 0) { pos += buoy; top = k; } else if (top === L) neg -= buoy; else if (sat) break; if (neg > 40) break;
          }
          if (pos > 30 && sat && src - top > 2 && neg < 40) {
            let Pq = 0, Pt = 0, m = 0; for (let k = top; k <= src; k++) { qp[k] = min(0.85, 0.85) * qsat(tp[k], P[k]); Pq += (w[k] - qp[k]) * ds[k]; Pt += (tp[k] - t[k]) * CP / LV * ds[k]; m += ds[k]; }
            const r = dt / TU.tau;
            if (Pq > 0 && Pt > 0) { const sh = (Pq - Pt) * LV / CP / m; for (let k = top; k <= src; k++) { t[k] += (tp[k] + sh - t[k]) * r; w[k] = max(1e-7, w[k] + (qp[k] - w[k]) * r); } rain += Pq * M * r; }
          }
        }

        // Cloud, rain and snow on the grid
        for (let k = 0; k < L; k++) {
          const cold = clamp((268 - t[k]) / 15, 0, 1), Ls = LV + LF * cold, qs = qsat(t[k], P[k]), half = max(1e-9, (1 - TU.patchy) * qs), over = w[k] + c0[k] - qs, want = over > half ? over : over > -half ? (over + half) ** 2 / (4 * half) : 0, x = max(-c0[k], (want - c0[k]) / (1 + Ls * LV * qs / (CP * 461.5 * t[k] * t[k]))); w[k] -= x; t[k] += Ls / CP * x; c0[k] += x; // damp and dry patches share a cell, so cloud begins before the whole cell is saturated
          const crit = TU.crit * (1 - cold) + TU.critIce * cold; let a = max(0, c0[k] - crit) * (1 - exp(-TU.auto * (1 + 2 * cold) * dt)); a += (c0[k] - a) * (1 - exp(-2.2 * max(0, r0[k]) ** 0.875 * dt)); c0[k] -= a; r0[k] += a;
        }
        let fl = 0; for (let k = 0; k < L; k++) { // falling: snow slowly, rain fast
          const dm = ds[k] * M, icy = clamp((274 - t[k]) / 2, 0, 1), vt = (TU.snowFall * icy + TU.rainFall * (1 - icy)) * min(1.6, sqrt(1e5 / P[k])), cr = vt * dt / dz[k]; const all = r0[k] + fl / dm; r0[k] = all / (1 + cr); fl = (all - r0[k]) * dm;
          const qs = qsat(t[k], P[k]); if (w[k] < qs && r0[k] + fl > 1e-9) { const g = min(r0[k] * dm + fl, 0.5 * (qs - w[k]) / (1 + LV * LV * qs / (CP * 461.5 * t[k] * t[k])) * dm, dt * dm * 2.2e-3 * (1 - w[k] / qs) * sqrt(max(0, all) / (1 + cr)) * TU.drying), z = min(g, r0[k] * dm); r0[k] -= z / dm; fl -= g - z; w[k] += g / dm; t[k] -= LV / CP * g / dm; }
          if (icy < 1 && fl > 0 && k && t[k] > 273.15) { const was = clamp((274 - t[k - 1]) / 2, 0, 1); if (was > icy) t[k] -= min(t[k] - 273.15, LF / CP * fl * (was - icy) / dm); }
        }
        rain += fl; { const icy = clamp((274.2 - t[b]) / 2, 0, 1); snowed = rain * icy; if (!sea) { snow[c] += snowed; soil[c] = min(1, soil[c] + (rain - snowed) / 150); } }
        rain = max(0, rain); s.rain[c] += rain; s.rate[c] = rain * 3600 / dt; s.snowRate[c] = snowed * 3600 / dt;
        for (let k = 0; k < L; k++) { const a = k * N + c; X[a] = t[k] - TA - pT[c] * sm737[k]; T[a] = t[k]; q[a] = w[k]; qc[a] = c0[k]; qr[a] = r0[k]; }
        // Values at the heights instruments use: 2 m and 10 m
        { const z2 = log(zb / rough + 1), f = clamp(log(2 / zh + 1) / log(zb / zh + 1) * (Ri > 0 ? 1 - 0.4 * min(1, Ri * 4) : 1.05), 0, 1); s.t2[c] = ts[c] + (t[b] + G / CP * zb - ts[c]) * f; const gq = sea ? qg : w[b] + (qg - w[b]) * beta; s.q2[c] = gq + (w[b] - gq) * f; s.w10[c] = wind * clamp(log(10 / rough + 1) / z2, 0, 1); }
      }
      // Wind: drag at the ground, then the same stirring
      for (const [f, o, j1, i1] of [[u, 1, NY - 1, NX - 2], [v, NX, NY - 2, NX - 1]]) for (let j = 1; j < j1; j++) for (let i = 1; i < i1; i++) {
        const c = j * NX + i; let g = 0, y = 0; for (let k = 0; k < L; k++) { const a = k * N + c, lo = (KM[a] + KM[a + o]) / 2 / ds[k] * (k > 0), hiK = (k < L - 1 ? (KM[a + N] + KM[a + N + o]) / 2 : 0) / ds[k], m = 1 / (1 + lo * (1 - g) + hiK + (k === L - 1 ? dt * (cd1[c] + cd1[c + o]) / 2 : 0)); y = (f[a] + lo * y) * m; g = hiK * m; A1[k] = g; B1[k] = y; } for (let k = L - 1, x = 0; k >= 0; k--) { x = B1[k] + (k < L - 1 ? A1[k] * x : 0); f[k * N + c] = x; }
      }
      // Calm the top two levels, where waves would otherwise bounce back
      for (let k = 0; k < 2; k++) for (const f of [u, v, X]) { const o = k * N, r = s.tmp; for (let j = 2; j < NY - 2; j++) for (let c = j * NX + 2, e = c + NX - 4; c < e; c++) { const a = o + c; r[c] = f[a + 1] + f[a - 1] + f[a + NX] + f[a - NX] - 4 * f[a]; } for (let j = 2; j < NY - 2; j++) for (let c = j * NX + 2, e = c + NX - 4; c < e; c++) f[o + c] += (k ? 0.04 : 0.12) * r[c]; }
    }

    step() {
      const s = this, o = s.outer, at = min(s.time / o.every, o.count - 1), n = min(floor(at), max(0, o.count - 2));
      if (n !== s.edgeAt) { s.edgeAt = n; s.edges = [n === s.lastAt + 1 ? s.edges[1] : o.columns(n, s), o.columns(min(n + 1, o.count - 1), s)]; s.pack(); } s.lastAt = n; s.edgeF = clamp(at - n, 0, 1);
      if (s.count % NP === 0) s.physics();
      s.flow(); s.count++; s.time += DT; if (s.count % NQ === 0) s.carry();
    }
    get ended() { return this.time >= (this.outer.count - 1) * this.outer.every - 1; }
    // What the page draws, and the column of air over one spot
    snapshot(spot) {
      const s = this, { N, NX, NY, T, q, qc, qr, u, v, p, zs } = s, b = (L - 1) * N, f = () => new Float32Array(N), o = { time: s.time, now: s.now, start: s.start, end: s.start + (s.outer.count - 1) * s.outer.every * 1000, ended: s.ended, NX, NY, t2: f(), dew: f(), rh: f(), slp: f(), rate: Float32Array.from(s.rate), snowing: Float32Array.from(s.snowRate), rain: Float32Array.from(s.rain), snow: Float32Array.from(s.snow), u: f(), v: f(), uj: f(), vj: f(), low: Float32Array.from(s.cloudLow), high: Float32Array.from(s.cloudHi), sun: Float32Array.from(s.sun), ts: f() };
      for (let j = 0, c = 0; j < NY; j++) for (let i = 0; i < NX; i++, c++) {
        const a = b + c, w = i ? a - 1 : a, d = j ? a - NX : a, inside = i && j && i < NX - 1 && j < NY - 1, t = inside && s.t2[c] ? s.t2[c] : T[a], qv = inside && s.q2[c] ? s.q2[c] : q[a], e = max(1, p[c] * qv / (0.622 + 0.378 * qv)), l = log(e / 610.94), x = (u[a] + u[w]) / 2, y = (v[a] + v[d]) / 2, k = inside ? s.w10[c] / max(0.1, hypot(x, y)) : 0.8, up = 3 * N + c;
        o.t2[c] = t - 273.15; o.ts[c] = s.ts[c] - 273.15; o.dew[c] = min(o.t2[c], 243.04 * l / (17.625 - l)); o.rh[c] = min(100, 100 * qv / qsat(t, p[c])); o.slp[c] = p[c] * exp(G * zs[c] / (RD * (T[a] + 0.00325 * zs[c]))) / 100; o.u[c] = x * k; o.v[c] = y * k; o.uj[c] = (u[up] + u[i ? up - 1 : up]) / 2; o.vj[c] = (v[up] + v[j ? up - NX : up]) / 2;
      }
      if (spot !== undefined) { const c = clamp(spot | 0, 0, N - 1), r = o.column = { cell: c, z: [], T: [], dew: [], u: [], v: [], water: [], pbl: s.pbl[c], soil: s.soil[c], ground: zs[c], land: s.land[c], pressure: p[c] / 100 }; let z = zs[c]; for (let k = L - 1; k >= 0; k--) { const a = k * N + c, dz = RD * T[a] / G * (k ? s.ln[k] : 1.4), e = max(1e-3, p[c] * s.sm[k] * q[a] / 0.622), l = log(e / 610.94); r.z.push(z + dz / 2); z += dz; r.T.push(T[a] - 273.15); r.dew.push(min(T[a] - 273.15, 243.04 * l / (17.625 - l))); r.u.push(u[a]); r.v.push(v[a]); r.water.push((qc[a] + qr[a]) * 1000); } }
      return o;
    }
    ok() { const { p, u } = this; for (let c = 0; c < this.N; c += 7) if (!(p[c] > 4e4 && p[c] < 1.1e5)) return false; for (let c = 0; c < u.length; c += 11) if (!(abs(u[c]) < 150)) return false; return true; }
  }

  /* Outside weather on pressure levels, turned into model columns. data: see tools/build-region.js.
     levels in hPa, top first; each time holds u, v, T, q on those levels and z on zlevels. Later times may hold only the outer nodes. */
  class Outer {
    constructor(data, region) {
      const s = this; s.data = data; s.count = data.count || data.times.length; s.every = data.every * 3600; s.start = Date.parse(data.start + ':00Z'); s.LN = data.levels.map(p => log(p * 100)); 
      for (const k of ['sst', 'ground', 'soil', 'snow']) if (data[k]) s[k] = data[k].length ? data[k] : unpack(data[k]);
      const { nx, ny, rim } = data; s.slot = new Int32Array(nx * ny).fill(-1); let n = 0; for (let c = 0; c < nx * ny; c++) { const i = c % nx, j = c / nx | 0; if (min(i, j, nx - 1 - i, ny - 1 - j) < rim) s.slot[c] = n++; }
      s.whole = Int32Array.from(s.slot, (_, c) => c); s.region = region;
    }
    time(n) { return this.data.times[n]; }
    columns(n, m) {
      const { data: d, LN } = this, { N, NX, NY, region: r, zs } = m, t = this.time(n), map = n && d.rim ? this.slot : this.whole, un = l => l.map(f => f.length ? f : unpack(f));
      const S = ['u', 'v', 'T', 'q', 'z'].map(k => un(t[k])), nl = LN.length, ZN = d.zlevels.map(p => log(p * 100));
      const o = { u: new Float32Array(N * L), v: new Float32Array(N * L), T: new Float32Array(N * L), q: new Float32Array(N * L), p: new Float32Array(N) }, col = [0, 1, 2, 3, 4].map(() => new Float64Array(nl));
      const list = n ? m.rim : Array.from({ length: N }, (_, c) => c);
      const read = (lon, lat, which) => { // four surrounding nodes
        const x = clamp((lon - d.west) / d.d, 0, d.nx - 1.001), y = clamp((lat - d.south) / d.d, 0, d.ny - 1.001), a = x | 0, b = y | 0, p = x - a, q = y - b, c = b * d.nx + a, i0 = map[c], i1 = map[c + 1], i2 = map[c + d.nx], i3 = map[c + d.nx + 1], w0 = (1 - p) * (1 - q), w1 = p * (1 - q), w2 = (1 - p) * q, w3 = p * q;
        for (const f of which) for (let k = 0; k < S[f].length; k++) { const g = S[f][k]; col[f][k] = g[i0] * w0 + g[i1] * w1 + g[i2] * w2 + g[i3] * w3; }
      };
      const vert = (c, f, out, ps) => { let a = 0; for (let k = 0; k < L; k++) { const lp = log(ps * m.sm[k]); while (a < nl - 2 && LN[a + 1] < lp) a++; const w = clamp((lp - LN[a]) / (LN[a + 1] - LN[a]), 0, 1.3); out[k * N + c] = col[f][a] + w * (col[f][a + 1] - col[f][a]); } };
      for (const c of list) {
        const i = c % NX, j = c / NX | 0, lon = r.west + (i + 0.5) * r.dlon, lat = r.south + (j + 0.5) * r.dlat;
        read(lon, lat, [2, 3, 4]);
        // Surface pressure: from the lowest map height above the ground, down through the layer's own temperature
        let z = 0; while (z < ZN.length - 1 && col[4][z] < zs[c]) z++; if (col[4][z] < zs[c] + 1) z = min(z + 1, ZN.length - 1);
        let lp = ZN[z]; for (let it = 0; it < 4; it++) { const mid = (lp + ZN[z]) / 2; let a = 0; while (a < nl - 2 && LN[a + 1] < mid) a++; const w = (mid - LN[a]) / (LN[a + 1] - LN[a]), tm = (col[2][a] + w * (col[2][a + 1] - col[2][a])) * (1 + 0.608 * max(0, col[3][a] + min(1, w) * (col[3][a + 1] - col[3][a]))); lp = ZN[z] + G * (col[4][z] - zs[c]) / (RD * tm); }
        const ps = o.p[c] = exp(lp); vert(c, 2, o.T, ps); vert(c, 3, o.q, ps); for (let k = 0; k < L; k++) o.q[k * N + c] = max(1e-7, o.q[k * N + c]);
        read(lon + r.dlon / 2, lat, [0]); vert(c, 0, o.u, ps); read(lon, lat + r.dlat / 2, [1]); vert(c, 1, o.v, ps);
      }
      return o;
    }
  }

  /* Outside weather from a copy of the globe, stepped on as the region needs it. The globe's blocks are coarse, so its storms arrive smooth. */
  class GlobeOuter extends Outer {
    constructor(globe, region) {
      const levels = [100, 200, 300, 400, 500, 600, 700, 850, 925, 1000], west = Math.floor(region.west) - 1, south = Math.floor(region.south) - 1, nx = Math.ceil(region.west + region.NX * region.dlon) + 2 - west, ny = Math.ceil(region.south + region.NY * region.dlat) + 2 - south;
      const day = Date.UTC(2021, 0, 1) + floor(globe.doy) * 864e5 + globe.hour * 36e5; super({ start: new Date(day).toISOString().slice(0, 13), count: 4000, times: [], levels, zlevels: [1000, 925, 850, 700, 600, 500], every: 3, west, south, d: 1, nx, ny, rim: 0 }, region);
      const s = this; s.start = day; s.globe = globe; s.t0 = globe.time; s.made = {}; const { NX, NY } = region, at = f => { const o = new Float32Array(NX * NY); for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) { const w = s.near(region.west + (i + 0.5) * region.dlon, region.south + (j + 0.5) * region.dlat); o[j * NX + i] = f(w); } return o; };
      const only = (f, land) => w => { let t = 0, m = 0; for (const [c, k] of w) if (globe.land[c] > 0.5 === land) { t += f[c] * k; m += k; } if (m > 1e-6) return t / m; t = 0; for (const [c, k] of w) t += f[c] * k; return t; };
      s.sst = at(only(globe.sst, false)); s.ground = at(only(globe.ts, true)); s.soil = at(only(globe.soil, true)).map(v => v / 150 * 0.42); s.snow = null;
    }
    near(lon, lat) { const { NX, NY } = this.globe, x = ((lon + 360) % 360) / 360 * NX - 0.5, y = clamp((lat + 90) / 180 * NY - 0.5, 0, NY - 1.001), i = floor(x), j = y | 0, a = x - i, b = y - j, p = (i + NX) % NX, q = (i + 1) % NX; return [[j * NX + p, (1 - a) * (1 - b)], [j * NX + q, a * (1 - b)], [(j + 1) * NX + p, (1 - a) * b], [(j + 1) * NX + q, a * b]]; }
    time(n) {
      const s = this, g = s.globe, d = s.data; if (s.made[n]) return s.made[n]; while (g.time < s.t0 + n * s.every - 1) g.step();
      const N = d.nx * d.ny, mk = l => l.map(() => new Float32Array(N)), o = s.made[n] = { u: mk(d.levels), v: mk(d.levels), T: mk(d.levels), q: mk(d.levels), z: mk(d.zlevels) }; delete s.made[n - 2];
      const K = g.L, col = [0, 1, 2, 3].map(() => new Float64Array(K)), H = new Float64Array(K);
      for (let c = 0; c < N; c++) {
        const w = s.near(d.west + c % d.nx, d.south + (c / d.nx | 0)); let ps = 0, zs = 0; for (const [a, k] of w) { ps += g.p[a] * k; zs += g.zs[a] * k; }
        for (let k = 0; k < K; k++) { let u = 0, v = 0, T = 0, q = 0; for (const [a, m] of w) { const i = a % g.NX, e = k * g.N + a; u += m * (g.u[e] + g.u[i ? e - 1 : e + g.NX - 1]) / 2; v += m * (g.v[e] + g.v[e - g.NX]) / 2; T += m * g.T[e]; q += m * g.q[e]; } col[0][k] = u; col[1][k] = v; col[2][k] = T; col[3][k] = q; }
        const tv = k => col[2][k] * (1 + 0.608 * col[3][k]); H[K - 1] = zs + RD / G * tv(K - 1) * log(1 / g.sm[K - 1]); for (let k = K - 2; k >= 0; k--) H[k] = H[k + 1] + RD / G * (tv(k) + tv(k + 1)) / 2 * log(g.sm[k + 1] / g.sm[k]);
        const put = (P, f) => { let k = 0; while (k < K - 2 && ps * g.sm[k + 1] < P) k++; f(k, log(P / (ps * g.sm[k])) / log(g.sm[k + 1] / g.sm[k])); };
        d.levels.forEach((l, i) => put(l * 100, (k, x) => { const y = clamp(x, 0, 1), under = x > 1 ? log(l * 100 / (ps * g.sm[K - 1])) * 0.19 * col[2][K - 1] : 0; for (const [n2, f] of ['u', 'v', 'T', 'q'].entries()) o[f][i][c] = col[n2][k] + y * (col[n2][k + 1] - col[n2][k]) + (n2 === 2 ? under : 0); }));
        d.zlevels.forEach((l, i) => put(l * 100, (k, x) => { if (x > 1) { const T0 = tv(K - 1), y = log(l * 100 / (ps * g.sm[K - 1])); o.z[i][c] = H[K - 1] - RD / G * T0 * y * (1 + 0.095 * y); } else { const y = clamp(x, 0, 1); o.z[i][c] = H[k] + RD / G * (tv(k) + y / 2 * (tv(k + 1) - tv(k))) * log(ps * g.sm[k] / (l * 100)); } }));
      }
      return o;
    }
  }

  // Steps a region at a chosen speed and reports what to draw. Used on the page and in a worker
  class Runner {
    constructor(region, post, slice) { Object.assign(this, { region, post, slice, rate: 0, owed: 0, last: 0, sent: 0, tag: 0, dirty: true }); this.tick = this.tick.bind(this); }
    tell(m) {
      const r = this;
      if (m.cmd === 'load') {
        r.tag = m.tag; let outer; if (m.globe) { const g = new root.GlobeSim(root.EARTH, m.globe.start, m.globe.dials); g.resume(m.globe); outer = new GlobeOuter(g, r.region); } else outer = new Outer(m.data, r.region);
        if (r.sim) r.sim.reset(outer, m.dials); else r.sim = new RegionSim(r.region, outer, m.dials); r.owed = r.sent = 0; r.failed = false;
      } else if (m.cmd === 'rate') { r.rate = m.v; r.owed = 0; } else if (m.cmd === 'set' && r.sim) r.sim.set(m.k, m.v); else if (m.cmd === 'spot') r.spot = m.v;
      r.dirty = true; if (!r.on) { r.on = true; r.last = Date.now(); r.tick(); }
    }
    tick() {
      const r = this, s = r.sim, t = Date.now(); setTimeout(r.tick, 4); if (!s) return;
      r.owed = min(r.owed + (t - r.last) / 1000 * r.rate * 3600 / DT, 60); r.last = t; if (r.failed) return;
      while (r.owed >= 1 && !s.ended && Date.now() - t < r.slice) { s.step(); r.owed--; r.dirty = true; }
      if (r.dirty && t - r.sent > 160) { r.sent = t; r.dirty = false; if (!s.ok()) { r.failed = true; r.post({ failed: true, tag: r.tag }); return; } const o = s.snapshot(r.spot); o.tag = r.tag; r.post(o); }
    }
  }

  Object.assign(RegionSim, { Runner, GlobeOuter, Outer, DEFAULTS, TUNE, DT, L, SIG, qsat, unpack, bytes });
  if (typeof importScripts === 'function' && typeof document === 'undefined') { // running as a background worker
    root.REGION_WORKER = true; importScripts('region-kernel.js'); let run;
    root.onmessage = e => {
      const m = e.data; try {
        if (m.region) { run = new Runner(m.region, o => root.postMessage(o, Object.values(o).filter(v => v instanceof Float32Array).map(v => v.buffer)), 60); return; }
        if (m.globe && !root.GlobeSim) importScripts('earth.js', 'globe-kernel.js', 'globe-sim.js'); run.tell(m);
      } catch (err) { root.postMessage({ error: String(err && err.message || err), tag: m.tag }); }
    };
  }
  if (typeof module !== 'undefined') module.exports = RegionSim; else root.RegionSim = RegionSim;
})(typeof self !== 'undefined' ? self : globalThis);
