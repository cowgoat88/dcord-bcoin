/* The globe's hottest loops, compiled to WebAssembly by tools/build-kernel.sh.
   Same arithmetic, order and memory layout as tendencies(), moistureFlow(), smooth() and leap() in globe-sim.js,
   which are used when WebAssembly is unavailable. Change both together; `node globe-test.js kernel` compares them. */
#define NX 96
#define NY 48
#define L 9
#define N (NX * NY)
#define R (NX + 4)
#define M (R * (NY + 4))
#define EDGE (2 * R + 2)
#define FAST _Pragma("clang loop vectorize(assume_safety) interleave(disable)")
typedef double D;
enum { u_, v_, T_, q_, zs_, du_, dv_, dT_, dps_, um_, vm_, Tm_, uw_, vw_, Tw_, qw_, pw_, lp_, pu_, pv_, pcI_, U_, V_, D_, W_, phi_, dpw_, sum_, pvq_, ke_, zw_, gain_, dxC_, dxV_, area_, areaV_, cosC_, sinV_, ds_, ln_, al_, sm_, sig_, COUNT };
D *P[COUNT];
__attribute__((export_name("table"))) D **table(void) { return P; }
extern unsigned char __heap_base;
__attribute__((export_name("heap"))) unsigned char *heap(void) { return &__heap_base; }

static void pad(const D *restrict in, D *restrict out) {
  for (int j = 0; j < NY; j++) { const D *a = in + j * NX; D *b = out + EDGE + j * R; for (int i = 0; i < NX; i++) b[i] = a[i]; b[-1] = a[NX - 1]; b[-2] = a[NX - 2]; b[NX] = a[0]; b[NX + 1] = a[1]; }
  D *lo = out + 2 * R, *hi = out + (NY + 1) * R; for (int i = 0; i < R; i++) { lo[i - R] = lo[i]; hi[i + R] = hi[i]; }
}
__attribute__((export_name("pads"))) void pads(void) { for (int k = 0; k < L; k++) { pad(P[u_] + k * N, P[uw_] + k * M); pad(P[v_] + k * N, P[vw_] + k * M); pad(P[T_] + k * N, P[Tw_] + k * M); pad(P[q_] + k * N, P[qw_] + k * M); } }

