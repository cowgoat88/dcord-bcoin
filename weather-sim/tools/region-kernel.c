/* The Region view's airflow, water transport and edges, compiled to WebAssembly by tools/build-kernel.sh.
   Same arithmetic, order and memory layout as flow(), carry() and edge() in region-sim.js, which are used when
   WebAssembly is unavailable. Change both together; `node region-test.js kernel` compares them. */
#define L 12
#define FAST _Pragma("clang loop vectorize(assume_safety) interleave(disable)")
typedef double D;
enum { u_, v_, X_, q_, qc_, qr_, p_, lp_, pT_, U_, V_, D_, W_, phi_, Tv_, dps_, dX_, du_, dv_, dX1_, du1_, dv1_, aU_, aV_, aW_, zs_, sum_, phS_, area_, dxC_, dxV_, fC_, fV_, tanC_, tanV_, ds_, ln_, al_, sm737_, sig_, p0_, fl_, m0_, m1_, pull_, rim_, b0_, b1_, big_, COUNT };
D *P[COUNT];
__attribute__((export_name("table"))) D **table(void) { return P; }
extern unsigned char __heap_base;
__attribute__((export_name("heap"))) unsigned char *heap(void) { return &__heap_base; }
#define G 9.80665
#define RD 287.0
#define KAP (287.0 / 1004.6)
#define TA 200.0
#define TB 88.0
#define TE 0.737
static inline D ab(D x) { return __builtin_fabs(x); }
static inline D sel(int c, D a, D b) { return c ? a : b; }

/* log and exp good to the last couple of digits; the page's own Math functions are not callable quickly from here */
static inline D ln(D x) { union { D d; unsigned long long i; } w = { x }; long long e = (long long)(w.i >> 52) - 1023; w.i = (w.i & 0xfffffffffffffULL) | 0x3ff0000000000000ULL; D m = w.d; int hi = m > 1.4142135623730951; m = sel(hi, m * 0.5, m); D E = (D)(int)e + (hi ? 1.0 : 0.0), z = (m - 1) / (m + 1), y = z * z; return E * 0.6931471805599453 + 2 * z * (1 + y * (1. / 3 + y * (1. / 5 + y * (1. / 7 + y * (1. / 9 + y * (1. / 11 + y * (1. / 13 + y * (1. / 15 + y * (1. / 17 + y / 19))))))))); }
static inline D ex(D x) { D n = __builtin_floor(x * 1.4426950408889634 + 0.5), r = x - n * 0.6931471805599453; D s = 1 + r * (1 + r / 2 * (1 + r / 3 * (1 + r / 4 * (1 + r / 5 * (1 + r / 6 * (1 + r / 7 * (1 + r / 8 * (1 + r / 9 * (1 + r / 10 * (1 + r / 11 * (1 + r / 12))))))))))); union { unsigned long long i; D d; } w = { (unsigned long long)((long long)(int)n + 1023) << 52 }; return s * w.d; }

/* Outside weather. big holds both bracketing times packed as p, then T, u, v, q by level, rim cells only: b0_ and b1_. */
static void edge(int N, int m, D f, int mass) {
  const D *restrict b0 = P[b0_], *restrict b1 = P[b1_], *restrict pull = P[pull_], *restrict rim = P[rim_], *restrict sm = P[sm737_]; D *restrict p = P[p_], *restrict X = P[X_], *restrict u = P[u_], *restrict v = P[v_], *restrict ref = P[big_];
  if (mass) for (int n = 0; n < m; n++) { int c = (int)rim[n]; p[c] += pull[n] * (b0[n] + f * (b1[n] - b0[n]) - p[c]); ref[n] = TB * ex(TE * ln(p[c] / 1e5)); }
  for (int k = 0; k < L; k++) { const D *x0 = b0 + m * (1 + k), *x1 = b1 + m * (1 + k); for (int n = 0; n < m; n++) {
    int a = k * N + (int)rim[n]; D w = pull[n];
    if (mass) X[a] += w * (x0[n] + f * (x1[n] - x0[n]) - (TA + ref[n] * sm[k]) - X[a]);
    else { int e = m * L + n; u[a] += w * (x0[e] + f * (x1[e] - x0[e]) - u[a]); e += m * L; v[a] += w * (x0[e] + f * (x1[e] - x0[e]) - v[a]); }
  } }
}

