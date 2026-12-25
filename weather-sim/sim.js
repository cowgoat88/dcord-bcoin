/* Atmosphere model: a vertical slice 72 km wide and 12 km tall.
   Anelastic, moist, two-dimensional airflow over sea, plain and mountain.
   Plain script: defines the global WeatherSim in a browser, module.exports in Node. */
(function (root) {
  'use strict';
  const NX = 144, NZ = 48, DX = 500, DZ = 250, N = NX * NZ;
  const G = 9.81, CP = 1005, RD = 287, LV = 2.5e6, DT = 10;
  const { max, min, abs, exp, sqrt, floor, sin, PI } = Math;
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;

  // Saturation vapour pressure (Pa), Magnus form, T in °C
  const satPressure = tc => 610.94 * exp(17.625 * tc / (tc + 243.04));
  const satMix = (tk, p) => { const e = min(satPressure(max(tk - 273.15, -90)), p * 0.5); return 0.622 * e / (p - e); };
  const dewPoint = (q, p) => { const e = max(q, 1e-7) * p / (0.622 + q), l = Math.log(e / 610.94); return 243.04 * l / (17.625 - l); };

  // Landscape: sea, coast, plain, mountain, dry valley. Height in metres; sea is 0.
  const COAST = 50, PEAK = 104;
  function terrainAt(x) {               // x in cells, fractional allowed
    if (x < COAST) return 0;
    const plain = 40 + 60 * clamp((x - COAST) / 30, 0, 1);
    const d = x - PEAK, m = 2250 * exp(-(d * d) / (d < 0 ? 128 : 72));
    const shoulder = 500 * exp(-((x - 118) ** 2) / 40);
    const edge = clamp((NX - x) / 6, 0, 1);
    return (plain + m + shoulder) * edge;
  }

  // Fixed reference state (standard-atmosphere-like) used for pressure and density
  const zc = k => (k + 0.5) * DZ;
  const pRef = new Float32Array(NZ), exner = new Float32Array(NZ), rho = new Float32Array(NZ), rhoW = new Float32Array(NZ + 1), thRef = new Float32Array(NZ);
  {
    const pAt = z => { // hydrostatic, 6.5 K/km to 11 km
      const zz = min(z, 11000), T = 288.15 - 0.0065 * zz, p = 101325 * (T / 288.15) ** 5.2559;
      return z > 11000 ? p * exp(-G * (z - 11000) / (RD * T)) : p;
    };
    for (let k = 0; k < NZ; k++) {
      const z = zc(k), T = 288.15 - 0.0065 * min(z, 11000);
      pRef[k] = pAt(z); exner[k] = (pRef[k] / 1e5) ** 0.2857; rho[k] = pRef[k] / (RD * T); thRef[k] = T / exner[k];
    }
    for (let k = 1; k < NZ; k++) rhoW[k] = 0.5 * (rho[k] + rho[k - 1]);
    rhoW[0] = rho[0]; rhoW[NZ] = rho[NZ - 1];
  }

  const DEFAULTS = {
    sun: 70,        // % of a 1000 W/m² noon sun
    air: 20,        // incoming air temperature at sea level, °C
    lapse: 6.5,     // temperature drop with height, °C per km
    humidity: 60,   // relative humidity of low-level incoming air, %
    sea: 18,        // sea surface temperature, °C
    wind: 3,        // large-scale wind, m/s, positive blows from the sea
    shear: 5        // extra wind at 10 km, m/s
  };

  class WeatherSim {
    constructor(dials, hour) {
      this.h = new Float32Array(NX); this.kb = new Int16Array(NX); this.land = new Uint8Array(NX);
      this.fluid = new Uint8Array(N);
      for (let i = 0; i < NX; i++) {
        this.h[i] = terrainAt(i + 0.5); this.land[i] = i >= COAST ? 1 : 0;
        this.kb[i] = Math.round(this.h[i] / DZ);
        for (let k = this.kb[i]; k < NZ; k++) this.fluid[k * NX + i] = 1;
      }
      const f = () => new Float32Array(N), fw = () => new Float32Array(N + NX);
      this.u = f(); this.w = fw(); this.th = f(); this.qv = f(); this.qc = f(); this.qr = f();
      this.phi = f(); this.p = f(); this.heat = f(); this.T = f(); this.qs = f();
      this.t1 = f(); this.t2 = f(); this.t3 = f(); this.a1 = fw(); this.a2 = fw(); this.a3 = fw();
      this.px = fw(); this.pz = fw(); this.fx = fw(); this.fz = fw(); this.rhs = f();
      const path = () => ({ at: new Int32Array(N + NX), side: new Int32Array(N + NX), wt: new Float64Array(4 * (N + NX)) });
      this.from = path(); this.goes = path(); this.back = fw();
      this.ts = new Float32Array(NX); this.wet = new Float32Array(NX); this.rain = new Float32Array(NX);
      this.rainRate = new Float32Array(NX); this.snow = new Float32Array(NX); this.shade = new Float32Array(NX);
      this.bgT = new Float32Array(NZ); this.bgQ = new Float32Array(NZ); this.bgU = new Float32Array(NZ);
      this.cp = new Float32Array(NZ); this.dp = new Float32Array(NZ);
      this.reset(dials, hour);
    }

    reset(dials, hour) {
      this.dials = Object.assign({}, DEFAULTS, dials);
      this.live = Object.assign({}, this.dials);
      this.hour = hour == null ? 9 : hour; this.time = 0; this.strikes = []; this.seed = 12345;
      this.background(this.live, this.bgT, this.bgQ, this.bgU);
      for (const a of [this.w, this.qc, this.qr, this.phi, this.p, this.heat, this.rain, this.rainRate, this.snow, this.wet, this.shade]) a.fill(0);
      for (let k = 0, c = 0; k < NZ; k++) for (let i = 0; i < NX; i++, c++) {
        this.th[c] = this.bgT[k] + (this.rand() - 0.5) * 0.1; this.qv[c] = this.bgQ[k]; this.u[c] = this.bgU[k];
      }
      for (let i = 0; i < NX; i++) this.ts[i] = this.land[i] ? this.bgT[this.kb[i]] * exner[this.kb[i]] : this.live.sea + 273.15;
      this.walls(); this.project(60); this.diagnose();
    }

    rand() { this.seed = (this.seed * 16807) % 2147483647; return this.seed / 2147483647; }

    // Vertical profile of the incoming air mass for a set of dials
    background(d, T, Q, U) {
      for (let k = 0; k < NZ; k++) {
        const z = zc(k), tk = d.air + 273.15 - d.lapse * min(z, 10000) / 1000 + max(0, z - 10000) * 0.002;
        const rh = d.humidity / 100 * (z < 1500 ? 1 : max(0.3, 1 - (z - 1500) / 6000));
        T[k] = tk / exner[k]; Q[k] = rh * satMix(tk, pRef[k]);
        U[k] = d.wind + d.shear * min(z, 10000) / 10000;
      }
    }

    sunHeight() { return max(0, sin((this.hour - 6) / 12 * PI)); }

    walls() {
      const { u, w, fluid } = this;
      for (let k = 0, c = 0; k < NZ; k++) for (let i = 0; i < NX; i++, c++) {
        const l = i ? c - 1 : c + NX - 1;
        if (!fluid[c] || !fluid[l]) u[c] = 0;           // u[c] sits on the left face
        if (!fluid[c] || k === 0) w[c] = 0;             // w[c] sits on the bottom face
        else if (!fluid[c - NX]) w[c] = 0;
      }
      w.fill(0, N);
    }

    /* Pressure: find the field whose push keeps air from piling up anywhere.
       Column (tridiagonal) solves, alternating odd and even columns, warm-started. */
    project(iters) {
      const { u, w, fluid, phi, rhs, cp, dp, kb } = this;
      const ax = 1 / (DX * DX), az = 1 / (DZ * DZ), om = 1.6;
      for (let k = 0, c = 0; k < NZ; k++) for (let i = 0; i < NX; i++, c++) {
        const r = i < NX - 1 ? c + 1 : c - NX + 1;
        rhs[c] = fluid[c] ? (rho[k] * (u[r] - u[c]) / DX + (rhoW[k + 1] * w[c + NX] - rhoW[k] * w[c]) / DZ) / DT : 0;
      }
      for (let it = 0; it < iters; it++) for (let s = 0; s < 2; s++) for (let i = s; i < NX; i += 2) {
        const k0 = kb[i], dl = i ? -1 : NX - 1, dr = i < NX - 1 ? 1 : 1 - NX;
        for (let k = k0; k < NZ; k++) {
          const c = k * NX + i, b = k > k0 ? rhoW[k] * az : 0, t = k < NZ - 1 ? rhoW[k + 1] * az : 0;
          const fl = fluid[c + dl] * rho[k] * ax, fr = fluid[c + dr] * rho[k] * ax;
          const d = b + t + fl + fr + 1e-13, q = fl * phi[c + dl] + fr * phi[c + dr] - rhs[c];
          const m = 1 / (d - (k > k0 ? b * cp[k - 1] : 0));
          cp[k] = t * m; dp[k] = (q + (k > k0 ? b * dp[k - 1] : 0)) * m;
        }
        let x = 0;
        for (let k = NZ - 1; k >= k0; k--) { x = dp[k] + cp[k] * x; const c = k * NX + i; phi[c] += om * (x - phi[c]); }
      }
      for (let k = 0, c = 0; k < NZ; k++) for (let i = 0; i < NX; i++, c++) {
        if (!fluid[c]) continue;
        const l = i ? c - 1 : c + NX - 1;
        if (fluid[l]) u[c] -= DT * (phi[c] - phi[l]) / DX;
        if (k && fluid[c - NX]) w[c] -= DT * (phi[c] - phi[c - NX]) / DZ;
      }
    }

    divergence() { // largest leftover imbalance, 1/s; used by the tests
      let m = 0; const { u, w, fluid } = this;
      for (let k = 0, c = 0; k < NZ; k++) for (let i = 0; i < NX; i++, c++) if (fluid[c]) {
        const r = i < NX - 1 ? c + 1 : c - NX + 1;
        m = max(m, abs((u[r] - u[c]) / DX + (rhoW[k + 1] * w[c + NX] - rhoW[k] * w[c]) / DZ / rho[k]));
      }
      return m;
    }

    // Follow the wind back (and forward) from every grid point. type 0 centre, 1 u-face, 2 w-face
    trace(type) {
      const { u, w, px, pz, fx, fz } = this, nz = type === 2 ? NZ + 1 : NZ, ox = DT / DX, oz = DT / DZ;
      for (let k = 0, c = 0; k < nz; k++) for (let i = 0; i < NX; i++, c++) {
        let uu, ww; const l = i ? c - 1 : c + NX - 1, r = i < NX - 1 ? c + 1 : c - NX + 1;
        if (type === 0) { uu = (u[c] + u[r]) / 2; ww = (w[c] + w[c + NX]) / 2; }
        else if (type === 1) { uu = u[c]; ww = (w[c] + w[l] + w[c + NX] + w[l + NX]) / 4; }
        else { ww = w[c]; const a = k < NZ ? c : c - NX, b = k ? c - NX : c, ar = r - c; uu = (u[a] + u[a + ar] + u[b] + u[b + ar]) / 4; }
        px[c] = i - uu * ox; pz[c] = k - ww * oz; fx[c] = i + uu * ox; fz[c] = k + ww * oz;
      }
    }

    // Where each point's air came from: a corner cell, the step to its right-hand neighbour, and four weights.
    // Worked out once per set of paths, then shared by everything the wind carries.
    weigh(X, Z, nz, mask, to) {
      const { at, side, wt } = to;
      for (let c = 0, n = NX * nz, o = 0; c < n; c++, o += 4) {
        if (mask && !mask[c]) { at[c] = -1; continue; }
        let x = X[c], z = clamp(Z[c], 0, nz - 1.001); const xf = floor(x), k = z | 0; x -= xf; z -= k;
        const i = xf >= 0 && xf < NX ? xf : ((xf % NX) + NX) % NX, a = k * NX + i, r = i < NX - 1 ? 1 : 1 - NX;
        let wa = (1 - x) * (1 - z), wb = x * (1 - z), wd = (1 - x) * z, we = x * z;
        if (mask) {
          wa *= mask[a]; wb *= mask[a + r]; wd *= mask[a + NX]; we *= mask[a + NX + r];
          const s = wa + wb + wd + we; if (s < 1e-4) { at[c] = -1; continue; } wa /= s; wb /= s; wd /= s; we /= s;
        }
        at[c] = a; side[c] = r; wt[o] = wa; wt[o + 1] = wb; wt[o + 2] = wd; wt[o + 3] = we;
      }
    }
    paths(type) { const s = this, nz = type === 2 ? NZ + 1 : NZ, mask = type ? null : s.fluid; s.trace(type); s.weigh(s.px, s.pz, nz, mask, s.from); s.weigh(s.fx, s.fz, nz, mask, s.goes); }

    // MacCormack advection: carry forward, carry back, correct the error, limit to the values it came from
    advect(f, nz, out) {
      const s = this, { back, a2: lo, a3: hi } = s, n = NX * nz; let { at, side, wt } = s.from;
      for (let c = 0, o = 0; c < n; c++, o += 4) {
        const a = at[c]; if (a < 0) { out[c] = lo[c] = hi[c] = f[c]; continue; }
        const r = side[c], wa = wt[o], wb = wt[o + 1], wd = wt[o + 2], we = wt[o + 3], fa = f[a], fb = f[a + r], fd = f[a + NX], fe = f[a + NX + r]; let l = 1e9, h = -1e9;
        if (wa > 0) { if (fa < l) l = fa; if (fa > h) h = fa; } if (wb > 0) { if (fb < l) l = fb; if (fb > h) h = fb; } if (wd > 0) { if (fd < l) l = fd; if (fd > h) h = fd; } if (we > 0) { if (fe < l) l = fe; if (fe > h) h = fe; }
        out[c] = wa * fa + wb * fb + wd * fd + we * fe; lo[c] = l; hi[c] = h;
      }
      ({ at, side, wt } = s.goes);
      for (let c = 0, o = 0; c < n; c++, o += 4) { const a = at[c], r = side[c]; back[c] = a < 0 ? out[c] : wt[o] * out[a] + wt[o + 1] * out[a + r] + wt[o + 2] * out[a + NX] + wt[o + 3] * out[a + NX + r]; }
      for (let c = 0; c < n; c++) { const x = out[c] + 0.5 * (f[c] - back[c]); out[c] = x < lo[c] ? lo[c] : x > hi[c] ? hi[c] : x; }
    }

    step() {
      const s = this, { fluid, land, kb, ts, live, dials } = s;
      s.time += DT; s.hour = (s.hour + DT / 3600) % 24;

      // Dials act through the incoming air mass: shift every level by the change in its profile
      let moved = false;
      for (const k in dials) { const d = dials[k] - live[k]; if (d) { live[k] = abs(d) < 1e-3 ? dials[k] : live[k] + d * DT / 600; moved = true; } }
      if (moved) {
        const T0 = s.bgT.slice(), Q0 = s.bgQ.slice(), U0 = s.bgU.slice();
        s.background(live, s.bgT, s.bgQ, s.bgU);
        for (let k = 0, c = 0; k < NZ; k++) for (let i = 0; i < NX; i++, c++) {
          s.th[c] += s.bgT[k] - T0[k]; s.qv[c] = max(0, s.qv[c] * (s.bgQ[k] / Q0[k])); s.u[c] += s.bgU[k] - U0[k];
        }
      }

      // Carry heat, moisture and momentum with the wind
      s.paths(0);
      s.advect(s.th, NZ, s.t1); [s.th, s.t1] = [s.t1, s.th];
      s.advect(s.qv, NZ, s.t1); [s.qv, s.t1] = [s.t1, s.qv];
      s.advect(s.qc, NZ, s.t1); [s.qc, s.t1] = [s.t1, s.qc];
      s.advect(s.qr, NZ, s.t1); [s.qr, s.t1] = [s.t1, s.qr];
      const nu = s.t2, nw = s.a1;
      s.paths(1); s.advect(s.u, NZ, nu);
      s.paths(2); s.advect(s.w, NZ + 1, nw);
      s.t2 = s.u; s.u = nu; s.a1 = s.w; s.w = nw;

      s.surface(); s.moisture(); s.mixing();
      const { u, w, th, qv, qc, qr } = s;

      // Buoyancy, relative to the average at each level; plus slow pull toward the large-scale state
      let prevB = null; const B = s.t1;
      for (let k = 0; k < NZ; k++) {
        let mean = 0, n = 0, mu = 0;
        for (let i = 0, c = k * NX; i < NX; i++, c++) if (fluid[c]) {
          B[c] = G * ((th[c] - thRef[k]) / thRef[k] + 0.61 * qv[c] - qc[c] - qr[c]); mean += B[c]; mu += u[c]; n++;
        }
        mean /= n; mu /= n;
        const top = k > NZ - 7 ? (k - NZ + 7) / 6 * 0.004 : 0, nud = (s.bgU[k] - mu) * DT / 3600;
        for (let i = 0, c = k * NX; i < NX; i++, c++) if (fluid[c]) {
          B[c] -= mean;
          // Fast updraughts drag in surrounding air, which a 500 m grid cannot resolve
          if (k && fluid[c - NX]) w[c] = clamp((1 - DT * max(0, abs(w[c]) - 10) / 2500) * (w[c] + DT * 0.5 * (B[c] + B[c - NX])) * (1 - DT * top), -45, 45);
          u[c] = clamp(u[c] + nud - (u[c] - s.bgU[k]) * DT * top, -60, 60);
          const e = min(i, NX - 1 - i), a = (e < 7 ? (7 - e) / 7 / 600 : 0) + (k > 7 ? 1 / 21600 : 0);
          if (a) { th[c] += (s.bgT[k] - th[c]) * a * DT; qv[c] += (s.bgQ[k] - qv[c]) * a * DT; }
          if (e < 7) { qc[c] *= 1 - DT / 600; u[c] += (s.bgU[k] - u[c]) * DT * (7 - e) / 7 / 900; }
        }
      }
      s.walls(); s.project(6);
      s.diagnose(); s.lightning();
    }

    surface() { // sunlight, night cooling, evaporation, friction
      const s = this, { th, qv, u, qc, ts, kb, land, wet } = s;
      const sun = 1000 * s.live.sun / 100 * s.sunHeight();
      for (let i = 0; i < NX; i++) {
        const k = kb[i], c = k * NX + i, r = i < NX - 1 ? c + 1 : c - NX + 1;
        let water = 0; for (let m = k; m < NZ; m++) water += rho[m] * qc[m * NX + i] * DZ;
        s.shade[i] = 1 / (1 + 6 * water);
        const V = max(1.8, abs(u[c] + u[r]) / 2), Ta = th[c] * exner[k], unstable = ts[i] > Ta;
        const Ch = unstable ? 0.006 : 0.003, H = rho[k] * CP * Ch * V * (ts[i] - Ta);
        const m = land[i] ? clamp(0.12 + wet[i] * 0.08, 0, 0.8) : 1;
        const E = max(0, rho[k] * (land[i] ? 0.004 : 0.002) * V * m * (satMix(ts[i], pRef[k]) - qv[c]));
        if (land[i]) {
          const lw = 95 * (0.2 + 0.8 * s.shade[i]) * (1 - 12 * min(qv[c], 0.02)) + 5 * (ts[i] - Ta);
          ts[i] += DT * (sun * 0.78 * max(0.2, s.shade[i]) - lw - H - LV * E) / 9e4;
          wet[i] = max(0, wet[i] - E * DT);
        } else ts[i] = s.live.sea + 273.15;
        th[c] += DT * H / (rho[k] * CP * DZ) / exner[k] * (1 + (s.rand() - 0.5) * 0.3);
        qv[c] += DT * E / (rho[k] * DZ);
        if (!unstable && s.sunHeight() === 0 && land[i]) th[c] -= DT * 0.9 * s.shade[i] / 3600; // damp air near the ground radiates heat too
        u[c] *= 1 - min(0.1, DT * (land[i] ? 0.004 : 0.0015) * V / DZ);
      }
    }

    moisture() { // condensation, rain and snow, evaporation, fall-out
      const s = this, { th, qv, qc, qr, fluid, heat, rain, rainRate, kb } = s;
      for (let k = 0, c = 0; k < NZ; k++) for (let i = 0; i < NX; i++, c++) {
        if (!fluid[c]) continue;
        let T = th[c] * exner[k], qs = satMix(T, pRef[k]), dT = 0;
        const slope = 1 + LV * LV * qs / (CP * 461.5 * T * T);
        let cond = (qv[c] - qs) / slope; if (cond < 0) cond = max(cond, -qc[c]);
        qv[c] -= cond; qc[c] += cond; dT += cond;
        // Turn cloud into rain or snow
        const cold = T < 263 ? 2 : 1, conv = min(qc[c], DT * (cold * 0.001 * max(0, qc[c] - 5e-4) + 2.2 * qc[c] * max(0, qr[c]) ** 0.875));
        qc[c] -= conv; qr[c] += conv;
        if (qr[c] > 1e-7 && qv[c] < qs) { // rain falling through dry air evaporates and chills it
          const ev = min(qr[c], (qs - qv[c]) / slope * 0.8, DT * 0.02 * (1 - qv[c] / qs) * sqrt(qr[c] * rho[k]) * 0.6 * sqrt(qs / 0.01));
          qr[c] -= ev; qv[c] += ev; dT -= ev;
        }
        if (qr[c] < 1e-8) qr[c] = 0;
        dT *= LV / CP; th[c] += dT / exner[k]; heat[c] += (dT * 3600 / DT - heat[c]) * 0.1;
      }
      for (let i = 0; i < NX; i++) { // gravity pulls rain down; snow drifts more slowly
        const k0 = kb[i]; let above = 0;
        for (let k = NZ - 1; k >= k0; k--) {
          const c = k * NX + i, T = th[c] * exner[k], v = (T < 273.15 ? 2 : 3.5 + 12 * max(0, qr[c] * rho[k]) ** 0.2);
          const out = rho[k] * qr[c] * min(0.9, v * DT / DZ) * DZ;
          qr[c] += (above - out) / (rho[k] * DZ); above = out;
        }
        const tk = th[k0 * NX + i] * exner[k0];
        rainRate[i] += (above * 3600 / DT - rainRate[i]) * 0.1;
        rain[i] += above; s.wet[i] = min(15, s.wet[i] + above);
        if (tk < 273.65) s.snow[i] += above; else s.snow[i] = max(0, s.snow[i] - (tk - 273.15) * DT / 9000);
      }
    }

    mixing() { // small-scale turbulence that the grid cannot see
      const s = this, { fluid, th, qv, qc } = s, a = 12 * DT / (DX * DX), b1 = 5 * DT / (DZ * DZ), calm = s.a1;
      // Warm air above cold air is stable and hardly mixes
      for (let c = NX; c < N; c++) calm[c] = th[c] - th[c - NX] > 0.4 ? b1 * 0.1 : b1;
      for (const f of [th, qv, qc]) {
        const o = s.t1; o.set(f);
        for (let k = 0, c = 0; k < NZ; k++) for (let i = 0; i < NX; i++, c++) if (fluid[c]) {
          const l = i ? c - 1 : c + NX - 1, r = i < NX - 1 ? c + 1 : c - NX + 1; let d = 0;
          if (fluid[l]) d += a * (o[l] - o[c]); if (fluid[r]) d += a * (o[r] - o[c]);
          if (k && fluid[c - NX]) d += calm[c] * (o[c - NX] - o[c]); if (k < NZ - 1) d += calm[c + NX] * (o[c + NX] - o[c]);
          f[c] += d;
        }
      }
    }

    diagnose() {
      const { T, qs, th, p, phi, fluid } = this;
      for (let k = 0, c = 0; k < NZ; k++) {
        let m = 0, n = 0; const c0 = c;
        for (let i = 0; i < NX; i++, c++) if (fluid[c]) { m += phi[c]; n++; T[c] = th[c] * exner[k]; qs[c] = satMix(T[c], pRef[k]); }
        m /= n; for (c = c0; c < c0 + NX; c++) p[c] = fluid[c] ? (phi[c] - m) * rho[k] : 0;
      }
    }

    lightning() { // needs a strong updraught holding rain and ice where it is well below freezing
      const s = this, i = (s.rand() * NX) | 0;
      for (let k = 14; k < 36; k++) {
        const c = k * NX + i;
        if (s.w[c] > 7 && s.T[c] < 260 && s.qr[c] + s.qc[c] > 1.5e-3) { if (s.rand() < 0.35) s.strikes.push({ i, k, t: s.time }); break; }
      }
      if (s.strikes.length > 200) s.strikes.splice(0, 100);
    }

    // Player brush. x, z in cells; r in km
    paint(x, z, kind, dt, r, dx, dz) {
      const s = this, R = r * 1000;
      for (let k = 0, c = 0; k < NZ; k++) for (let i = 0; i < NX; i++, c++) {
        if (!s.fluid[c]) continue;
        const a = (i + 0.5 - x) * DX, b = (k + 0.5 - z) * DZ * 2.2, g = exp(-(a * a + b * b) / (R * R)) * dt;
        if (g < 0.002) continue;
        if (kind === 'warm') s.th[c] += 5 * g; else if (kind === 'cool') s.th[c] -= 5 * g;
        else if (kind === 'moisten') s.qv[c] += max(0, 1.15 * s.qs[c] - s.qv[c]) * min(1, 3 * g);
        else if (kind === 'dry') { s.qv[c] *= 1 - min(0.9, 1.5 * g); s.qc[c] *= 1 - min(0.9, 4 * g); }
        else if (kind === 'gust') { s.u[c] += dx * g; s.w[c] += dz * g; }
      }
    }

    // Everything measurable at one point
    probe(i, k) {
      i = clamp(i | 0, 0, NX - 1); k = clamp(k | 0, this.kb[i], NZ - 1);
      const s = this, c = k * NX + i, r = i < NX - 1 ? c + 1 : c - NX + 1, l = i ? c - 1 : c + NX - 1;
      let mt = 0, mq = 0, n = 0;
      for (let j = 0, d = k * NX; j < NX; j++, d++) if (s.fluid[d]) { mt += s.th[d]; mq += s.qv[d]; n++; }
      mt /= n; mq /= n;
      const T = s.T[c] - 273.15, dew = min(T, dewPoint(s.qv[c], pRef[k]));
      const pl = s.fluid[l] ? s.phi[l] : s.phi[c], pr = s.fluid[r] ? s.phi[r] : s.phi[c];
      return {
        i, k, z: zc(k), ground: k === s.kb[i], land: !!s.land[i], T, dew, rh: min(100, 100 * s.qv[c] / s.qs[c]), qv: s.qv[c] * 1000,
        p: (pRef[k] + s.p[c]) / 100, dpress: s.p[c] / 100, slp: 1013.25 + s.p[s.kb[i] * NX + i] / 100,
        u: (s.u[c] + s.u[r]) / 2, w: (s.w[c] + s.w[c + NX]) / 2, cloud: s.qc[c] * 1000, rain: s.qr[c] * 1000,
        latent: s.heat[c], push: -(pr - pl) / (2 * DX) * 3600, surface: s.ts[i] - 273.15, fell: s.rain[i],
        buoyHeat: 100 * G * (s.th[c] - mt) / mt, buoyVap: 100 * G * 0.61 * (s.qv[c] - mq), buoyLoad: -100 * G * (s.qc[c] + s.qr[c]),
        warmer: (s.th[c] - mt) * exner[k]
      };
    }

    // Column profile, plus the path of a parcel lifted from the surface, and its energy
    sounding(i) {
      const s = this, k0 = s.kb[i], z = [], T = [], D = [], P = []; let cape = 0, cin = 0, lcl = null, top = null;
      let c = k0 * NX + i, th = s.th[c] + 0.3, q = s.qv[c], seen = false;
      for (let k = k0; k < NZ; k++) {
        c = k * NX + i; let t = th * exner[k], qs = satMix(t, pRef[k]);
        if (q > qs) {
          if (lcl == null) lcl = zc(k);
          for (let n = 0; n < 4; n++) { const d = (q - satMix(t, pRef[k])) / (1 + LV * LV * satMix(t, pRef[k]) / (CP * 461.5 * t * t)); q -= d; t += LV * d / CP; }
          th = t / exner[k];
        }
        const b = G * ((t - s.T[c]) / s.T[c] + 0.61 * (q - s.qv[c])) * DZ;
        if (b > 0) { cape += b; if (k > k0 + 2) { seen = true; top = zc(k); } } else if (!seen) cin -= b;
        z.push(zc(k)); T.push(s.T[c] - 273.15); D.push(max(-90, dewPoint(s.qv[c], pRef[k]))); P.push(t - 273.15);
      }
      return { z, T, D, P, cape, cin: seen ? cin : null, lcl, top };
    }
  }
  Object.assign(WeatherSim, { NX, NZ, DX, DZ, DT, COAST, PEAK, DEFAULTS, terrainAt, exner, pRef });
  if (typeof module !== 'undefined') module.exports = WeatherSim; else root.WeatherSim = WeatherSim;
})(typeof self !== 'undefined' ? self : this);