/* pw, zw, lp, pu, pv and pcI are filled by the caller */
__attribute__((export_name("flow"))) void flow(D f0, D p0, D dy, D G, D RD, D KAP, D A, D dl) {
  D *restrict U = P[U_], *restrict V = P[V_], *restrict DD = P[D_], *restrict W = P[W_], *restrict phi = P[phi_], *restrict dpw = P[dpw_], *restrict sum = P[sum_], *restrict pvq = P[pvq_], *restrict ke = P[ke_];
  const D *uw = P[uw_], *vw = P[vw_], *Tw = P[Tw_], *qw = P[qw_], *pw = P[pw_], *lp = P[lp_], *pu = P[pu_], *pv = P[pv_], *pcI = P[pcI_], *zw = P[zw_], *dxC = P[dxC_], *dxV = P[dxV_], *area = P[area_], *areaV = P[areaV_], *cosC = P[cosC_], *sinV = P[sinV_], *ds = P[ds_], *ln = P[ln_], *al = P[al_], *sig = P[sig_];
  for (int c = 0; c < M; c++) { dpw[c] = 0; sum[c] = 0; }
  for (int k = 0; k < L; k++) for (int j = 0; j < NY; j++) {
    const int m = k * M, c0 = EDGE + j * R; const D ia = 1 / area[j], dx = dxV[j], d = ds[k];
    FAST for (int c = c0 - 2; c < c0 + NX + 1; c++) { U[m + c] = uw[m + c] * pu[c] * dy; V[m + c] = vw[m + c] * pv[c] * dx; }
    FAST for (int c = c0; c < c0 + NX + 1; c++) { const int a = m + c; const D x = (U[a] - U[a - 1] + V[a] - V[a - R]) * ia; DD[a] = x; dpw[c] -= x * d; }
  }
  for (int k = 0; k < L; k++) { const int m = k * M; const D d = ds[k], t = sig[k + 1], on = k == L - 1 ? 0 : 1; for (int j = 0; j < NY; j++) FAST for (int c = EDGE + j * R; c < EDGE + j * R + NX + 1; c++) { sum[c] += DD[m + c] * d; W[m + M + c] = on * (-sum[c] - t * dpw[c]); } }
  for (int c = 0; c < M; c++) sum[c] = G * zw[c];
  for (int k = L - 1; k >= 0; k--) { const int m = k * M; const D x = al[k], y = ln[k]; for (int j = 0; j < NY; j++) FAST for (int c = EDGE + j * R; c < EDGE + j * R + NX + 1; c++) { const D rt = RD * Tw[m + c] * (1 + 0.608 * qw[m + c]); phi[m + c] = sum[c] + x * rt; sum[c] += rt * y; } }
  for (int c = 0; c < M; c++) sum[c] = 0;
  for (int k = 0; k < L; k++) {
    const int o = k * N, m = k * M, up = k ? -M : 0, dn = k < L - 1 ? M : 0; const D dk = ds[k], idk = 1 / dk, h = 0.5 / dk, lnk = ln[k], alk = al[k] * dk;
    D ns = 0, ss = 0; for (int i = 0; i < NX; i++) { ns += uw[m + EDGE + (NY - 1) * R + i]; ss += uw[m + EDGE + i]; }
    const D qs = (-ss * dxC[0] / areaV[NY - 1] - f0) / p0; for (int c = EDGE - R - 1; c < EDGE - R + NX; c++) pvq[c] = qs;
    for (int j = 0; j < NY; j++) {
      const int top = j == NY - 1, c0 = EDGE + j * R; const D f = top ? f0 + ns * dxC[j] / areaV[j] : f0 * sinV[j], ia = 1 / areaV[j], xa = dxC[j], xb = top ? 0 : dxC[j + 1], south = j ? 1 : 0;
      if (top) for (int c = c0 - 1; c < c0 + NX; c++) pvq[c] = f * pcI[c];
      else FAST for (int c = c0 - 1; c < c0 + NX; c++) { const int a = m + c; pvq[c] = (((vw[a + 1] - vw[a]) * dy - uw[a + R] * xb + uw[a] * xa) * ia + f) * pcI[c]; }
      FAST for (int c = c0; c < c0 + NX + 1; c++) { const D a = uw[m + c], b = uw[m + c - 1], x = vw[m + c], y = south * vw[m + c - R]; ke[c] = 0.25 * (a * a + b * b + x * x + y * y); }
    }
    for (int j = 0; j < NY; j++) {
      const D ia = 0.5 / area[j], ix = 1 / dxC[j], iy = 1 / dy, vb = 0.25 / (cosC[j] * A * dl), south = j ? 1 : 0; const int c0 = EDGE + j * R, top = j == NY - 1;
      D *restrict du = P[du_] + o + j * NX, *restrict dv = P[dv_] + o + j * NX, *restrict dT = P[dT_] + o + j * NX;
      FAST for (int i = 0; i < NX; i++) {
        const int c = c0 + i, a = m + c; const D t = Tw[a], u = uw[a], v = vw[a], vs = south * vw[a - R], l = lp[c], le = lp[c + 1], wt = W[a], wb = W[a + M], ip = 1 / pw[c], K = KAP * t * (1 + 0.608 * qw[a]);
        const D omega = -(lnk * sum[c] + alk * DD[a]) * ip * idk + 0.5 * ((u * (le - l) + uw[a - 1] * (l - lp[c - 1])) * ix + (v * (lp[c + R] - l) + vs * (l - lp[c - R])) * iy);
        dT[i] = -ip * (ia * (U[a] * (Tw[a + 1] - t) + U[a - 1] * (t - Tw[a - 1]) + V[a] * (Tw[a + R] - t) + V[a - R] * (t - Tw[a - R])) + h * (wb * (Tw[a + dn] - t) + wt * (t - Tw[a + up]))) + K * omega;
        du[i] = 0.5 * (pvq[c] + pvq[c - R]) * (V[a] + V[a + 1] + V[a - R] + V[a - R + 1]) * vb - (phi[a + 1] - phi[a] + ke[c + 1] - ke[c] + RD * 0.5 * (t + Tw[a + 1]) * (le - l)) * ix - 0.5 * h / pu[c] * ((wb + W[a + M + 1]) * (uw[a + dn] - u) + (wt + W[a + 1]) * (u - uw[a + up]));
      }
      if (top) for (int i = 0; i < NX; i++) dv[i] = 0;
      else FAST for (int i = 0; i < NX; i++) {
        const int c = c0 + i, a = m + c; const D v = vw[a];
        dv[i] = -0.125 * (pvq[c] + pvq[c - 1]) * (U[a] + U[a - 1] + U[a + R] + U[a + R - 1]) * iy - (phi[a + R] - phi[a] + ke[c + R] - ke[c] + RD * 0.5 * (Tw[a] + Tw[a + R]) * (lp[c + R] - lp[c])) * iy - 0.5 * h / pv[c] * ((W[a + M] + W[a + M + R]) * (vw[a + dn] - v) + (W[a] + W[a + R]) * (v - vw[a + up]));
      }
      FAST for (int c = c0; c < c0 + NX; c++) sum[c] += DD[m + c] * dk;
    }
  }
  for (int j = 0; j < NY; j++) for (int i = 0; i < NX; i++) P[dps_][j * NX + i] = dpw[EDGE + j * R + i];
}