/* fourth-order sideways carry with an upwind lean */
#define CARRY(F, a, st, w, inv) (-((w) * (8 * (F[(a) + st] - F[(a) - st]) - F[(a) + 2 * st] + F[(a) - 2 * st]) + (ab(w) + 2) * (F[(a) + 2 * st] + F[(a) - 2 * st] - 4 * (F[(a) + st] + F[(a) - st]) + 6 * F[a])) * (inv) / 12)
#define FIRST(F, a, st, w, inv) (-sel((w) > 0, (w) * (F[a] - F[(a) - st]), (w) * (F[(a) + st] - F[a])) * (inv))

__attribute__((export_name("flow"))) void flow(int NX, int NY, int m, D DT, D a1, D a2, D dy, D div, D f) {
  const int N = NX * NY; const D iy = 1 / dy, kd = div * dy * dy / DT;
  D *restrict u = P[u_], *restrict v = P[v_], *restrict X = P[X_], *restrict p = P[p_], *restrict lp = P[lp_], *restrict pT = P[pT_], *restrict dps = P[dps_], *restrict sum = P[sum_], *restrict phS = P[phS_];
  const D *restrict q = P[q_], *restrict qc = P[qc_], *restrict qr = P[qr_], *restrict zs = P[zs_], *restrict area = P[area_], *restrict dxC = P[dxC_], *restrict dxV = P[dxV_], *restrict ds = P[ds_], *restrict lnk = P[ln_], *restrict al = P[al_], *restrict sm = P[sm737_], *restrict sig = P[sig_];
  for (int c = 0; c < N; c++) { dps[c] = 0; sum[c] = 0; }
  for (int k = 0; k < L; k++) {
    const D *restrict uk = u + k * N, *restrict vk = v + k * N; D *restrict U = P[U_] + k * N, *restrict V = P[V_] + k * N, *restrict Dk = P[D_] + k * N, *restrict aU = P[aU_] + k * N, *restrict aV = P[aV_] + k * N;
    for (int j = 0; j < NY - 1; j++) { const D dx = dxV[j]; FAST for (int c = j * NX; c < j * NX + NX - 1; c++) { U[c] = uk[c] * (p[c] + p[c + 1]) * 0.5 * dy; V[c] = vk[c] * (p[c] + p[c + NX]) * 0.5 * dx; aU[c] += U[c]; aV[c] += V[c]; } }
    for (int j = 1; j < NY - 1; j++) { const D ia = 1 / area[j], d = ds[k]; FAST for (int c = j * NX + 1; c < j * NX + NX - 1; c++) { Dk[c] = (U[c] - U[c - 1] + V[c] - V[c - NX]) * ia; dps[c] -= Dk[c] * d; } }
  }
  for (int k = 0; k < L - 1; k++) { const D *restrict Dk = P[D_] + k * N; D *restrict W = P[W_] + (k + 1) * N, *restrict aW = P[aW_] + (k + 1) * N; const D d = ds[k], t = sig[k + 1]; FAST for (int c = 0; c < N; c++) { sum[c] += Dk[c] * d; W[c] = -sum[c] - t * dps[c]; aW[c] += W[c]; } }
  for (int c = 0; c < N; c++) sum[c] = 0;
  for (int k = 0; k < L; k++) {
    const D *restrict uk = u + k * N, *restrict vk = v + k * N, *restrict Dk = P[D_] + k * N, *restrict W0 = P[W_] + k * N, *restrict W1 = P[W_] + (k + 1) * N, *restrict old = P[dX1_] + k * N; D *x = X + k * N, *restrict dX = P[dX_] + k * N; const D *xu = k ? x - N : x, *xd = k < L - 1 ? x + N : x;
    const D h = 0.5 / ds[k], lk = lnk[k] / ds[k], ak = al[k], ref = TE * sm[k], sk = sm[k];
    for (int j = 1; j < NY - 1; j++) {
      const D ix = 1 / dxC[j]; const int s = j * NX;
#define UC ((uk[c] + uk[c - 1]) * 0.5)
#define VC ((vk[c] + vk[c - NX]) * 0.5)
#define EDGE(at) { const int e0 = at, c = e0; D uc = UC, vc = VC; dX[c] = FIRST(x, c, 1, uc, ix) + FIRST(x, c, NX, vc, iy); }
      if (j > 1 && j < NY - 2) { EDGE(s + 1) FAST for (int c = s + 2; c < s + NX - 2; c++) { D uc = UC, vc = VC; dX[c] = CARRY(x, c, 1, uc, ix) + CARRY(x, c, NX, vc, iy); } EDGE(s + NX - 2) } else for (int c = s + 1; c < s + NX - 1; c++) EDGE(c)
    }
    for (int j = 1; j < NY - 1; j++) { const D ix = 1 / dxC[j]; FAST for (int c = j * NX + 1; c < j * NX + NX - 1; c++) {
      const D ip = 1 / p[c], l = lp[c], y = x[c], w = -(lk * sum[c] + ak * Dk[c]) * ip + 0.5 * ((uk[c] * (lp[c + 1] - l) + uk[c - 1] * (l - lp[c - 1])) * ix + (vk[c] * (lp[c + NX] - l) + vk[c - NX] * (l - lp[c - NX])) * iy), t = y + TA + pT[c] * sk;
      x[c] = y + DT * (a1 * dX[c] - a2 * old[c] - ip * h * (W1[c] * (xd[c] - y) + W0[c] * (y - xu[c])) + w * (KAP * t - ref * pT[c])); sum[c] += Dk[c] * ds[k];
    } }
  }
  for (int j = 1; j < NY - 1; j++) FAST for (int c = j * NX + 1; c < j * NX + NX - 1; c++) p[c] += DT * dps[c];
  edge(N, m, f, 1);
  for (int c = 0; c < N; c++) { const D lr = ln(p[c] / 1e5), r = TB * ex(TE * lr); lp[c] = lr + 11.512925464970229; pT[c] = r; phS[c] = G * zs[c] + RD * (TA * lr + (r - TB) / TE); }
  for (int k = L - 1; k >= 0; k--) { const D *restrict x = X + k * N, *restrict a = q + k * N, *restrict b = qc + k * N, *restrict r = qr + k * N; D *restrict Tv = P[Tv_] + k * N, *restrict phi = P[phi_] + k * N; const D y = lnk[k], z = al[k], sk = sm[k]; FAST for (int c = 0; c < N; c++) { const D d = x[c] + (x[c] + TA + pT[c] * sk) * (0.608 * a[c] - b[c] - r[c]); Tv[c] = d; phi[c] = phS[c] + RD * z * d; phS[c] += RD * y * d; } }
  for (int k = 0; k < L; k++) {
    D *uk = u + k * N, *vk = v + k * N, *restrict du = P[du_] + k * N, *restrict dv = P[dv_] + k * N; const D *restrict uo = P[du1_] + k * N, *restrict vo = P[dv1_] + k * N, *restrict W0 = P[W_] + k * N, *restrict W1 = P[W_] + (k + 1) * N, *restrict Tv = P[Tv_] + k * N, *restrict phi = P[phi_] + k * N, *restrict Dk = P[D_] + k * N;
    const D *uu = k ? uk - N : uk, *ud = k < L - 1 ? uk + N : uk, *vu = k ? vk - N : vk, *vd = k < L - 1 ? vk + N : vk, h = 0.25 / ds[k];
    for (int j = 1; j < NY - 1; j++) {
      const D ix = 1 / dxC[j], ixv = 1 / dxV[j], cf = P[fC_][j], cg = P[fV_][j], tc = P[tanC_][j], tv = P[tanV_][j]; const int s = j * NX;
#define WIND(c, OP) { const D b = (vk[c] + vk[c + 1] + vk[c - NX] + vk[c - NX + 1]) * 0.25, w = uk[c], b2 = (uk[c] + uk[c - 1] + uk[c + NX] + uk[c + NX - 1]) * 0.25, w2 = vk[c]; \
        du[c] = OP(uk, c, 1, w, ix) + OP(uk, c, NX, b, iy) + (cf + w * tc) * b - h / (0.5 * (p[c] + p[c + 1])) * ((W1[c] + W1[c + 1]) * (ud[c] - w) + (W0[c] + W0[c + 1]) * (w - uu[c])); \
        dv[c] = OP(vk, c, 1, b2, ixv) + OP(vk, c, NX, w2, iy) - (cg + b2 * tv) * b2 - h / (0.5 * (p[c] + p[c + NX])) * ((W1[c] + W1[c + NX]) * (vd[c] - w2) + (W0[c] + W0[c + NX]) * (w2 - vu[c])); }
      if (j > 1 && j < NY - 2) { WIND((s + 1), FIRST) FAST for (int c = s + 2; c < s + NX - 2; c++) WIND(c, CARRY) WIND((s + NX - 2), FIRST) } else for (int c = s + 1; c < s + NX - 1; c++) WIND(c, FIRST)
    }
    for (int j = 1; j < NY - 1; j++) {
      const D ix = 1 / dxC[j]; const int s = j * NX;
      FAST for (int c = s + 1; c < s + NX - 2; c++) uk[c] += DT * (a1 * du[c] - a2 * uo[c] - (phi[c + 1] - phi[c] + RD * 0.5 * (Tv[c] + Tv[c + 1]) * (lp[c + 1] - lp[c])) * ix + kd * (Dk[c + 1] / p[c + 1] - Dk[c] / p[c]) * ix);
      if (j < NY - 2) FAST for (int c = s + 1; c < s + NX - 1; c++) vk[c] += DT * (a1 * dv[c] - a2 * vo[c] - (phi[c + NX] - phi[c] + RD * 0.5 * (Tv[c] + Tv[c + NX]) * (lp[c + NX] - lp[c])) * iy + kd * (Dk[c + NX] / p[c + NX] - Dk[c] / p[c]) * iy);
    }
  }
  edge(N, m, f, 0);
}

