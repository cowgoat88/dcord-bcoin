// Rendering, input and round flow.
(function () {
  "use strict";
  const S = Sky, Q = Quiz, L = Levels;
  const $ = (id) => document.getElementById(id);
  const cv = $("sky"), ctx = cv.getContext("2d");
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const INK = "#ecf2e8", MINT = "#a5ecc0", CORAL = "#ff7d62", LINE = "#8fc7c4", SUN = "#ffd98a";
  const HOUR = 22; // every sky is shown at 10 pm local solar time, so the date follows from the stars

  // ---------- Saved progress ----------
  const KEY = "starNavProgress";
  let saved = { best: {}, misses: {} };
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s && s.best && s.misses) saved = s;
    const r = saved.round;
    if (r && !(Array.isArray(r.qs) && r.qs[r.i] && L.LEVELS.some((l) => l.id === r.id))) delete saved.round;
  } catch (e) { /* storage unavailable: play without saving */ }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch (e) { /* as above */ } };
  const unlocked = (i) => Q.isOpen(i, saved.best);

  // ---------- Sky state ----------
  const view = { az: 340, alt: 40, fov: 90 };
  let lat = Q.LATITUDE; // each round sets its own
  let W = 0, H = 0, lst = 160, mode = "home"; // home | round | explore
  let glide = null, dirty = true, marks = [], picked = null;
  let R = null; // current round, plain data

  const stars = SkyData.stars.map((s) => ({ hip: s[0], ra: s[1], dec: s[2], mag: s[3], name: s[5], desig: s[6], con: s[7],
    v: S.eqVec(s[1], s[2]), color: tint(s[4]), r: Math.max(0.5, 4.4 - 0.7 * s[3]) }));
  function tint(bv) {
    return bv < 0 ? "#c4dcff" : bv < 0.3 ? "#e8f1ff" : bv < 0.7 ? "#fffdf2" : bv < 1.2 ? "#ffe9c4" : "#ffc79a";
  }

  function sprite(rgb, a) {
    const c = document.createElement("canvas"); c.width = c.height = 128;
    const g = c.getContext("2d"), f = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    f.addColorStop(0, `rgba(${rgb},${a})`); f.addColorStop(0.35, `rgba(${rgb},${a * 0.35})`); f.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = f; g.fillRect(0, 0, 128, 128); return c;
  }
  const glow = sprite("225,240,255", 0.55), haze = sprite("190,222,218", 0.06);

  // Milky Way: soft blobs along the galactic equator, wider and denser toward Sagittarius.
  const milky = (() => {
    const pole = S.eqVec(192.86, 27.13), core = S.eqVec(266.4, -28.94);
    const side = [pole[1] * core[2] - pole[2] * core[1], pole[2] * core[0] - pole[0] * core[2], pole[0] * core[1] - pole[1] * core[0]];
    const out = [];
    for (let i = 0; i < 180; i++) {
      const a = i * 2 * S.D, wob = 0.07 * Math.sin(i * 2.4) + 0.04 * Math.sin(i * 5.1), near = (1 + Math.cos(a)) / 2;
      const p = [0, 1, 2].map((k) => Math.cos(a) * core[k] + Math.sin(a) * side[k] + wob * pole[k]);
      const n = Math.hypot(...p);
      out.push({ v: p.map((x) => x / n), size: 6 + 7 * near + 2.5 * Math.sin(i * 1.7) });
    }
    return out;
  })();

  function resize() {
    const d = Math.min(2, devicePixelRatio || 1);
    W = innerWidth; H = innerHeight;
    cv.width = Math.round(W * d); cv.height = Math.round(H * d);
    ctx.setTransform(d, 0, 0, d, 0, 0); dirty = true;
  }
  addEventListener("resize", resize);

  // ---------- Drawing ----------
  let cam, mat;
  function aim() { cam = S.camera(view, W, H); mat = S.skyMatrix(lat, lst); }
  const at = (v) => S.project(cam, S.toLocal(mat, v));
  const up = (v) => S.toLocal(mat, v)[2] > -0.01;

  // ---- Pictures: images bent over the sky as a grid of triangles.
  const layer = document.createElement("canvas"), lx = layer.getContext("2d"), GRID = 8;
  const art = {};
  for (const id in Art) {
    const n = Art[id].size, sky = S.pinned(Art[id].pins), grid = [], rim = [];
    for (let j = 0; j <= GRID; j++) for (let i = 0; i <= GRID; i++) grid.push(sky((i * n) / GRID, (j * n) / GRID));
    for (let i = 0; i < 16; i++) rim.push(sky(n / 2 + 0.5 * n * Math.cos(i * 0.3927), n / 2 + 0.5 * n * Math.sin(i * 0.3927)));
    const mid = sky(n / 2, n / 2);
    art[id] = { n, grid, rim, mid, radius: Math.max(...rim.map((v) => S.angle(v, mid))), img: null };
  }
  function loadArt(id) {
    const a = art[id]; if (!a || a.asked) return;
    a.asked = true;
    const im = new Image();
    im.onload = () => { // brighten, deepen the shadows and tint like old bronze
      const c = document.createElement("canvas"), g = c.getContext("2d"); c.width = c.height = a.n;
      g.drawImage(im, 0, 0, a.n, a.n);
      g.globalCompositeOperation = "multiply"; g.globalAlpha = 0.45; g.drawImage(im, 0, 0, a.n, a.n);
      g.globalCompositeOperation = "lighter"; g.globalAlpha = 1; g.drawImage(c, 0, 0); g.globalAlpha = 0.5; g.drawImage(c, 0, 0);
      g.globalCompositeOperation = "multiply"; g.globalAlpha = 1; g.fillStyle = "#ffd2ab"; g.fillRect(0, 0, a.n, a.n);
      a.img = c; dirty = true;
    };
    im.src = `art/${id}.png`;
  }
  function triangle(img, p, q) { // p: screen corners, q: picture corners
    const [a, b, c] = q, d = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
    const k = [0, 1].map((i) => {
      const u = p[1][i] - p[0][i], v = p[2][i] - p[0][i];
      const x = (u * (c[1] - a[1]) - v * (b[1] - a[1])) / d, y = (v * (b[0] - a[0]) - u * (c[0] - a[0])) / d;
      return [x, y, p[0][i] - x * a[0] - y * a[1]];
    });
    const m = [0, 1].map((i) => (p[0][i] + p[1][i] + p[2][i]) / 3);
    lx.save(); lx.beginPath();
    for (const t of p) { // grown by a pixel so neighbors overlap without a seam
      const r = Math.hypot(t[0] - m[0], t[1] - m[1]) || 1; lx.lineTo(t[0] + (t[0] - m[0]) * 1.5 / r, t[1] + (t[1] - m[1]) * 1.5 / r);
    }
    lx.clip(); lx.transform(k[0][0], k[1][0], k[0][1], k[1][1], k[0][2], k[1][2]); lx.drawImage(img, 0, 0); lx.restore();
  }
  function drawArt(m, now) {
    const a = art[m.id]; loadArt(m.id); if (!a.img) return;
    if (m.t0 === undefined) m.t0 = now;
    const k = calm ? 1 : S.clamp((now - m.t0) / 700, 0, 1);
    if (k < 1) dirty = true;
    if (layer.width !== cv.width || layer.height !== cv.height) { layer.width = cv.width; layer.height = cv.height; }
    lx.setTransform(1, 0, 0, 1, 0, 0); lx.clearRect(0, 0, layer.width, layer.height);
    lx.setTransform(cv.width / W, 0, 0, cv.height / H, 0, 0);
    const p = a.grid.map(at), s = a.n / GRID;
    for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) {
      const o = j * (GRID + 1) + i, ids = [o, o + 1, o + GRID + 1, o + GRID + 2]; if (ids.some((x) => !p[x])) continue;
      const q = [[i * s, j * s], [i * s + s, j * s], [i * s, j * s + s], [i * s + s, j * s + s]];
      triangle(a.img, [p[ids[0]], p[ids[1]], p[ids[2]]], [q[0], q[1], q[2]]);
      triangle(a.img, [p[ids[1]], p[ids[3]], p[ids[2]]], [q[1], q[3], q[2]]);
    }
    // Black in the pictures means empty, so light is added to the sky rather than painted over it.
    ctx.globalCompositeOperation = "lighter"; ctx.globalAlpha = 0.8 * k; ctx.drawImage(layer, 0, 0, W, H);
    ctx.globalCompositeOperation = "source-over"; ctx.globalAlpha = 1;
  }

  // ---- Orientation aids, for the constellation levels and exploring only.
  const guided = () => mode === "explore" || (mode === "round" && R && L.LEVELS[R.level].kind === "con");
  const POINTS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  function bearing(h) {
    const az = Math.round(h.az) % 360;
    return `${String(az).padStart(3, "0")}° ${POINTS[Math.round(az / 45) % 8]}, zenith angle ${Math.round(90 - h.alt)}°`;
  }
  function sayFacing() {
    const f = "Azimuth " + bearing(view);
    if ($("facing").textContent !== f) $("facing").textContent = f;
  }
  function drawGuides() {
    ctx.strokeStyle = "#ecf2e833"; ctx.lineWidth = 1;
    for (const za of [30, 60]) {
      ctx.beginPath(); let pen = false;
      for (let a = 0; a <= 360; a += 4) { const p = S.project(cam, S.localOf(a, 90 - za)); if (p) { if (pen) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); } pen = !!p; }
      ctx.stroke();
    }
    const z = S.project(cam, [0, 0, 1]);
    if (z && z[1] > 125) { ctx.strokeStyle = INK; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(z[0] - 8, z[1]); ctx.lineTo(z[0] + 8, z[1]); ctx.moveTo(z[0], z[1] - 8); ctx.lineTo(z[0], z[1] + 8); ctx.stroke(); }
  }
  function labelGuides() {
    for (const za of [30, 60]) { const p = S.project(cam, S.localOf(view.az + (W > 800 ? 24 : 13), 90 - za)); if (p) label(za + "°", p[0], p[1] + 5, "#c9d8d2", 14); }
    const z = S.project(cam, [0, 0, 1]); if (z && z[1] > 125) label("Zenith", z[0], z[1] + 25, INK, 14);
    if (mode === "round" && R.answer) return;
    ctx.strokeStyle = "#ecf2e88c"; ctx.lineWidth = 1.5; ctx.beginPath(); // center sight
    for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { ctx.moveTo(W / 2 + 5 * x, H / 2 + 5 * y); ctx.lineTo(W / 2 + 13 * x, H / 2 + 13 * y); }
    ctx.stroke();
  }

  // The Sun is down at 10 pm; this is the track it follows on that date.
  let sun = { day: -1 };
  function sunNow() {
    const day = S.dayOf(lst, HOUR);
    if (day !== sun.day || lat !== sun.lat) sun = { day, lat, track: S.sunTrack(day, lat) };
    return sun;
  }
  function dateText(day) {
    const d = new Date(2023, 0, 1 + day), n = d.getDate();
    return (n <= 10 ? "early " : n <= 20 ? "mid-" : "late ") + d.toLocaleString("en", { month: "long" });
  }
  // The position question on screen, and whether it is still unanswered.
  const fix = () => (mode === "round" && R && R.qs[R.i] && Q.isFix(R.qs[R.i].kind) ? R.qs[R.i] : null);
  const open = () => !!R && !R.answer;
  const cloudy = (v) => { const q = fix(); return !!q && open() && Q.covered(q, v); };
  const sunny = () => mode !== "home" && !fix();
  const lettered = () => mode !== "home" && !(fix() && open() && fix().kind !== "south");
  const puff = sprite("52,84,88", 1);
  function drawCloud() {
    const q = fix(); if (!q || !q.cloud || !open()) return;
    const c = S.toLocal(mat, S.eqVec(q.cloud[0], q.cloud[1])), h = S.altAzOf(c), r = Q.CLOUD;
    const cloud = (x, y, size, a) => { // offsets in degrees around the middle
      const e = S.clamp(h.alt + y, -89, 89), p = S.project(cam, S.localOf(h.az + x / Math.max(0.2, Math.cos(e * S.D)), e)); if (!p) return;
      const s = size * S.D * cam.s; ctx.globalAlpha = a; ctx.drawImage(puff, p[0] - s, p[1] - s, 2 * s, 2 * s);
    };
    for (let i = 0; i < 60; i++) { const d = r * Math.sqrt(i / 60), t = i * 2.4; cloud(d * Math.cos(t), d * Math.sin(t), 7 + 3 * Math.sin(i * 1.9), 0.75); }
    ctx.globalAlpha = 1;
  }
  function drawSight() { // vertical line through the center of the view, for marking a heading
    const q = fix(); if (!q || q.kind !== "north" || !open()) return;
    const foot = S.project(cam, S.localOf(view.az, 0));
    ctx.strokeStyle = CORAL; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(W / 2, $("top").offsetHeight - 14); ctx.lineTo(W / 2, Math.min(H, foot[1])); ctx.stroke();
  }

  function drawSun() {
    const t = sunNow().track;
    ctx.strokeStyle = SUN + "a6"; ctx.lineWidth = 2; ctx.setLineDash([9, 9]); ctx.beginPath();
    let last = null;
    for (const l of t) {
      const p = S.project(cam, l);
      if (p) { if (last) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); }
      last = p;
    }
    ctx.stroke(); ctx.setLineDash([]);
    for (const l of [t[0], t[60]]) { // half-sunk disc: the sea is drawn over its lower half
      const p = S.project(cam, l); if (!p) continue;
      ctx.fillStyle = SUN; ctx.beginPath(); ctx.arc(p[0], p[1], 11, 0, 7); ctx.fill();
      ctx.strokeStyle = SUN; ctx.lineWidth = 2; ctx.beginPath();
      for (let a = 0; a < 12; a++) { const c = Math.cos(a * 0.5236), s = Math.sin(a * 0.5236); ctx.moveTo(p[0] + 15 * c, p[1] + 15 * s); ctx.lineTo(p[0] + 21 * c, p[1] + 21 * s); }
      ctx.stroke();
    }
  }
  function labelSun() {
    const t = sun.track;
    [[t[0], "Sunrise"], [t[60], "Sunset"]].forEach(([l, s]) => { const p = S.project(cam, l); if (p) label(s, p[0], p[1] + (guided() ? 64 : 44), SUN, 14); });
  }

  function strokeFigure(id, color, width) {
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineCap = ctx.lineJoin = "round"; ctx.beginPath();
    for (const l of Q.con[id].lines) {
      let pen = false;
      for (const v of l) {
        const p = at(v);
        if (p) { if (pen) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); }
        pen = !!p;
      }
    }
    ctx.stroke();
  }
  function ring(p, r, color, width, dash) {
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.setLineDash(dash || []);
    ctx.beginPath(); ctx.arc(p[0], p[1], r, 0, 7); ctx.stroke(); ctx.setLineDash([]);
  }
  function label(text, x, y, color, size, serif) {
    ctx.font = (serif ? "600 " : "") + size + "px " + (serif ? 'Palatino, "Palatino Linotype", Georgia, serif' : "system-ui, sans-serif");
    ctx.textAlign = "center"; ctx.lineWidth = 4; ctx.strokeStyle = "#06191dcc"; ctx.lineJoin = "round";
    ctx.strokeText(text, x, y); ctx.fillStyle = color; ctx.fillText(text, x, y);
  }

  function draw(now) {
    aim();
    const horizonY = H / 2 + 2 * cam.s * Math.tan((view.alt * S.D) / 2);
    const g = ctx.createLinearGradient(0, horizonY - cam.s * 1.5, 0, horizonY);
    g.addColorStop(0, "#041216"); g.addColorStop(0.55, "#0a2b31"); g.addColorStop(0.88, "#1c5254"); g.addColorStop(1, "#4b8078");
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);

    for (const b of milky) {
      const p = at(b.v); if (!p) continue;
      const r = b.size * S.D * cam.s * 1.6;
      if (p[0] > -r && p[0] < W + r && p[1] > -r && p[1] < H + r) ctx.drawImage(haze, p[0] - r, p[1] - r, r * 2, r * 2);
    }

    if (sunny()) drawSun();
    const aids = guided();
    if (aids) drawGuides();
    for (const m of marks) if (m.type === "art") drawArt(m, now);
    const stage = mode === "round" && R && !R.answer ? R.qs[R.i].stage : 0;
    if (stage < 2) {
      const color = LINE + (stage ? "2e" : "70");
      for (const id in Q.con) if (up(Q.con[id].mid)) strokeFigure(id, color, 1.2);
    }
    for (const m of marks) if (m.type === "figure") strokeFigure(m.id, m.color, 2.6);

    const zoom = S.clamp(Math.sqrt(90 / view.fov), 0.85, 1.7);
    for (const s of stars) {
      if (!up(s.v) || cloudy(s.v)) continue;
      const p = at(s.v);
      if (!p || p[0] < -20 || p[0] > W + 20 || p[1] < -20 || p[1] > H + 20) continue;
      const r = s.r * zoom;
      if (s.mag < 2.2) { const q = r * 5; ctx.drawImage(glow, p[0] - q, p[1] - q, q * 2, q * 2); }
      ctx.globalAlpha = S.clamp(1.25 - s.mag * 0.13, 0.4, 1); ctx.fillStyle = s.color;
      ctx.beginPath(); ctx.arc(p[0], p[1], r, 0, 7); ctx.fill();
    }
    ctx.globalAlpha = 1;
    drawCloud();

    drawSea();
    if (sunny()) labelSun();
    drawSight();
    if (aids) labelGuides();
    if (aids) sayFacing();
    drawMarks(now);
    if (mode === "explore") drawNames();
  }

  function drawSea() {
    const pts = [];
    for (let a = -90; a <= 90; a += 3) pts.push(S.project(cam, S.localOf(view.az + a, 0)));
    const low = Math.max(H, ...pts.map((p) => p[1])) + 50, top = Math.min(...pts.map((p) => p[1]));
    if (top > H) return;
    const g = ctx.createLinearGradient(0, pts[30][1], 0, Math.max(H, pts[30][1] + 60));
    g.addColorStop(0, "#0d3437"); g.addColorStop(0.25, "#08252a"); g.addColorStop(1, "#041417");
    ctx.fillStyle = g; ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
    ctx.lineTo(pts[60][0], low); ctx.lineTo(pts[0][0], low); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = "#8fc7b955"; ctx.lineWidth = 1.5; ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.stroke();
    // Swell: short glints fixed to bearings.
    ctx.strokeStyle = "#5f9a944d"; ctx.beginPath();
    for (let i = 0; i < 150; i++) {
      const az = (i * 137.5) % 360, d = 1.5 + ((i * 7.3) % 28), len = 0.4 + d * 0.09;
      const a = S.project(cam, S.localOf(az, -d)), b = S.project(cam, S.localOf(az + len, -d));
      if (a && b && a[0] > -50 && a[0] < W + 50) { ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); }
    }
    ctx.stroke();
    const bare = fix() && fix().kind === "north" && open(); // unnumbered ticks
    if (guided() || (fix() && fix().kind === "north")) for (let a = 0; a < 360; a += 10) {
      const p = S.project(cam, S.localOf(a, 0)); if (!p || p[0] < -30 || p[0] > W + 30) continue;
      ctx.strokeStyle = INK; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(p[0], p[1] + 7); ctx.stroke();
      if (!bare) label(a + "°", p[0], p[1] + 21, "#c9d8d2", 13);
    }
    const numbered = guided() || (fix() && fix().kind === "north");
    if (lettered()) POINTS.forEach((t, i) => {
      const p = S.project(cam, S.localOf(i * 45, 0));
      if (p && p[0] > -30 && p[0] < W + 30) label(t, p[0], p[1] + (numbered ? 43 : 24), i % 2 ? "#a9c0ba" : INK, i % 2 ? 14 : 20, true);
    });
  }

  function drawMarks(now) {
    const pulse = calm ? 0 : 3 * Math.sin(now / 260);
    for (const m of marks) {
      if (m.type === "star") {
        const p = at(Q.star[m.id].v); if (!p) continue;
        ring(p, 15 + (m.pulse ? pulse : 0), m.color, 2.5);
        if (m.label || m.text) label(m.text || m.id, p[0], p[1] - 24, m.color, 16);
      } else if (m.type === "dots") {
        for (const v of Q.con[m.id].pts) { const p = at(v); if (p) ring(p, 9 + pulse / 2, m.color, 2); }
      } else if (m.type === "figure" && m.label) {
        const c = Q.con[m.id], p = at(c.mid); if (!p) continue;
        const pts = c.pts.map(at).filter(Boolean), means = (L.CONSTELLATIONS[m.id] || {}).means;
        const y = m.art ? Math.max(136, Math.min(...art[m.id].rim.map(at).filter(Boolean).map((q) => q[1])) - 14) : Math.max(...pts.map((q) => q[1])) + 24;
        label(c.name + (means ? ", " + means : ""), p[0], y, m.color, 20, true);
      } else if (m.type === "heading") {
        ctx.strokeStyle = m.color; ctx.lineWidth = 2.5; ctx.beginPath(); let pen = false, tip = null;
        for (let a = 0; a <= m.top; a += 3) { const p = S.project(cam, S.localOf(m.az, a)); if (p) { if (pen) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); tip = p; } pen = !!p; }
        ctx.stroke(); if (tip) label(m.text, tip[0], tip[1] - 10, m.color, 16);
      } else if (m.type === "area") {
        const p = at(m.v); if (p) ring(p, m.deg * S.D * cam.s, MINT, 2, [8, 8]);
      } else if (m.type === "path") {
        ctx.strokeStyle = m.color; ctx.lineWidth = 2; ctx.setLineDash([3, 6]); ctx.beginPath();
        m.ids.forEach((n, i) => { const p = at(Q.star[n].v); if (p) i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]); });
        ctx.stroke(); ctx.setLineDash([]);
      }
    }
  }
  function drawNames() {
    for (const id in L.CONSTELLATIONS) {
      const c = Q.con[id], p = up(c.mid) && at(c.mid);
      if (p && !marks.some((m) => m.id === id)) label(c.name, p[0], p[1], "#a9c0ba", 15, true);
    }
    if (picked && !picked.figure) { const p = at(picked.v); if (p && up(picked.v)) ring(p, 15, CORAL, 2.5); }
  }

  // ---------- Camera moves ----------
  const lookAt = (v) => S.altAzOf(S.toLocal(S.skyMatrix(lat, lst), v));
  // "lift" raises the target on screen by a share of the height, clear of the bottom sheet.
  function glideTo(v, fov, lift = 0) {
    const s = Math.max(W, H) / (4 * Math.tan(((fov || view.fov) * S.D) / 4));
    const h = lookAt(v);
    glideView(h.az, S.clamp(h.alt - (lift * H) / s / S.D, 5, 84), fov || view.fov);
  }
  function glideView(az, alt, fov) {
    const to = { az: view.az + S.turnTo(view.az, az), alt, fov };
    if (calm) { Object.assign(view, to); dirty = true; return; }
    glide = { from: { ...view }, to, t0: performance.now(), ms: 650 };
  }
  // Field of view that fits an angular radius across the narrow screen side.
  function fitFov(deg, min = 60) {
    const short = Math.min(W, H * 0.6), s = short / (4 * Math.tan((deg * 1.25 * S.D) / 2));
    return S.clamp((4 * Math.atan(Math.max(W, H) / (4 * s))) / S.D, min, 115);
  }
  const reveal = (id) => glideTo(art[id].mid, fitFov(art[id].radius * 1.05, 34), 0.06);
  function targetArea(q) {
    if (q.kind === "con") return Q.con[q.id];
    if (q.kind === "star") return { mid: Q.star[q.id].v, radius: 12 };
    const pts = Q.hop[q.id].path.map((n) => Q.star[n].v), mid = S.centroid(pts);
    return { mid, radius: Math.max(...pts.map((p) => S.angle(p, mid))) };
  }

  function frame(now) {
    if (glide) {
      const k = Math.min(1, (now - glide.t0) / glide.ms), e = k * k * (3 - 2 * k);
      for (const p of ["az", "alt", "fov"]) view[p] = glide.from[p] + (glide.to[p] - glide.from[p]) * S.clamp(e, 0, 1);
      view.az = S.mod(view.az, 360);
      if (k >= 1) glide = null;
      dirty = true;
    }
    if (mode === "home" && !calm) { lst = S.mod(lst + 0.0015, 360); dirty = true; }
    if (!calm && marks.some((m) => m.pulse || m.type === "dots")) dirty = true;
    if (dirty) { dirty = false; draw(now); }
    requestAnimationFrame(frame);
  }

  // ---------- Input ----------
  const touches = new Map();
  let moved = 0, pinch = 0;
  const spread = () => { const [a, b] = [...touches.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  function pan(dx, dy) {
    const k = 1 / (cam.s * S.D);
    view.az = S.mod(view.az - (dx * k) / Math.max(0.5, Math.cos(view.alt * S.D)), 360);
    view.alt = S.clamp(view.alt + dy * k, 5, 90); glide = null; dirty = true;
  }
  function zoomBy(f) { view.fov = S.clamp(view.fov * f, 25, 120); glide = null; dirty = true; }
  cv.addEventListener("pointerdown", (e) => {
    try { cv.setPointerCapture(e.pointerId); } catch (err) { /* pointer already gone */ }
    if (!touches.size) moved = 0;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size === 2) { pinch = spread(); moved = 99; }
  });
  cv.addEventListener("pointermove", (e) => {
    const t = touches.get(e.pointerId); if (!t) return;
    const dx = e.clientX - t.x, dy = e.clientY - t.y;
    t.x = e.clientX; t.y = e.clientY;
    if (touches.size === 2) { const d = spread(); if (d > 0 && pinch > 0) zoomBy(pinch / d); pinch = d; return; }
    moved += Math.hypot(dx, dy);
    if (moved > 7) pan(dx, dy);
  });
  const lift = (e) => {
    if (!touches.delete(e.pointerId)) return;
    if (e.type === "pointerup" && moved <= 7 && !touches.size) tap(e.clientX, e.clientY);
  };
  cv.addEventListener("pointerup", lift);
  cv.addEventListener("pointercancel", lift);
  cv.addEventListener("wheel", (e) => { e.preventDefault(); zoomBy(Math.exp(S.clamp(e.deltaY, -100, 100) * 0.0015)); }, { passive: false });
  addEventListener("keydown", (e) => {
    if (e.target.closest("input, select, dialog, #tabs")) return;
    const p = { ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] }[e.key];
    if (p && mode !== "home") { e.preventDefault(); pan(...p); }
    else if (e.key === "+" || e.key === "=") zoomBy(0.9);
    else if (e.key === "-") zoomBy(1.1);
    else if (/^[1-4]$/.test(e.key) && mode === "round" && !R.answer && $("done").hidden) {
      const b = $("choices").children[e.key - 1]; if (b && !b.disabled) b.click();
    }
  });

  // Nearest star on screen within finger reach. "want" wins a close call.
  function starAt(x, y, list, want) {
    aim();
    let best = null, bd = 28;
    for (const s of list) {
      if (!up(s.v) || cloudy(s.v)) continue;
      const p = at(s.v); if (!p) continue;
      const d = Math.hypot(p[0] - x, p[1] - y);
      if (s.name === want && d < 16) return s;
      if (d + s.mag < bd) { bd = d + s.mag; best = s; }
    }
    return best;
  }
  function figureAt(x, y, want) {
    aim();
    const l = S.unproject(cam, x, y);
    if (l[2] < 0) return null;
    const v = [0, 1, 2].map((i) => l[0] * mat[0][i] + l[1] * mat[1][i] + l[2] * mat[2][i]);
    const dist = (id) => {
      let d = 180;
      for (const line of Q.con[id].lines) for (let i = 1; i < line.length; i++) d = Math.min(d, S.angleToSegment(v, line[i - 1], line[i]));
      return d;
    };
    let best = null, bd = 8;
    for (const id in Q.con) { const d = dist(id); if (d < bd) { bd = d; best = id; } }
    return want && best && best !== want && dist(want) < bd + 1 ? want : best;
  }
  const bright = stars.filter((s) => s.name && s.mag <= 3.6);

  function tap(x, y) {
    if (mode === "explore") return inspect(x, y);
    if (mode !== "round" || R.answer) return;
    const q = R.qs[R.i];
    if (Q.isFix(q.kind)) {
      const s = q.kind !== "north" && starAt(x, y, bright);
      if (s) { R.sight = s.name; showSight(); }
      return;
    }
    if (q.mode === "find" && q.kind === "con") {
      const id = figureAt(x, y, q.id);
      if (id) answer(id); else $("sub").textContent = "No figure there. Tap on or beside its stars.";
    } else if (q.mode === "find") {
      const s = starAt(x, y, bright, q.id);
      if (s) answer(s.name); else $("sub").textContent = "No bright star there. Zoom in if it is crowded.";
    } else if (q.mode === "hop") {
      const path = Q.hop[q.id].path, s = starAt(x, y, bright, path[R.hopped]);
      if (!s) { $("sub").textContent = "No bright star there. Zoom in if it is crowded."; return; }
      if (s.name !== path[R.hopped]) {
        if (path.slice(0, R.hopped).includes(s.name)) return; // repeat tap on a star already reached
        return answer(s.name);
      }
      R.hopped++;
      if (R.hopped === path.length) return answer(q.id);
      marks = marks.filter((m) => m.type !== "area" && m.type !== "path");
      marks.push({ type: "star", id: s.name, color: MINT, label: true }, { type: "path", ids: path.slice(0, R.hopped), color: MINT });
      $("sub").textContent = `${s.name} reached. ${path.length - R.hopped} to go.`;
      dirty = true;
    }
  }

  // ---------- Rounds ----------
  const show = (id, on) => { $(id).hidden = !on; };
  function setMode(m) {
    hush(); $("where").textContent = "";
    mode = m; lat = Q.LATITUDE; document.body.dataset.mode = m;
    show("tabs", m !== "round"); show("zoom", m !== "home"); show("find", m === "explore"); show("bar", m === "round"); marks = []; picked = null; glide = null; dirty = true;
    show("home", m === "home"); show("round", m !== "home"); show("done", false);
    show("ask", m === "round"); show("feedback", false); show("info", m === "explore"); show("facing", m === "explore");
    show("dots", m === "round"); show("score", m === "round");
    $("top").style.background = m === "explore" ? "none" : "";
    $("prompt").textContent = $("sub").textContent = "";
  }

  function startLevel(i) {
    R = { id: L.LEVELS[i].id, level: i, qs: Q.buildRound(L.LEVELS[i], saved.misses), i: -1, score: 0, streak: 0, results: [] };
    enterRound(); nextQuestion();
  }
  // Rounds are stored after every step, so leaving, a phone call or a reload loses nothing.
  function keepRound() { saved.round = R; save(); }
  function resumeRound() {
    R = JSON.parse(JSON.stringify(saved.round)); R.level = L.LEVELS.findIndex((l) => l.id === R.id);
    enterRound();
    if (R.answer) nextQuestion(); else openQuestion(R.hint);
  }
  function enterRound() {
    setMode("round"); visit("round");
    if (L.LEVELS[R.level].kind === "con") L.LEVELS[R.level].items.forEach(loadArt);
  }

  function nextQuestion() {
    R.i++;
    if (R.i >= R.qs.length) return finish();
    openQuestion(false, R.i > 0);
  }
  function hourText(h) {
    const n = Math.round(h) % 24;
    return n === 0 ? "midnight" : `${n % 12 || 12} ${n < 12 ? "am" : "pm"}`;
  }
  function whereText(q) { // the latitude levels keep the port secret until the answer
    if (q.day === undefined) return "";
    const when = `${dateText(q.day)}, ${hourText(q.hour === undefined ? HOUR : q.hour)}`;
    return q.kind === "polaris" || q.kind === "south" ? `Port ${R.i + 1}. ${when[0].toUpperCase() + when.slice(1)}` : `${q.place}, ${Math.round(q.lat)}° N, ${when}`;
  }
  function openQuestion(hinted, turning) {
    Object.assign(R, { answer: null, hint: hinted, hopped: 0, sight: null, t0: Date.now() });
    keepRound();
    const q = R.qs[R.i];
    lat = q.lat || Q.LATITUDE; lst = q.lst; glide = null;
    $("where").textContent = whereText(q); hear("hearAsk", spoken(q));
    if (Q.isFix(q.kind)) { Object.assign(view, q.view); return showFix(); }
    const area = targetArea(q);
    const h = lookAt(area.mid);
    const to = q.mode === "find"
      ? { az: h.az + q.turn / Math.max(0.35, Math.cos(h.alt * S.D)), alt: S.clamp(h.alt + q.tilt, 15, 80), fov: 95 }
      : { az: h.az, alt: S.clamp(h.alt, 12, 84), fov: q.mode === "hop" ? fitFov(area.radius) : S.clamp(fitFov(area.radius), 80, 115) };
    // The sky is the same all round, so turn to the next question instead of jumping to it.
    if (turning) glideView(to.az, to.alt, to.fov); else Object.assign(view, to);
    showQuestion();
  }

  // ---- Pronunciation. A clip loads and plays only when its button is pressed.
  const clip = new Audio(); clip.preload = "none";
  let hearing = null;
  const hush = () => { clip.pause(); if (hearing) hearing.classList.remove("on"); hearing = null; };
  clip.addEventListener("ended", hush);
  function hear(box, names) {
    if (hearing && $(box).contains(hearing)) hush();
    $(box).replaceChildren(...[...new Set(names)].filter((n) => Say.names[n]).map((n) => {
      const b = document.createElement("button"), text = document.createElement("span");
      b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/><path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11"/></svg>';
      text.textContent = Say.names[n].text; b.append(text);
      b.setAttribute("aria-label", `Hear ${n}, ${Say.names[n].text}`);
      b.onclick = () => {
        hush(); hearing = b; b.classList.add("on");
        const failed = () => { if (hearing === b) { hush(); text.textContent = `${Say.names[n].text} (no sound)`; } };
        clip.onerror = failed; clip.src = Say.file(n);
        const p = clip.play(); if (p) p.catch((e) => { if (e.name !== "AbortError") failed(); });
      };
      return b;
    }));
  }
  // The names an answer teaches. Before the answer only names already on screen may be heard.
  const taught = (q) => (q.kind === "hop" ? Q.hop[q.id].path : q.kind === "north" ? [] : Q.isFix(q.kind) ? [Q.sighted(q)] : [Q.nameOf(q.kind, q.id)]);
  const spoken = (q) => (q.mode === "find" || q.kind === "south" ? taught(q) : []);

  // ---- Position questions
  const HEADING = { 0: "north", 90: "east", 180: "south", 270: "west" };
  const TURN = { 90: "East is 90° to its right.", 180: "South is directly opposite.", 270: "West is 90° to its left." };
  const deg1 = (x) => x.toFixed(1) + "°";
  const signed = (dec) => `${dec < 0 ? "−" : "+"} ${Math.abs(dec).toFixed(1)}`;
  function showFix() {
    const q = R.qs[R.i], north = q.kind === "north", dec = q.kind === "south" && Q.star[q.id].dec;
    marks = [];
    $("prompt").textContent = north ? `Mark true ${HEADING[q.target]}` : q.kind === "south" ? `${q.id} is due south. What is your latitude?` : "What is your latitude?";
    $("sub").textContent = north
      ? [q.target ? `Polaris stands over true north. ${TURN[q.target]}` : "Polaris stands over true north. Put the line on it.", "Horizon ticks are 10° apart.", "Cloud hides Polaris. Use the Dipper's pointers or Cassiopeia."][q.stage] + ` Within ${q.tol}° counts.`
      : q.kind === "polaris"
        ? ["Tap Polaris to measure it. Latitude is 90° minus its zenith angle.", "Tap Polaris to measure its zenith angle.", "Find Polaris and measure it."][q.stage]
        : `Almanac: its declination is ${deg1(Math.abs(dec))} ${dec < 0 ? "south" : "north"}.` + (q.stage ? "" : ` Latitude is its zenith angle ${signed(dec)}°.`);
    if (q.kind !== "north" && !q.stage) marks.push({ type: "star", id: Q.sighted(q), color: CORAL, pulse: true });
    $("choices").replaceChildren();
    show("aim", north); $("mark").textContent = `Mark true ${HEADING[q.target]}`;
    show("dial", !north); setLat(45);
    $("hint").disabled = R.hint && R.qs[R.i].mode !== "hop"; $("hint").textContent = R.hint ? "Hint used" : "Hint, −40 points";
    show("ask", true); show("feedback", false); show("facing", !north);
    if (!north) showSight();
    drawDots(); dirty = true;
  }
  function setLat(v) { $("lat").value = v; $("latOut").textContent = $("lat").value + "° N"; }
  function showSight() {
    const q = R.qs[R.i];
    $("facing").textContent = R.sight ? `Zenith angle ${deg1(Q.zenithAngle(q, R.sight))}` : q.kind === "south" ? "Tap a star to measure its zenith angle" : "";
    marks = marks.filter((m) => m.type !== "star" || m.pulse);
    if (R.sight) marks = [{ type: "star", id: R.sight, color: MINT, text: deg1(Q.zenithAngle(q, R.sight)) }];
    dirty = true;
  }
  function hintFix(q) {
    if (q.kind === "north") {
      marks.push({ type: "figure", id: "UMa", color: MINT, label: true }, { type: "figure", id: "Cas", color: MINT, label: true });
      if (Math.min(...["Merak", "Dubhe"].map((n) => lookAt(Q.star[n].v).alt)) > 5) marks.push({ type: "path", ids: ["Merak", "Dubhe", "Polaris"], color: MINT });
      const dip = Q.con.UMa.mid, cas = Q.con.Cas.mid;
      glideTo(lookAt(dip).alt > lookAt(cas).alt ? dip : cas);
    } else {
      R.sight = Q.sighted(q); showSight(); glideTo(Q.star[R.sight].v);
      $("sub").textContent = q.kind === "polaris" ? "Latitude is 90° minus this zenith angle." : `Latitude is this zenith angle ${signed(Q.star[q.id].dec)}°.`;
    }
  }
  function working(q) {
    if (q.kind === "north") return q.stage === 2 ? `Merak and Dubhe point to Polaris. From Cassiopeia, the open side of the W faces it. ${TURN[q.target] || ""}`.trim()
      : q.target ? `Face Polaris, then turn ${q.target === 270 ? "90° left" : q.target === 90 ? "90° right" : "right around, 180°"}.` : "The point on the horizon straight below Polaris is true north.";
    const za = Q.zenithAngle(q, Q.sighted(q));
    if (q.kind === "polaris") {
      const got = (90 - za).toFixed(1), gap = Math.abs(got - q.lat) >= 0.15;
      return `Polaris: 90\u00a0−\u00a0${za.toFixed(1)}\u00a0=\u00a0${got}°\u00a0N. ${q.place} is at ${q.lat.toFixed(1)}°\u00a0N.${gap ? " The gap is Polaris circling just off the true pole." : ""}`;
    }
    return `${q.id}: ${`${za.toFixed(1)} ${signed(Q.star[q.id].dec)} = ${q.lat.toFixed(1)}° N`.replace(/ /g, "\u00a0")}, the latitude of ${q.place}.`;
  }
  function revealFix(q, given, right) {
    const off = Math.round(Q.miss(q, given));
    marks = [];
    if (q.kind === "north") {
      if (off) marks.push({ type: "heading", az: given, top: 24, color: CORAL, text: "Your mark" });
      marks.push({ type: "heading", az: q.target, top: q.target ? 36 : Math.max(9, lookAt(Q.star.Polaris.v).alt - 3), color: MINT, text: q.target ? `True ${HEADING[q.target]}` : "" });
      if (!q.target) marks.push({ type: "star", id: "Polaris", color: MINT, label: true });
      glideView(q.target, S.clamp(q.target ? 12 : q.lat * 0.4, 12, 22), 100);
    } else {
      const id = Q.sighted(q);
      if (R.sight && R.sight !== id) marks.push({ type: "star", id: R.sight, color: CORAL, label: true });
      marks.push({ type: "star", id, color: MINT, label: true });
      glideTo(Q.star[id].v, 90, 0.06);
    }
    const size = q.kind === "north" ? `${off}° off` : `${off}° off, about ${off * 60} nautical miles`;
    const wrongStar = !right && R.sight && R.sight !== Q.sighted(q) ? `You measured ${R.sight}. ` : "";
    return { verdict: size, note: (right && off ? `${size}. ` : "") + wrongStar + working(q) };
  }

  function showQuestion() {
    const q = R.qs[R.i], name = Q.nameOf(q.kind, q.id);
    marks = [];
    if (q.mode === "name") {
      if (q.kind === "star") marks.push({ type: "star", id: q.id, color: CORAL, pulse: true });
      else if (q.stage === 2) marks.push({ type: "dots", id: q.id, color: CORAL });
      else marks.push({ type: "figure", id: q.id, color: CORAL + (q.stage ? "99" : "") });
    }
    const path = q.mode === "hop" && Q.hop[q.id].path;
    $("prompt").textContent = q.mode === "find" ? `Tap ${name}`
      : q.mode === "name" ? (q.kind === "con" ? "Which constellation is marked?" : "Which star is circled?")
      : q.stage === 2 ? Q.hop[q.id].clue : `Tap ${path.slice(0, -1).join(", ")}, then ${path[path.length - 1]}`;
    $("sub").textContent = q.mode === "hop" ? `${path.length} stars, in order` : q.mode === "find" ? "Drag to look around" : "";
    $("choices").replaceChildren(...(q.choices || []).map((c) => {
      const b = document.createElement("button"); b.textContent = Q.nameOf(q.kind, c); b.dataset.id = c;
      b.onclick = () => answer(c); return b;
    }));
    $("hint").disabled = R.hint && R.qs[R.i].mode !== "hop"; $("hint").textContent = R.hint ? "Hint used" : "Hint, −40 points"; show("aim", false); show("dial", false);
    show("ask", true); show("feedback", false); show("facing", guided()); sayFacing(); drawDots(); dirty = true;
  }

  function drawDots() {
    $("score").textContent = R.score;
    $("dots").innerHTML = R.qs.map((_, i) => `<i class="${i < R.results.length ? (R.results[i] ? "good" : "bad") : i === R.i ? "now" : ""}"></i>`).join("");
  }

  function hint() {
    const q = R.qs[R.i];
    if (R.answer || (R.hint && q.mode !== "hop")) return;
    R.hint = true; keepRound();
    if (Q.isFix(q.kind)) hintFix(q);
    else if (q.mode === "name") {
      const wrong = [...$("choices").children].filter((b) => b.dataset.id !== q.id);
      wrong.sort(() => Math.random() - 0.5).slice(0, 2).forEach((b) => { b.disabled = true; });
    } else {
      const v = q.mode === "hop" ? Q.star[Q.hop[q.id].path[R.hopped]].v : targetArea(q).mid;
      const deg = q.mode === "hop" ? 6 : q.kind === "con" ? 18 : 12;
      // Offset the circle so its center does not give the answer away.
      const turn = Math.random() * 6.28, east = S.centroid([[-v[1], v[0], 1e-9]]);
      const north = [v[1] * east[2] - v[2] * east[1], v[2] * east[0] - v[0] * east[2], v[0] * east[1] - v[1] * east[0]];
      const off = Math.tan(deg * 0.5 * S.D);
      const c = S.centroid([v.map((x, i) => x + off * (Math.cos(turn) * east[i] + Math.sin(turn) * north[i]))]);
      marks = marks.filter((m) => m.type !== "area"); marks.push({ type: "area", v: c, deg });
      glideTo(c);
    }
    $("hint").textContent = q.mode === "hop" ? "Show the next star's area" : "Hint used";
    $("hint").disabled = q.mode !== "hop";
    dirty = true;
  }

  function answer(given) {
    if (R.answer) return;
    const q = R.qs[R.i], right = Q.correct(q, given), fixing = Q.isFix(q.kind);
    R.streak = right ? R.streak + 1 : 0;
    const pts = Q.points({ right, seconds: (Date.now() - R.t0) / 1000, streak: R.streak, hint: R.hint, mode: q.mode });
    R.score += pts; R.results.push(right); R.answer = { given };
    if (fixing) return showFeedback(right, pts, revealFix(q, given, right));
    const area = targetArea(q), m = saved.misses[q.id] || 0;
    saved.misses[q.id] = right ? Math.max(0, m - 1) : Math.min(4, m + 1); save();

    const name = Q.nameOf(q.kind, q.id), path = q.kind === "hop" && Q.hop[q.id].path;
    marks = [];
    if (!right && q.mode !== "name") {
      if (q.kind === "con") marks.push({ type: "figure", id: given, color: CORAL, label: true });
      else if (Q.star[given]) marks.push({ type: "star", id: given, color: CORAL, label: true });
    }
    if (q.kind === "con") marks.push({ type: "art", id: q.id }, { type: "figure", id: q.id, color: MINT, label: true, art: true });
    else if (q.kind === "star") marks.push({ type: "star", id: q.id, color: MINT, label: true });
    else marks.push({ type: "path", ids: path, color: MINT }, ...path.map((n) => ({ type: "star", id: n, color: MINT, label: true })));

    const verdict = q.mode === "name" ? `Not ${Q.nameOf(q.kind, given)}. This is ${name}`
      : q.kind === "hop" ? `That was ${given}` : `That was ${Q.nameOf(q.kind, given)}. ${name} is marked in green`;
    const note = noteFor(q) + (q.kind === "con" ? ` Now at azimuth ${bearing(lookAt(area.mid))}.` : "");
    if (q.kind === "con") reveal(q.id); else glideTo(area.mid, fitFov(area.radius));
    showFeedback(right, pts, { verdict, note });
  }
  function showFeedback(right, pts, { verdict, note }) {
    $("verdict").className = right ? "good" : "bad";
    $("verdict").textContent = right ? `Correct, +${pts}${R.streak > 1 ? `. ${R.streak} in a row` : ""}` : verdict;
    $("note").textContent = note; hear("hearAsk", []); hear("hearNote", taught(R.qs[R.i]));
    $("next").textContent = R.i === R.qs.length - 1 ? "See results" : "Next";
    $("sub").textContent = "";
    show("ask", false); show("feedback", true); show("facing", false); drawDots();
    dirty = true;
    $("next").focus({ preventScroll: true });
    keepRound();
  }
  const noteFor = (q) => (q.kind === "con" ? L.CONSTELLATIONS[q.id].note : q.kind === "star" ? L.STARS[q.id] : Q.hop[q.id].note);

  const pip = (on) => `<svg viewBox="0 0 24 24" class="${on ? "on" : ""}"><path d="M12 1.5l2.6 7.9 7.9 2.6-7.9 2.6L12 22.5l-2.6-7.9L1.5 12l7.9-2.6z"/></svg>`;
  const pips = (n) => [1, 2, 3].map((i) => pip(i <= n)).join("");

  function finish() {
    const lv = L.LEVELS[R.level], right = R.results.filter(Boolean).length, passed = right >= Q.PASS;
    saved.best[lv.id] = Math.max(saved.best[lv.id] || 0, right); delete saved.round; save();
    const opened = Q.opens(lv.id), next = opened[0];
    marks = []; dirty = true; R.answer = "done";
    show("done", true); show("zoom", false); show("feedback", false); show("ask", false);
    $("doneTitle").textContent = passed ? `${lv.name} complete` : `${right} of ${Q.ROUND} correct`;
    $("donePips").innerHTML = pips(Q.starsFor(right));
    $("doneText").textContent = passed
      ? `${right} of ${Q.ROUND} correct, ${R.score} points.${next ? ` ${opened.map((l) => l.name).join(" and ")} ${opened.length > 1 ? "are" : "is"} open.` : ""}`
      : `${R.score} points. ${Q.PASS} correct answers ${next ? "open the next level" : "complete it"}.`;
    const ids = Q.isFix(lv.kind) ? [] : [...new Set(R.qs.filter((_, i) => !R.results[i]).map((q) => q.id))];
    $("missed").replaceChildren(...ids.map((id) => {
      const li = document.createElement("li"), b = document.createElement("strong"), q = R.qs.find((x) => x.id === id);
      b.textContent = (q.kind === "hop" ? Q.hop[id].path.join(" to ") : Q.nameOf(q.kind, id)) + ". ";
      li.append(b, noteFor(q)); return li;
    }));
    $("again").textContent = passed && next ? `Play ${next.name}` : "Try again";
    $("again").onclick = () => startLevel(passed && next ? L.LEVELS.indexOf(next) : R.level);
    $("again").focus({ preventScroll: true });
  }

  // ---------- Home and explore ----------
  const passed = (l) => (saved.best[l.id] || 0) >= Q.PASS;
  let scrolled = 0;
  function goHome(tab) {
    R = null; setMode("home"); lst = 16; // Orion rising out of the sea
    Object.assign(view, W >= 900 ? { az: 87, alt: 21, fov: 100 } : { az: 104, alt: -23, fov: 100 });
    show("learn", tab !== "progress"); show("progress", tab === "progress");
    if (tab === "progress") { drawProgress(); $("home").scrollTop = 0; } else { drawLevels(); $("home").scrollTop = scrolled; }
  }
  function nextUp() {
    const i = L.LEVELS.findIndex((l, k) => unlocked(k) && !passed(l));
    return i < 0 ? L.LEVELS.length - 1 : i;
  }
  function drawLevels() {
    const r = saved.round, l = r ? L.LEVELS.find((x) => x.id === r.id) : L.LEVELS[nextUp()];
    const done = r ? r.results.length : 0;
    $("resumeName").textContent = `${r ? "Resume" : passed(l) ? "Replay" : "Play"} ${l.name}`;
    $("resumeText").textContent = r ? (done >= Q.ROUND ? "See your results" : `Question ${done + 1} of ${Q.ROUND}, ${r.score} points`) : l.blurb;
    const split = L.LEVELS.findIndex((x) => x.id === "north");
    const group = (name, from, to) => {
      const set = L.LEVELS.slice(from, to);
      return `<h2>${name}</h2><p>${set.filter(passed).length} of ${set.length} passed</p><ol>` + set.map((x, k) => {
        const i = from + k, open = unlocked(i), best = saved.best[x.id] || 0;
        const rank = !open ? "Locked" : passed(x) ? `<span class="pips" role="img" aria-label="${Q.starsFor(best)} of 3 stars">${pips(Q.starsFor(best))}</span>` : best ? `Best ${best} of 10` : "Open";
        return `<li><button data-level="${i}" data-open="${open ? 1 : 0}"><h3>${x.name}</h3><small>${x.blurb}</small><span class="rank">${rank}</span></button></li>`;
      }).join("") + "</ol>";
    };
    $("levelList").innerHTML = group("Learn the sky", 0, split) + group("Find your position", split);
  }
  function drawProgress() {
    const best = (l) => saved.best[l.id] || 0;
    $("totals").textContent = `${L.LEVELS.filter(passed).length} of ${L.LEVELS.length} levels passed, ${L.LEVELS.reduce((a, l) => a + Q.starsFor(best(l)), 0)} of ${3 * L.LEVELS.length} stars earned.`;
    $("bars").innerHTML = L.LEVELS.map((l) => `<li><span>${l.name}</span><i><b style="width:${best(l) * 10}%"></b></i><span>${best(l) || "–"}</span></li>`).join("");
    const weak = Object.keys(saved.misses).filter((id) => saved.misses[id] > 0 && (L.CONSTELLATIONS[id] || L.STARS[id])).sort((a, b) => saved.misses[b] - saved.misses[a]).slice(0, 10);
    $("weakText").textContent = weak.length ? "Missed most. Tap one to see it in the sky." : "Constellations and stars you miss will be listed here.";
    $("weak").replaceChildren(...weak.map((id) => {
      const b = document.createElement("button"); b.textContent = L.CONSTELLATIONS[id] ? Q.con[id].name : id;
      b.onclick = () => { go("explore"); focusOn(id); }; return b;
    }));
  }

  // ---- One dialog for level details and confirmations
  function ask(title, text, meta, yes, act, no = "Close") {
    $("sheetTitle").textContent = title; $("sheetText").textContent = text; $("sheetMeta").textContent = meta;
    $("sheetYes").textContent = yes; $("sheetNo").textContent = no; show("sheetNo", !!no);
    $("sheetYes").onclick = () => { $("sheet").close(); act(); };
    $("sheet").showModal();
  }
  // Greets a new player once. From the Progress tab it only explains, so it cannot end a paused round.
  function welcome(first) {
    ask("Star Nav", "Learn the constellations, then the stars sailors steer by, then find north and your latitude from the sky alone.",
      `Drag to look around. Pinch or use + and − to zoom. Each round is ${Q.ROUND} questions, and ${Q.PASS} right opens the next level. Progress is saved in this browser only.`,
      first ? `Start with ${L.LEVELS[0].name}` : "Got it", () => { if (first) startLevel(0); }, first ? "Look around first" : "");
    $("sheetYes").focus();
    saved.welcomed = true; save();
  }
  function levelSheet(i) {
    const l = L.LEVELS[i], best = saved.best[l.id] || 0;
    if (!unlocked(i)) {
      const need = L.LEVELS.findIndex((x, k) => (l.after ? x.id === l.after : k === i - 1));
      return ask(l.name, `Locked. Get ${Q.PASS} of ${Q.ROUND} right in ${L.LEVELS[need].name} to open it.`, L.HOW[l.kind], `See ${L.LEVELS[need].name}`, () => levelSheet(need));
    }
    const r = saved.round, other = r && L.LEVELS.find((x) => x.id === r.id);
    if (r && r.id === l.id) return ask(l.name, L.HOW[l.kind], `You are on question ${Math.min(Q.ROUND, r.results.length + 1)} of ${Q.ROUND}.`, "Resume", resumeRound);
    ask(l.name, L.HOW[l.kind], `${Q.ROUND} questions, ${Q.PASS} right to pass.${best ? ` Your best is ${best}.` : ""}${r ? ` Starting this ends your paused ${other.name} round.` : ""}`, "Start", () => startLevel(i));
  }

  // ---- Screens follow the address, so the phone's back gesture works.
  let here = "";
  function visit(name) {
    if (here === "levels" && name !== "levels") scrolled = $("home").scrollTop || scrolled;
    here = name;
    if (location.hash !== "#" + name) location.hash = name;
    for (const b of $("tabs").children) if (b.dataset.go === name) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
  }
  function go(name) {
    if (name === "round" && saved.round) return resumeRound();
    if (name !== "explore" && name !== "progress") name = "levels";
    if ($("sheet").open) $("sheet").close();
    visit(name);
    if (name === "explore") explore(); else goHome(name);
  }
  addEventListener("hashchange", () => { const h = location.hash.slice(1) || "levels"; if (h !== here) go(h); });
  $("home").addEventListener("scroll", () => { if (here === "levels" && !$("learn").hidden && mode === "home") scrolled = $("home").scrollTop; }, { passive: true });

  function nudge(d) { view.az = S.mod(view.az + d, 360); glide = null; dirty = true; }
  function explore() {
    setMode("explore"); Object.assign(view, { az: 180, alt: 32, fov: 100 });
    const now = new Date();
    $("turn").value = Math.min(364, Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - new Date(now.getFullYear(), 0, 1)) / 864e5));
    setDay(); $("find").value = "";
    $("infoName").textContent = "Explore the sky"; hear("hearInfo", []);
    $("infoText").textContent = "Tap any star or figure, or pick one from the list. Seen from 40°\u00a0N.";
  }
  {
    const opts = (name, ids, text) => `<optgroup label="${name}">${ids.sort((a, b) => text(a).localeCompare(text(b))).map((id) => `<option value="${id}">${text(id)}</option>`).join("")}</optgroup>`;
    $("find").innerHTML = '<option value="">Find a constellation or star</option>' + opts("Constellations", Object.keys(L.CONSTELLATIONS), (id) => Q.con[id].name) + opts("Navigation stars", Object.keys(L.STARS), (id) => id);
  }
  // Show one target. If it is too low at 10 pm on the chosen date, move to the date when it stands highest.
  function focusOn(id) {
    const v = L.CONSTELLATIONS[id] ? Q.con[id].mid : Q.star[id].v;
    const high = (day) => S.altAzOf(S.toLocal(S.skyMatrix(lat, S.lstOn(day, HOUR)), v)).alt;
    let moved = "";
    if (high(+$("turn").value) < 15) {
      let best = 0; for (let d = 1; d < 365; d++) if (high(d) > high(best)) best = d;
      $("turn").value = best; setDay(); moved = ` Date moved to ${dateText(best)}, when it stands highest at 10 pm.`;
    }
    if (L.CONSTELLATIONS[id]) pickFigure(id); else { pickStar(stars.find((s) => s.name === id)); glideTo(v, 80, 0.06); }
    picked.text += moved; describe(); $("find").value = id;
  }
  function setDay() {
    const day = +$("turn").value;
    lst = S.lstOn(day, HOUR); $("date").textContent = `${dateText(day)}, 10 pm`; describe(); dirty = true;
  }
  function inspect(x, y) {
    const s = starAt(x, y, stars.filter((t) => t.mag < 4.6)), id = s ? null : figureAt(x, y);
    marks = []; picked = null; dirty = true; $("find").value = "";
    if (s) pickStar(s); else if (id) pickFigure(id);
  }
  function pickStar(s) {
    const c = Q.con[s.con], nav = L.STARS[s.name] || (L.TOO_FAR_SOUTH.includes(s.name) ? "An almanac navigation star, always low from here." : "");
    marks = Art[s.con] ? [{ type: "art", id: s.con }] : []; dirty = true;
    $("infoName").textContent = s.name || (s.desig && c ? `${s.desig} ${c.gen}` : `HIP ${s.hip}`); hear("hearInfo", [s.name]);
    picked = { v: s.v, text: `${c ? c.name + ", " : ""}magnitude ${s.mag.toFixed(1)}. ${nav}` }; describe();
  }
  function pickFigure(id) {
    const known = L.CONSTELLATIONS[id];
    marks = known ? [{ type: "art", id }] : []; dirty = true;
    if (known) reveal(id);
    marks.push({ type: "figure", id, color: CORAL });
    $("infoName").textContent = Q.con[id].name + (known ? ", " + known.means : ""); hear("hearInfo", [Q.con[id].name]);
    picked = { v: Q.con[id].mid, figure: true, text: known ? known.note : "Not part of the levels." }; describe();
  }
  function describe() {
    if (!picked) return;
    const h = lookAt(picked.v);
    $("infoText").textContent = `${picked.text || ""} ${h.alt > 0 ? `Azimuth ${bearing(h)}.` : "Now below the horizon."}`;
  }

  $("levelList").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) levelSheet(+b.dataset.level); });
  $("resume").onclick = () => (saved.round ? resumeRound() : startLevel(nextUp()));
  $("tabs").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) go(b.dataset.go); });
  $("find").onchange = (e) => { if (e.target.value) focusOn(e.target.value); };
  $("sheetNo").onclick = () => $("sheet").close();
  $("sheet").addEventListener("click", (e) => { if (e.target === $("sheet")) $("sheet").close(); }); // tap outside
  $("how").onclick = () => welcome(false);
  $("reset").onclick = () => ask("Reset progress?", "This erases every score, star and paused round on this device.", "It cannot be undone.", "Erase everything", () => {
    saved = { best: {}, misses: {}, welcomed: true }; save(); drawProgress();
  }, "Keep progress");
  $("quit").onclick = $("home2").onclick = () => go("levels");
  $("left").onclick = () => nudge(-1);
  $("right").onclick = () => nudge(1);
  $("zoomIn").onclick = () => zoomBy(0.8);
  $("zoomOut").onclick = () => zoomBy(1.25);
  $("next").onclick = nextQuestion;
  $("hint").onclick = hint;
  $("mark").onclick = () => answer(S.mod(view.az, 360));
  $("lat").oninput = () => setLat($("lat").value);
  $("less").onclick = () => setLat(+$("lat").value - 1);
  $("more").onclick = () => setLat(+$("lat").value + 1);
  $("submit").onclick = () => answer(+$("lat").value);
  $("turn").oninput = setDay;

  // Read-only hook for the browser test.
  window.starNav = {
    get round() { return R; }, view, get lst() { return lst; },
    screenOf(kind, id) { aim(); return at(kind === "star" ? Q.star[id].v : id); },
  };

  const isNew = !saved.welcomed && !saved.round && !Object.keys(saved.best).length;
  resize(); go(location.hash.slice(1)); if (isNew) welcome(true); requestAnimationFrame(frame);
})();