static inline D face(D cr, D up, D x, D to) { cr = cr > 0.9 ? 0.9 : cr; const D a = x - up, b = to - x, ab = a * b; return cr * (x + (ab > 0 ? (1 - cr) * ab / (a + b) : 0) - to); }
__attribute__((export_name("moist"))) void moist(D dt) {
  const D *U = P[U_], *V = P[V_], *W = P[W_], *Q = P[qw_], *pw = P[pw_]; D *restrict gain = P[gain_];
  for (int k = 0; k < L; k++) {
    const int m = k * M, u1 = k ? m - M : m, u2 = k > 1 ? u1 - M : u1, d1 = k < L - 1 ? m + M : m, d2 = k < L - 2 ? d1 + M : d1; const D z = dt / P[ds_][k];
    for (int j = 0; j < NY; j++) {
      const D r = dt / P[area_][j]; const int c0 = EDGE + j * R; D *restrict q = P[q_] + k * N + j * NX;
      FAST for (int i = 0; i < NX; i++) { /* each term is the flow into this cell through one face, or nothing if the wind blows out */
        const int c = c0 + i, a = m + c; const D x = Q[a], ip = 1 / pw[c], w = U[a - 1], e = U[a], s = V[a - R], n = V[a], t = W[a], b = W[a + M]; D g = 0;
        g += face((w > 0 ? w : 0) * r * ip, Q[a - 2], Q[a - 1], x) + face((e < 0 ? -e : 0) * r * ip, Q[a + 2], Q[a + 1], x);
        g += face((s > 0 ? s : 0) * r * ip, Q[a - 2 * R], Q[a - R], x) + face((n < 0 ? -n : 0) * r * ip, Q[a + 2 * R], Q[a + R], x);
        g += face((t > 0 ? t : 0) * z * ip, Q[u2 + c], Q[u1 + c], x) + face((b < 0 ? -b : 0) * z * ip, Q[d2 + c], Q[d1 + c], x);
        g += x; q[i] = g > 1e-7 ? g : 1e-7;
      }
    }
  }
  (void)gain;
}

__attribute__((export_name("leap"))) void leap(D *restrict now, D *restrict old, const D *restrict d, D dt, D nu, int n) { FAST for (int c = 0; c < n; c++) { const D x = old[c] + dt * d[c], y = now[c]; old[c] = y + nu * (x - 2 * y + old[c]); now[c] = x; } }

__attribute__((export_name("ripple"))) void ripple(D w) {
  D *restrict r = P[uw_], *restrict z = P[vw_]; pad(P[zs_], z);
  for (int n = 0; n < 3; n++) for (int k = 0; k < L; k++) {
    D *f = P[n] + k * N; const int ny = n == 1 ? NY - 1 : NY; pad(f, r); if (n == 2) { const D t = 0.0065 * P[sm_][k]; for (int c = 0; c < M; c++) r[c] += t * z[c]; }
    for (int j = 0; j < ny; j++) { const int c0 = EDGE + j * R; D *restrict g = f + j * NX;
      if (j > 1 && j < ny - 2) FAST for (int i = 0; i < NX; i++) { const int c = c0 + i; g[i] -= w * (r[c + 2] + r[c - 2] - 4 * (r[c + 1] + r[c - 1]) + 6 * r[c] + (r[c + 2 * R] + r[c - 2 * R] - 4 * (r[c + R] + r[c - R]) + 6 * r[c])); }
      else FAST for (int i = 0; i < NX; i++) { const int c = c0 + i; g[i] -= w * (r[c + 2] + r[c - 2] - 4 * (r[c + 1] + r[c - 1]) + 6 * r[c]); } }
  }
}