static inline D lim(D a, D b) { return sel(a * b > 0, 2 * a * b / (a + b + 1e-300), 0); }
__attribute__((export_name("carry"))) int carry(int NX, int NY, D DT, int flip) {
  const int N = NX * NY; const D *restrict ds = P[ds_], *restrict area = P[area_], *restrict p0 = P[p0_]; D *restrict fl = P[fl_], *restrict m0 = P[m0_], *restrict m1 = P[m1_]; int hops = 1;
  for (int k = 0; k < L; k++) FAST for (int c = 0; c < N; c++) m0[k * N + c] = p0[c] * ds[k];
  for (int n = 0; n < 3; n++) {
    D *Q = P[q_ + n]; for (int c = 0; c < N * L; c++) m1[c] = m0[c];
    for (int r = 0; r < 2; r++) {
      const int d = flip ? !r : r, st = d ? NX : 1;
      for (int k = 0; k < L; k++) {
        const D *restrict F = (d ? P[aV_] : P[aU_]) + k * N, dk = ds[k] * DT; D *q = Q + k * N, *restrict m = m1 + k * N;
        for (int c = 0; c < N; c++) fl[c] = 0;
        for (int j = 1; j < NY - 2 + !d; j++) { const D aj = area[j]; FAST for (int c = j * NX + 1; c < j * NX + NX - 1 - !d; c++) {
          const D f = F[c] * dk, g = q[c + st] - q[c], hi = q[c] + 0.5 * (1 - f / (m[c] * aj)) * lim(q[c] - q[c - st], g), lo = q[c + st] - 0.5 * (1 + f / (m[c + st] * aj)) * lim(g, q[c + st + (c + 2 * st < N ? st : 0)] - q[c + st]);
          fl[c] = f * sel(f > 0, hi, lo);
        } }
        for (int j = 2; j < NY - 2; j++) { const D ia = 1 / area[j]; FAST for (int c = j * NX + 2; c < j * NX + NX - 2; c++) { const D a = m[c], b = a - (F[c] - F[c - st]) * dk * ia; q[c] = (q[c] * a - (fl[c] - fl[c - st]) * ia) / b; m[c] = b; } }
      }
    }
    D top = 0; const D *aW = P[aW_];
    for (int k = 1; k < L; k++) for (int j = 2; j < NY - 2; j++) for (int c = j * NX + 2; c < j * NX + NX - 2; c++) { const D w = aW[k * N + c] * DT, x = w > 0 ? w / m1[(k - 1) * N + c] : -w / m1[k * N + c]; if (x > top) top = x; }
    hops = (int)__builtin_ceil(top / 0.8); if (hops < 1) hops = 1; const D sc = DT / hops;
    for (int h = 0; h < hops; h++) {
      for (int c = 0; c < N * (L + 1); c++) fl[c] = 0;
      for (int k = 1; k < L; k++) for (int j = 2; j < NY - 2; j++) FAST for (int c = k * N + j * NX + 2; c < k * N + j * NX + NX - 2; c++) {
        const D w = aW[c] * sc, g = Q[c] - Q[c - N], hi = Q[c - N] + (k > 1 ? 0.5 * (1 - w / m1[c - N]) * lim(Q[c - N] - Q[c - (k > 1 ? 2 * N : N)], g) : 0), lo = Q[c] - (k < L - 1 ? 0.5 * (1 + w / m1[c]) * lim(g, Q[c + (k < L - 1 ? N : 0)] - Q[c]) : 0); fl[c] = w * sel(w > 0, hi, lo);
      }
      for (int k = 0; k < L; k++) for (int j = 2; j < NY - 2; j++) FAST for (int c = k * N + j * NX + 2; c < k * N + j * NX + NX - 2; c++) { const D m = m1[c], w1 = k < L - 1 ? aW[c + N] * sc : 0, b = m - w1 + aW[c] * sc, y = (Q[c] * m - fl[c + N] + fl[c]) / b; Q[c] = sel(y > 0, y, 0); m1[c] = b; }
    }
  }
  return hops;
}
