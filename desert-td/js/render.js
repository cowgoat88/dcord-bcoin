// Draws one city's board. Reads state and sim events; never changes the state.
(function (root) {
  "use strict";
  const DTD = root.DTD;
  const D = DTD.data, S = DTD.sim, P = DTD.path;
  const { W, H, FIELD, GATES } = D.RULES;
  const U = 48; // art is drawn in units of 48 per tile, then scaled
  const TAU = Math.PI * 2;

  const still = root.matchMedia && root.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let canvas, ctx, ground, dark, dctx;
  let scale = 1, scroll = 0, rows = H;       // device pixels per unit; first visible row; visible rows
  let fx = [], prev = new Map(), shake = 0, dusk = 0, clock = 0;
  const angles = new Map();

  function noise(i) { const v = Math.sin(i * 127.1 + 11.7) * 43758.5453; return v - Math.floor(v); }

  function init(el) {
    canvas = el; ctx = el.getContext("2d");
    dark = document.createElement("canvas"); dctx = dark.getContext("2d");
  }

  // Fits the board to the space: whole board when possible, otherwise full width with vertical scroll.
  function resize(w, h, narrow) {
    const tile = narrow ? Math.min(w / W, h / (FIELD + 0.4)) : Math.min(w / W, h / H);
    rows = Math.min(H, h / tile);
    const dpr = Math.min(2.5, root.devicePixelRatio || 1);
    canvas.style.width = tile * W + "px"; canvas.style.height = tile * rows + "px";
    canvas.width = Math.round(tile * W * dpr); canvas.height = Math.round(tile * rows * dpr);
    dark.width = Math.ceil(canvas.width / 3); dark.height = Math.ceil(canvas.height / 3);
    scale = canvas.width / (W * U);
    paintGround();
  }

  function toTile(cx, cy) {
    const r = canvas.getBoundingClientRect();
    return [Math.floor((cx - r.left) / r.width * W), Math.floor((cy - r.top) / r.height * rows + scroll)];
  }

  // ---- shapes ------------------------------------------------------------
  function poly(c, pts, fill) { c.beginPath(); c.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) c.lineTo(pts[i], pts[i + 1]); c.closePath(); if (fill) { c.fillStyle = fill; c.fill(); } }
  function disc(c, x, y, r, fill) { c.beginPath(); c.arc(x, y, r, 0, TAU); c.fillStyle = fill; c.fill(); }
  function oval(c, x, y, rx, ry, fill, rot) { c.beginPath(); c.ellipse(x, y, rx, ry, rot || 0, 0, TAU); c.fillStyle = fill; c.fill(); }
  function rect(c, x, y, w, h, fill) { c.fillStyle = fill; c.fillRect(x, y, w, h); }
  function line(c, pts, color, w) { c.beginPath(); c.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) c.lineTo(pts[i], pts[i + 1]); c.strokeStyle = color; c.lineWidth = w; c.stroke(); }
  // A mud-brick block with its lit face to the left and shade to the right.
  function block(c, x, y, w, h, lit, shade, top) {
    rect(c, x, y, w * 0.62, h, lit); rect(c, x + w * 0.62, y, w * 0.38, h, shade);
    rect(c, x, y, w, Math.max(2, h * 0.12), top);
  }
  function dome(c, x, y, r, lit, shade) {
    c.beginPath(); c.moveTo(x - r, y); c.bezierCurveTo(x - r * 1.25, y - r * 0.9, x - r * 0.35, y - r * 1.15, x, y - r * 1.6);
    c.bezierCurveTo(x + r * 0.35, y - r * 1.15, x + r * 1.25, y - r * 0.9, x + r, y); c.closePath(); c.fillStyle = lit; c.fill();
    c.save(); c.clip(); c.beginPath(); c.ellipse(x + r * 0.95, y - r * 0.4, r * 0.8, r * 1.3, 0.1, 0, TAU); c.fillStyle = shade; c.fill(); c.restore();
  }
  function palm(c, x, y, s) {
    oval(c, x + 12 * s, y + 1, 15 * s, 4 * s, "rgba(90,40,20,.25)");
    c.beginPath(); c.moveTo(x - 2 * s, y); c.quadraticCurveTo(x + 4 * s, y - 14 * s, x + 1 * s, y - 27 * s); c.lineWidth = 4 * s; c.strokeStyle = "#7a4a2c"; c.stroke();
    for (let i = 0; i < 7; i++) {
      const a = -Math.PI * 1.08 + i * Math.PI * 1.16 / 6, ex = x + s + Math.cos(a) * 18 * s, ey = y - 27 * s + Math.sin(a) * 11 * s + 8 * s;
      c.beginPath(); c.moveTo(x + s, y - 28 * s); c.quadraticCurveTo(x + s + Math.cos(a) * 12 * s, y - 38 * s + Math.sin(a) * 6 * s, ex, ey);
      c.quadraticCurveTo(x + s + Math.cos(a) * 9 * s, y - 29 * s, x + s, y - 26 * s); c.fillStyle = i < 3 ? "#5d8a3c" : "#3f6a35"; c.fill();
    }
  }

  // ---- ground (painted once per size) --------------------------------------
  function paintGround() {
    ground = document.createElement("canvas");
    ground.width = canvas.width; ground.height = Math.round(H * U * scale);
    const c = ground.getContext("2d");
    c.scale(scale, scale);
    const w = W * U, f = FIELD * U, h = H * U;
    let g = c.createLinearGradient(0, 0, 0, f);
    g.addColorStop(0, "#e59a58"); g.addColorStop(0.45, "#eeb470"); g.addColorStop(1, "#f2c583");
    rect(c, 0, 0, w, f, g);
    // dune crests: a lit windward sweep above a shaded slip face
    for (let i = 0; i < 9; i++) {
      const y = 50 + i * 78 + noise(i) * 26, x0 = -80 + noise(i + 9) * 260, len = 330 + noise(i + 20) * 330, k = 16 + noise(i + 31) * 18;
      c.beginPath(); c.moveTo(x0, y + 8); c.bezierCurveTo(x0 + len * 0.3, y - k, x0 + len * 0.6, y - k * 1.2, x0 + len, y + 6);
      c.bezierCurveTo(x0 + len * 0.7, y + k * 0.5, x0 + len * 0.4, y + k * 0.9, x0, y + 8); c.fillStyle = "rgba(190,98,48,.2)"; c.fill();
      c.beginPath(); c.moveTo(x0, y + 8); c.bezierCurveTo(x0 + len * 0.3, y - k, x0 + len * 0.6, y - k * 1.2, x0 + len, y + 6); c.lineWidth = 2.5; c.strokeStyle = "rgba(255,232,180,.55)"; c.stroke();
    }
    for (let i = 0; i < 150; i++) { const x = noise(i + 60) * w, y = noise(i + 300) * f; line(c, [x, y, x + 8 + noise(i) * 14, y - 1.5], "rgba(160,84,40,.16)", 1.5); }
    for (let i = 0; i < 26; i++) { const x = noise(i + 500) * w, y = noise(i + 640) * f, r = 2 + noise(i) * 4; oval(c, x + 2, y + 2, r * 1.4, r * 0.7, "rgba(90,40,20,.25)"); oval(c, x, y, r * 1.2, r * 0.8, "#c98652"); }
    c.fillStyle = "rgba(110,50,20,.055)";
    for (let y = 0; y < FIELD; y++) for (let x = 0; x < W; x++) if ((x + y) % 2) c.fillRect(x * U, y * U, U, U);
    // caravan entry
    g = c.createLinearGradient(0, 0, 0, U * 1.2); g.addColorStop(0, "rgba(110,40,30,.55)"); g.addColorStop(1, "rgba(110,40,30,0)");
    rect(c, GATES[0] * U, 0, U * 2, U * 1.2, g);

    // city floor
    rect(c, 0, f, w, h - f, "#c87f4d");
    for (let y = FIELD; y < H; y++) for (let x = 0; x < W; x++) { rect(c, x * U + 1.5, y * U + 1.5, U - 3, U - 3, noise(x * 7 + y * 31) > 0.5 ? "#d9945c" : "#d48d55"); }
    rect(c, 6 * U, f, 2 * U, h - f, "#e3a86c");
    for (let i = 0; i < 20; i++) line(c, [6 * U + 6, f + i * 13, 8 * U - 6, f + i * 13], "rgba(150,80,40,.22)", 1.5);
    // the wall
    rect(c, 0, f + U - 6, w, 14, "rgba(80,30,20,.3)");
    for (let x = 0; x < W; x++) {
      if (GATES.includes(x)) continue;
      const X = x * U;
      rect(c, X, f + 10, U, U - 12, "#b9643b");
      rect(c, X, f + 10, U, 7, "#e8a869");
      for (let j = 0; j < 3; j++) { rect(c, X + 3 + j * 16, f + 1, 10, 11, "#e8a869"); rect(c, X + 10 + j * 16, f + 1, 3, 11, "#a9562f"); }
      line(c, [X, f + 28, X + U, f + 28], "rgba(90,35,20,.3)", 1.5); line(c, [X + (x % 2 ? 14 : 34), f + 28, X + (x % 2 ? 14 : 34), f + 45], "rgba(90,35,20,.3)", 1.5);
    }
    for (const gx of [5.55, 8.02]) { // gate towers
      const X = gx * U;
      block(c, X, f - 16, 21, U + 12, "#e3a063", "#a8552f", "#f3c288");
      dome(c, X + 10.5, f - 15, 10, "#1fa39b", "#0c6f70");
    }
    rect(c, 6 * U, f + 4, 2 * U, 9, "#8d4527");
    c.beginPath(); c.moveTo(6 * U, f + U - 2); c.lineTo(6 * U, f + 24); c.quadraticCurveTo(7 * U, f + 2, 8 * U, f + 24); c.lineTo(8 * U, f + U - 2); c.closePath(); c.fillStyle = "rgba(70,25,20,.5)"; c.fill();
    for (const [x, y, s] of [[0.35, 0.95, 1], [13.6, 1.3, 1.1], [13.1, 7.9, 0.8], [0.3, 8.9, 0.85]]) palm(c, x * U, y * U, s);
  }

  // ---- buildings -----------------------------------------------------------
  const BUILD = {
    house(c, l) {
      if (l > 1) block(c, 16, 6, 22, 24, "#edbb80", "#b36a3e", "#f9d9a4");
      block(c, 7, 20, 34, 22, "#f0c48b", "#bd7446", "#fbdfae");
      rect(c, 13, 28, 8, 14, "#6a2f20"); rect(c, 30, 27, 5, 6, "#6a2f20");
      if (l > 1) rect(c, 22, 13, 5, 6, "#6a2f20");
      if (l > 2) { dome(c, 27, 7, 8, "#1fa39b", "#0c6f70"); rect(c, 7, 36, 34, 2, "#1fa39b"); }
    },
    well(c, l) {
      oval(c, 24, 33, 16, 9, "#a65a34"); oval(c, 24, 30, 16, 9, "#eebc82"); oval(c, 24, 30, 11, 6, "#0f6d7a"); oval(c, 21, 29, 5, 2, "#6fd0cf");
      rect(c, 9, 10, 3, 20, "#7a4a2c"); rect(c, 36, 10, 3, 20, "#7a4a2c"); poly(c, [5, 13, 24, 3, 43, 13], l > 1 ? "#1b8f8a" : "#a9562f"); line(c, [24, 11, 24, 26], "#4d2a1a", 1.5);
      if (l > 2) { disc(c, 24, 6, 3, "#ffd65c"); }
    },
    bazaar(c, l) {
      rect(c, 6, 24, 36, 17, "#a45a36"); rect(c, 6, 24, 22, 17, "#cf8a55");
      for (let i = 0; i < 6; i++) poly(c, [6 + i * 6, 14, 12 + i * 6, 14, 13 + i * 6, 26, 5 + i * 6, 26], i % 2 ? "#fbe6c2" : l > 2 ? "#0f8b8d" : "#b3262e");
      disc(c, 13, 35, 4, "#f0b429"); disc(c, 21, 36, 4, "#d2502c"); disc(c, 30, 35, 4, "#6b8f3a");
      if (l > 1) { line(c, [24, 14, 24, 3], "#6a2f20", 2); poly(c, [24, 3, 35, 6, 24, 10], "#0f8b8d"); }
    },
    lair(c, l) {
      poly(c, [3, 42, 8, 18, 17, 8, 29, 6, 40, 17, 45, 42], "#8a3f33"); poly(c, [29, 6, 40, 17, 45, 42, 30, 42, 27, 20], "#5a2430");
      c.beginPath(); c.moveTo(12, 42); c.quadraticCurveTo(12, 21, 24, 20); c.quadraticCurveTo(35, 21, 35, 42); c.closePath(); c.fillStyle = "#250d18"; c.fill();
      disc(c, 19, 31, 2.6, "#ffcf4a"); disc(c, 28, 31, 2.6, "#ffcf4a");
      for (let i = 0; i < l + 1; i++) poly(c, [14 + i * 6, 42, 16.5 + i * 6, 35, 19 + i * 6, 42], "#fbe6c2");
    },
    workshop(c, l) {
      block(c, 6, 18, 36, 24, "#dfa067", "#9b5231", "#f3c288"); rect(c, 31, 4, 7, 16, "#7d3c28"); rect(c, 12, 26, 15, 16, "#4a1f18"); rect(c, 14, 34, 11, 8, "#ff8a3a");
      c.save(); c.translate(14, 12); for (let i = 0; i < 8; i++) { c.rotate(TAU / 8); rect(c, -2.5, -10, 5, 6, l > 1 ? "#f2c14e" : "#a7a2a0"); } disc(c, 0, 0, 7, l > 1 ? "#f2c14e" : "#a7a2a0"); disc(c, 0, 0, 3, "#5a2a20"); c.restore();
    }
  };

  function drawPalace(c, hpShare) {
    const x = 6 * U, y = 16 * U;
    oval(c, x + U, y + U * 1.86, U * 0.98, 9, "rgba(80,30,20,.3)");
    for (const dx of [4, 80]) { block(c, x + dx, y + 26, 13, 60, "#f7d7a4", "#c07a4a", "#fff0cd"); dome(c, x + dx + 6.5, y + 27, 8, "#1fa39b", "#0c6f70"); }
    block(c, x + 17, y + 44, 62, 42, "#fbe0b3", "#c98755", "#fff0cd");
    dome(c, x + 48, y + 45, 23, "#25b0a6", "#0c6f70"); line(c, [x + 48, y + 9, x + 48, y + 2], "#f2c14e", 2.5); disc(c, x + 48, y + 2, 3, "#ffd65c");
    c.beginPath(); c.moveTo(x + 39, y + 86); c.lineTo(x + 39, y + 66); c.quadraticCurveTo(x + 48, y + 52, x + 57, y + 66); c.lineTo(x + 57, y + 86); c.closePath(); c.fillStyle = "#6a2430"; c.fill();
    for (const dx of [25, 66]) { c.beginPath(); c.arc(x + dx + 3, y + 62, 4, Math.PI, 0); c.lineTo(x + dx + 7, y + 72); c.lineTo(x + dx - 1, y + 72); c.closePath(); c.fillStyle = "#6a2430"; c.fill(); }
    rect(c, x + 17, y + 79, 62, 3, "#1fa39b");
    rect(c, x + 8, y + 90, 80, 6, "rgba(60,20,20,.55)"); rect(c, x + 9, y + 91, 78 * Math.max(0, hpShare), 4, hpShare > 0.5 ? "#35c0a5" : hpShare > 0.25 ? "#f0b429" : "#e2402f");
  }

  function drawWonder(c, w) {
    const x = 6 * U, y = 18 * U, stage = w.stage + (w.pending ? 0.5 : 0);
    if (!stage) {
      c.setLineDash([6, 6]); c.strokeStyle = "rgba(110,45,30,.55)"; c.lineWidth = 2; c.strokeRect(x + 8, y + 10, 80, 80); c.setLineDash([]);
      rect(c, x + 11, y + 40, 74, 20, "#e3a86c"); c.fillStyle = "#7a3423"; c.font = "600 13px Cairo, sans-serif"; c.textAlign = "center"; c.fillText("Wonder site", x + 48, y + 54);
      return;
    }
    c.save(); c.globalAlpha = stage < 1 ? 0.6 : 1;
    poly(c, [x + 2, y + 92, x + 10, y + 76, x + 86, y + 76, x + 94, y + 92], "#fff0cd"); rect(c, x + 14, y + 68, 68, 9, "#e9bf86"); c.restore();
    if (stage > 1) { c.globalAlpha = stage < 2 ? 0.6 : 1; for (let i = 0; i < 5; i++) block(c, x + 17 + i * 13.4, y + 34, 8, 35, "#fff5dc", "#d49a66", "#ffffff"); rect(c, x + 13, y + 27, 70, 8, "#f6d39c"); c.globalAlpha = 1; }
    if (stage > 2) { c.globalAlpha = stage < 3 ? 0.6 : 1; dome(c, x + 48, y + 28, 24, "#ffd24a", "#d68a1c"); disc(c, x + 48, y - 12, 3, "#fff5c4"); c.globalAlpha = 1; }
  }

  // ---- dunes: neighbors run together into one ridge ----------------------------
  // near: which sides (left, right, up, down) continue into another dune or tower
  function drawDune(c, near) {
    const l = near.left ? -1 : 4, r = near.right ? U + 1 : U - 4, lo = near.left ? 17 : 38, ro = near.right ? 17 : 38;
    if (!near.down) { c.beginPath(); c.ellipse((l + r) / 2 + 3, 42, (r - l) / 2, 6, 0, 0, TAU); c.fillStyle = "rgba(80,30,20,.28)"; c.fill(); }
    if (near.up) { poly(c, [11, -8, 37, -8, 41, 20, 7, 20], "#d98d4e"); poly(c, [24, -8, 37, -8, 41, 20, 26, 20], "#b8683a"); }
    const crest = () => { c.moveTo(l, lo); c.bezierCurveTo(l + 9, near.left ? 14 : 24, 15, 9, 24, 10); c.bezierCurveTo(33, 11, r - 9, near.right ? 20 : 24, r, ro); };
    c.beginPath(); crest(); c.lineTo(r, 42); c.quadraticCurveTo(24, 47, l, 42); c.closePath(); c.fillStyle = "#efb873"; c.fill();
    c.beginPath(); c.moveTo(l, lo + 7); c.bezierCurveTo(14, 25, 20, 17, 24, 10); c.bezierCurveTo(33, 11, r - 9, near.right ? 20 : 24, r, ro); c.lineTo(r, 42); c.quadraticCurveTo(24, 47, l, 42); c.closePath(); c.fillStyle = "#c97b45"; c.fill();
    c.beginPath(); crest(); c.lineWidth = 2.5; c.strokeStyle = "#ffe6b3"; c.stroke();
    line(c, [14, 36, 23, 33, 33, 36], "rgba(110,50,25,.3)", 1.5);
  }

  // ---- towers ----------------------------------------------------------------
  function drawTower(c, type, tier, aim, heat, t) {
    if (type === "dune") return drawDune(c, {});
    oval(c, 28, 40, 20, 7, "rgba(80,30,20,.32)");
    const trim = tier === 3 ? "#ffd24a" : tier === 2 ? "#1fa39b" : "#a9562f";
    if (type === "nest") {
      oval(c, 24, 34, 19, 10, "#8c4a2f"); oval(c, 23, 31, 17, 9, "#c98652"); oval(c, 24, 31, 9, 5, "#3a1420");
      const sway = Math.sin(t * 3) * 2;
      c.lineCap = "round"; c.beginPath(); c.moveTo(24, 30); c.bezierCurveTo(38, 26, 38 + sway, 6, 24 + sway, 8); c.lineWidth = 6; c.strokeStyle = "#5e2348"; c.stroke(); c.lineWidth = 2.5; c.strokeStyle = "#a4487c"; c.stroke(); c.lineCap = "butt";
      poly(c, [26 + sway, 4, 26 + sway, 12, 14 + sway, 13], "#9be04a");
      for (let i = 0; i < tier; i++) disc(c, 13 + i * 10, 38, 2.6, trim);
      return;
    }
    poly(c, [8, 40, 12, 24, 36, 24, 40, 40], "#e2a46a"); poly(c, [27, 24, 36, 24, 40, 40, 29, 40], "#a8552f"); rect(c, 11, 22, 26, 4, "#f8d49c"); rect(c, 9.5, 34, 29, 3, trim);
    if (tier === 3) { disc(c, 11, 22, 3, trim); disc(c, 37, 22, 3, trim); }
    if (type === "ballista") {
      c.save(); c.translate(24, 19); c.rotate(aim);
      rect(c, -13, -2.5, 28, 5, "#6a3420"); c.beginPath(); c.moveTo(4, -15); c.quadraticCurveTo(16, 0, 4, 15); c.lineWidth = 4; c.strokeStyle = "#8f4a28"; c.stroke();
      line(c, [4, -15, -8, 0, 4, 15], "#fff0cd", 1.5); poly(c, [22, 0, 13, -4, 13, 4], "#f4f1ea"); c.restore();
    } else if (type === "mortar") {
      c.save(); c.translate(24, 21); c.rotate(aim); rect(c, -5, -8, 21, 16, "#4b3a44"); rect(c, -5, -8, 21, 5, "#7d6a72"); rect(c, 13, -10, 5, 20, trim); c.restore(); disc(c, 24, 21, 9, "#5c4852"); disc(c, 22, 18, 4, "#8b7780");
    } else if (type === "obelisk") {
      poly(c, [17, 26, 20, -4, 24, -12, 28, -4, 31, 26], "#f1d6a8"); poly(c, [24, -12, 28, -4, 31, 26, 24, 26], "#b98054"); poly(c, [20, -4, 24, -12, 28, -4], "#58d6d0");
      c.globalAlpha = 0.5 + Math.sin(t * 2.4) * 0.3; for (let i = 0; i < 3; i++) rect(c, 21, 3 + i * 7, 6, 2.5, "#0f8b8d"); c.globalAlpha = 1;
    } else if (type === "mirror") {
      line(c, [24, 24, 24, 12], "#7a4a2c", 5); c.save(); c.translate(24, 9); c.rotate(aim + Math.PI / 2); oval(c, 0, 0, 17, 9, "#b9791f"); oval(c, 0, -1.5, 14, 7, heat > 0.2 ? "#fffbe0" : "#ffe08a"); oval(c, -4, -3, 5, 2, "#ffffff"); c.restore();
    } else if (type === "spire") {
      poly(c, [19, 25, 22, -2, 26, -2, 29, 25], "#4b4a9c"); poly(c, [24, -2, 26, -2, 29, 25, 24, 25], "#2b2a66"); for (let i = 0; i < 3; i++) oval(c, 24, 18 - i * 7, 8 - i * 1.5, 2.6, "#f2c14e");
      disc(c, 24, -6, 6.5 + Math.sin(t * 5) * 0.8, "rgba(150,210,255,.45)"); disc(c, 24, -6, 4.5, "#dff4ff");
    }
  }

  // ---- monsters (facing right; flipped when walking left) -----------------------
  const BEAST = {
    jackal(c, t) {
      const k = Math.sin(t * 14) * 5;
      line(c, [-7, 3, -9 + k, 12], "#6b3a2a", 3); line(c, [6, 3, 7 - k, 12], "#6b3a2a", 3); line(c, [-9, -1, -17, -6], "#6b3a2a", 4);
      oval(c, 0, 0, 11, 5.5, "#8d5233"); oval(c, -1, -2, 9, 3, "#b87647"); poly(c, [8, -3, 12, -10, 21, -4, 12, 1], "#8d5233"); poly(c, [10, -8, 10, -17, 14, -9], "#4b2420"); disc(c, 14, -6, 1.4, "#ffe25a");
    },
    scarab(c, t) {
      const k = Math.sin(t * 9) * 2;
      for (const x of [-8, 0, 8]) line(c, [x, 2, x + k + 2, 12], "#1e2b33", 3);
      oval(c, 0, -2, 15, 10.5, "#0d5e63"); oval(c, -2, -5, 11, 6, "#23a099"); line(c, [-14, -3, 12, -3], "#083c44", 2); disc(c, 14, -1, 5.5, "#12333c"); line(c, [17, -4, 23, -9], "#12333c", 3); disc(c, 16, -2, 1.5, "#ffcf4a");
    },
    vulture(c, t) {
      const k = Math.sin(t * 8) * 9;
      poly(c, [-3, -20, -17, -26 - k, -9, -15], "#54283a"); poly(c, [-3, -20, -24, -22 - k, -16, -12, -4, -14], "#3d1c30"); poly(c, [2, -20, 24, -24 - k, 15, -13, 3, -14], "#6d3448");
      oval(c, 0, -17, 9, 5.5, "#4a2236"); line(c, [7, -18, 12, -22], "#e9b5a0", 3.5); disc(c, 13, -23, 3.5, "#f0a48c"); poly(c, [15, -24, 21, -21, 15, -21], "#f2c14e");
    },
    mummy(c, t) {
      const k = Math.sin(t * 6) * 3;
      line(c, [-3, 4, -4 + k, 13], "#cdb48a", 5); line(c, [4, 4, 5 - k, 13], "#e6d2a8", 5); rect(c, -7, -10, 14, 16, "#e6d2a8"); rect(c, 2, -10, 5, 16, "#bfa173"); line(c, [4, -7, 16, -8 + k * 0.4], "#e6d2a8", 4.5);
      disc(c, 0, -16, 7, "#efdfba"); for (const y of [-7, -2, 3]) line(c, [-7, y, 7, y + 2], "#a98a5c", 1.3); rect(c, -1, -18, 7, 3, "#2a1420"); disc(c, 3.5, -16.6, 1.4, "#ff5a3c");
    },
    djinn(c, t) {
      const k = Math.sin(t * 4) * 3;
      c.beginPath(); c.moveTo(-8, -6); c.bezierCurveTo(-6, 6, 4 + k, 4, -4 + k, 15); c.bezierCurveTo(10 + k, 8, 9, 2, 9, -6); c.closePath(); c.fillStyle = "rgba(92,80,200,.8)"; c.fill();
      oval(c, 0, -9, 10, 8, "#5a54cf"); oval(c, -3, -11, 5, 4, "#8f8cf0"); disc(c, 1, -20, 6.5, "#6b66da"); poly(c, [-6, -23, 1, -31, 8, -23], "#f2c14e"); disc(c, 3.5, -20, 1.6, "#ffffff"); line(c, [-9, -10, -16, -4 + k], "#5a54cf", 4); line(c, [9, -10, 17, -15 - k], "#5a54cf", 4);
    },
    sandworm(c, t) {
      oval(c, 0, 14, 34, 9, "rgba(120,55,30,.4)");
      for (let i = 5; i >= 0; i--) { const x = -28 + i * 9, y = 6 - Math.sin(i * 0.9 + t * 3) * 7 - i * 1.6; disc(c, x, y, 10 + i * 1.3, "#7d3230"); disc(c, x - 2, y - 3, 8 + i, i % 2 ? "#c0644a" : "#a94e40"); }
      disc(c, 25, -8, 15, "#7d3230"); disc(c, 27, -8, 11, "#2a0d18"); for (let i = 0; i < 8; i++) { const a = i * TAU / 8 + t; poly(c, [27 + Math.cos(a - 0.25) * 11, -8 + Math.sin(a - 0.25) * 11, 27 + Math.cos(a) * 4.5, -8 + Math.sin(a) * 4.5, 27 + Math.cos(a + 0.25) * 11, -8 + Math.sin(a + 0.25) * 11], "#fbe6c2"); }
    }
  };

  // Small stand-alone pictures for buttons and the skill screens.
  const icons = {};
  function icon(kind, key) {
    const id = kind + key;
    if (icons[id]) return icons[id];
    const e = document.createElement("canvas"); e.width = e.height = 112;
    const c = e.getContext("2d"); c.scale(2, 2); c.translate(4, 8);
    if (kind === "tower") { c.translate(0, 4); c.scale(0.94, 0.94); drawTower(c, key, 1, -0.7, 0, 0.4); }
    else if (kind === "building") BUILD[key](c, 2);
    else if (kind === "monster") { c.translate(23, 26); const k = key === "sandworm" ? 0.62 : key === "vulture" ? 1 : 1.12; if (key === "vulture") c.translate(0, 16); c.scale(k, k); BEAST[key](c, key === "vulture" ? 0.2 : 0.3); }
    else if (key === "wall") { block(c, 4, 16, 40, 26, "#e3a063", "#a8552f", "#f3c288"); for (const x of [4, 17, 30]) rect(c, x, 8, 10, 10, "#e8a869"); }
    else { block(c, 9, 22, 30, 20, "#fbe0b3", "#c98755", "#fff0cd"); dome(c, 24, 23, 14, "#25b0a6", "#0c6f70"); }
    return icons[id] = e.toDataURL();
  }

  // ---- events become short effects ------------------------------------------------
  function snapshot(s, me) { // called before each tick, for smooth movement between ticks
    prev = new Map();
    for (const m of s.players[me].monsters) prev.set(m.id, [m.x, m.y]);
  }
  const mid = (v) => (v + 0.5) * U;
  function absorb(s, me) {
    for (const e of s.ev) {
      if (e.p !== me || fx.length > 260) continue;
      if (e.k === "shot") {
        const tw = s.players[me].towers.find((t) => t.x === e.x && t.y === e.y);
        if (tw) angles.set(tw.id, Math.atan2(e.ty - e.y, e.tx - e.x));
        const life = { ballista: 0.14, mortar: 0.3, nest: 0.16, mirror: 0.22, spire: 0.2 }[e.type];
        fx.push({ k: e.type, x: mid(e.x), y: mid(e.y) - 8, tx: mid(e.tx), ty: mid(e.ty), pts: e.pts, r: (e.r || 0) * U, heat: e.heat || 0, t: 0, life });
      } else if (e.k === "pulse") fx.push({ k: "pulse", x: mid(e.x), y: mid(e.y), r: e.r * U, t: 0, life: 0.5 });
      else if (e.k === "die") {
        const n = e.type === "sandworm" ? 26 : 6;
        for (let i = 0; i < n; i++) { const a = Math.random() * TAU, v = 30 + Math.random() * 70; fx.push({ k: "bit", x: mid(e.x), y: mid(e.y), vx: Math.cos(a) * v, vy: Math.sin(a) * v - 40, c: i % 3 ? "#e9b673" : "#8b7bff", t: 0, life: 0.55 }); }
      } else if (e.k === "leak") { fx.push({ k: "text", x: mid(e.x), y: (FIELD + 0.4) * U, text: "-" + e.dmg, c: "#fff", t: 0, life: 1.1 }); shake = Math.min(10, shake + 2 + e.dmg); }
      else if (e.k === "break") fx.push({ k: "boom", x: mid(e.x), y: mid(e.y), r: U * 0.8, t: 0, life: 0.5 });
      else if (e.k === "quake") fx.push({ k: "quake", x: mid(e.x), y: mid(e.y), r: e.r * U, t: 0, life: 0.6 });
      else if (e.k === "blink" || e.k === "rise") fx.push({ k: "puff", x: mid(e.x), y: mid(e.y), c: e.k === "rise" ? "#f3e2b8" : "#7d78f0", t: 0, life: 0.45 });
    }
  }

  function drawFx(dt) {
    const c = ctx;
    fx = fx.filter((f) => (f.t += dt) < f.life);
    for (const f of fx) {
      const q = f.t / f.life;
      if (f.k === "ballista" || f.k === "nest") {
        const x = f.x + (f.tx - f.x) * q, y = f.y + (f.ty - f.y) * q, a = Math.atan2(f.ty - f.y, f.tx - f.x);
        line(c, [x - Math.cos(a) * 13, y - Math.sin(a) * 13, x, y], f.k === "nest" ? "#b6f35c" : "#fff6e0", f.k === "nest" ? 5 : 3);
      } else if (f.k === "mortar") {
        if (q < 0.6) { const k = q / 0.6; disc(c, f.x + (f.tx - f.x) * k, f.y + (f.ty - f.y) * k - Math.sin(k * Math.PI) * 46, 6, "#3a2630"); }
        else { const k = (q - 0.6) / 0.4; c.globalAlpha = 1 - k; disc(c, f.tx, f.ty, f.r * (0.5 + k * 0.5), "#ffb347"); disc(c, f.tx, f.ty, f.r * 0.45, "#fff0c0"); c.globalAlpha = 1; }
      } else if (f.k === "mirror") { c.globalAlpha = (1 - q) * 0.85; line(c, [f.x, f.y - 8, f.tx, f.ty], "#ffb52e", 5 + f.heat * 3); line(c, [f.x, f.y - 8, f.tx, f.ty], "#fffbe0", 2 + f.heat); c.globalAlpha = 1; }
      else if (f.k === "spire") {
        c.globalAlpha = 1 - q; let ax = f.x, ay = f.y - 20;
        for (const p of f.pts) { const bx = mid(p[0]), by = mid(p[1]), pts = [ax, ay]; for (let i = 1; i < 5; i++) pts.push(ax + (bx - ax) * i / 5 + (Math.random() - 0.5) * 16, ay + (by - ay) * i / 5 + (Math.random() - 0.5) * 16); pts.push(bx, by); line(c, pts, "#7fb8ff", 6); line(c, pts, "#ffffff", 2); ax = bx; ay = by; }
        c.globalAlpha = 1;
      } else if (f.k === "pulse" || f.k === "quake") { c.globalAlpha = (1 - q) * 0.6; c.beginPath(); c.arc(f.x, f.y, f.r * (0.3 + q * 0.7), 0, TAU); c.lineWidth = f.k === "quake" ? 9 : 4; c.strokeStyle = f.k === "quake" ? "#7d3230" : "#7ff0e6"; c.stroke(); c.globalAlpha = 1; }
      else if (f.k === "bit") { c.globalAlpha = 1 - q; disc(c, f.x + f.vx * f.t, f.y + f.vy * f.t + 130 * f.t * f.t, 4 * (1 - q) + 1, f.c); c.globalAlpha = 1; }
      else if (f.k === "boom" || f.k === "puff") { c.globalAlpha = 1 - q; disc(c, f.x, f.y, (f.r || 18) * (0.4 + q * 0.6), f.c || "#ff8a3a"); c.globalAlpha = 1; }
      else if (f.k === "text") { c.globalAlpha = 1 - q * q; c.font = "700 26px Cairo, sans-serif"; c.textAlign = "center"; c.lineWidth = 5; c.strokeStyle = "#7a1520"; c.strokeText(f.text, f.x, f.y - q * 34); c.fillStyle = f.c; c.fillText(f.text, f.x, f.y - q * 34); c.globalAlpha = 1; }
    }
  }

  // ---- frame -----------------------------------------------------------------------
  // view: { me (the city on screen), alpha, dt, tab, hover, tool, sel, pending }
  function frame(s, view) {
    const c = ctx, p = s.players[view.me];
    if (!still) clock += view.dt;
    const goal = (view.tab === "city" ? H - rows : 0);
    scroll += (goal - scroll) * Math.min(1, view.dt * (still ? 99 : 9));
    if (Math.abs(goal - scroll) < 0.005) scroll = goal;
    const wantDusk = s.phase === "night" ? 1 : s.phase === "dawn" ? 0.35 : s.left < 100 ? 0.35 * (1 - s.left / 100) : 0;
    dusk += (wantDusk - dusk) * Math.min(1, view.dt * 1.8);
    shake = Math.max(0, shake - view.dt * 22);

    c.setTransform(1, 0, 0, 1, 0, 0);
    const oy = Math.round(scroll * U * scale), sx = still ? 0 : (Math.random() - 0.5) * shake * scale;
    c.drawImage(ground, sx, -oy);
    c.setTransform(scale, 0, 0, scale, sx, -oy);

    // the monsters' route
    if (s.phase === "day" && p.alive) {
      const r = P.route(p.flow); c.beginPath(); r.forEach(([x, y], i) => i ? c.lineTo(mid(x), mid(y)) : c.moveTo(mid(x), mid(y)));
      c.setLineDash([4, 14]); c.lineDashOffset = -clock * 26; c.lineCap = "round"; c.lineJoin = "round"; c.lineWidth = 7; c.strokeStyle = "rgba(150,40,40,.42)"; c.stroke(); c.setLineDash([]); c.lineCap = "butt";
    }

    for (const b of p.buildings) {
      c.save(); c.translate(b.x * U, b.y * U); oval(c, 27, 42, 20, 5, "rgba(80,30,20,.28)");
      if (b.broken) c.globalAlpha = 0.45;
      BUILD[b.type](c, b.level);
      c.globalAlpha = 1;
      if (b.broken) { line(c, [12, 12, 36, 38], "#b3262e", 5); line(c, [36, 12, 12, 38], "#b3262e", 5); }
      else for (let i = 0; i < b.level; i++) disc(c, 19 + i * 6, 45.5, 2, "#fff0cd");
      c.restore();
    }
    drawPalace(c, p.hp / S.realm(p).cityHp);
    if (!s.opts.guided || s.night >= D.UNLOCK.wonder) drawWonder(c, p.wonder);

    const order = p.towers.slice().sort((a, b) => a.y - b.y);
    const full = new Set(p.towers.map((t) => t.x + t.y * W));
    for (const t of order) if (t.wall) {
      const at = t.x + t.y * W;
      c.save(); c.translate(t.x * U, t.y * U);
      drawDune(c, { left: t.x > 0 && full.has(at - 1), right: t.x < W - 1 && full.has(at + 1), up: full.has(at - W), down: full.has(at + W) });
      c.restore();
    }
    for (const t of order) {
      if (t.wall) continue;
      c.save(); c.translate(t.x * U, t.y * U); drawTower(c, t.type, t.tier, angles.has(t.id) ? angles.get(t.id) : -Math.PI / 2, t.heat, clock + t.id);
      if (t.off > 0) { c.fillStyle = "#fff"; c.font = "700 20px Cairo, sans-serif"; c.textAlign = "center"; c.fillText("z", 38, 6); }
      c.restore();
    }

    const walkers = p.monsters.slice().sort((a, b) => a.fly - b.fly || a.y - b.y);
    for (const m of walkers) {
      const o = prev.get(m.id) || [m.x, m.y], far = Math.abs(o[0] - m.x) + Math.abs(o[1] - m.y) > 0.9;
      const x = mid(far ? m.x : o[0] + (m.x - o[0]) * view.alpha), y = mid(far ? m.y : o[1] + (m.y - o[1]) * view.alpha);
      c.save(); c.translate(x, y);
      oval(c, 3, 13, m.type === "sandworm" ? 30 : 12, 4, "rgba(60,20,20,.3)");
      if (m.slowT > 0) { c.beginPath(); c.ellipse(0, 12, 16, 6, 0, 0, TAU); c.lineWidth = 2.5; c.strokeStyle = "#5fe0d8"; c.stroke(); }
      if (m.tx < m.x || (m.dx < 0)) c.scale(-1, 1);
      BEAST[m.type](c, clock * (m.stun > 0 ? 0 : 1) + m.id);
      c.restore();
      const top = y - (m.type === "sandworm" ? 34 : m.fly ? 38 : m.type === "djinn" ? 38 : 28), hw = m.type === "sandworm" ? 26 : 12, q = Math.max(0, m.hp / m.max);
      if (q < 0.995) { rect(c, x - hw - 1, top - 1, hw * 2 + 2, 6, "rgba(50,15,20,.7)"); rect(c, x - hw, top, hw * 2 * q, 4, m.ps ? "#a6e84e" : q > 0.5 ? "#ffd24a" : "#ff6a3c"); }
    }

    if (dusk > 0.01) night(p, view, oy);
    c.setTransform(scale, 0, 0, scale, sx, -oy);
    drawFx(view.dt);
    for (const g of view.pending || []) { // orders the server has not confirmed yet
      c.save(); c.globalAlpha = 0.45; c.translate(g.x * U, g.y * U);
      if (g.b) BUILD[g.b](c, 1); else if (D.TOWERS[g.t].wall) drawDune(c, {}); else drawTower(c, g.t, 1, -Math.PI / 2, 0, 0);
      c.restore();
    }
    drawCursor(s, p, view);
  }

  function night(p, view, oy) {
    const d = dctx, k = scale / 3;
    d.setTransform(1, 0, 0, 1, 0, 0); d.globalCompositeOperation = "source-over"; d.clearRect(0, 0, dark.width, dark.height);
    d.fillStyle = `rgba(24,20,78,${0.66 * dusk})`; d.fillRect(0, 0, dark.width, dark.height);
    d.setTransform(k, 0, 0, k, 0, -oy / 3); d.globalCompositeOperation = "destination-out";
    const glow = (x, y, r, a) => { const g = d.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, `rgba(0,0,0,${a})`); g.addColorStop(1, "rgba(0,0,0,0)"); d.fillStyle = g; d.fillRect(x - r, y - r, r * 2, r * 2); };
    for (const t of p.towers) if (!t.wall) glow(mid(t.x), mid(t.y) - 6, 74, 0.62);
    for (const b of p.buildings) if (!b.broken) glow(mid(b.x), mid(b.y), 52, 0.6);
    glow(7 * U, 17.2 * U, 130, 0.8); for (const x of [5.75, 8.25]) glow(x * U, FIELD * U, 90, 0.75);
    for (const f of fx) if (f.k === "mortar" || f.k === "spire" || f.k === "mirror") glow(f.tx, f.ty, 80, 0.5 * (1 - f.t / f.life));
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.imageSmoothingEnabled = true; ctx.drawImage(dark, 0, 0, canvas.width, canvas.height);
    ctx.setTransform(scale, 0, 0, scale, 0, -oy); ctx.globalCompositeOperation = "lighter";
    for (const x of [5.75, 8.25]) { const r = 34 + Math.sin(clock * 9 + x) * 4, g = ctx.createRadialGradient(x * U, FIELD * U - 22, 0, x * U, FIELD * U - 22, r); g.addColorStop(0, `rgba(255,150,50,${0.7 * dusk})`); g.addColorStop(1, "rgba(255,110,30,0)"); ctx.fillStyle = g; ctx.fillRect(x * U - r, FIELD * U - 22 - r, r * 2, r * 2); }
    ctx.globalCompositeOperation = "source-over";
  }

  function ring(x, y, r, color) { ctx.beginPath(); ctx.arc(mid(x), mid(y), r * U, 0, TAU); ctx.fillStyle = color + "22"; ctx.fill(); ctx.lineWidth = 2.5; ctx.strokeStyle = color; ctx.stroke(); }
  function drawCursor(s, p, view) {
    const c = ctx, sel = view.sel;
    if (sel) {
      const o = (sel.kind === "tower" ? p.towers : p.buildings).find((q) => q.id === sel.id);
      if (o) {
        if (sel.kind === "tower" && !o.wall) ring(o.x, o.y, S.towerStats(p, o.type, o.tier).range, "#ffffff");
        c.lineWidth = 3.5; c.strokeStyle = "#ffffff"; c.strokeRect(o.x * U + 2, o.y * U + 2, U - 4, U - 4);
      }
    }
    const h = view.hover, tool = view.tool;
    if (!h || !tool || h[0] < 0 || h[0] >= W || h[1] < 0 || h[1] >= H) return;
    const [x, y] = h;
    const tower = tool.kind === "tower";
    if (tower ? y >= FIELD : y <= FIELD) return;
    const no = S.check(s, { player: view.me, type: tower ? "place" : "build", args: tower ? { t: tool.key, x, y } : { b: tool.key, x, y } });
    if (tower && !D.TOWERS[tool.key].wall) ring(x, y, S.towerStats(p, tool.key, 1).range, no ? "#e2402f" : "#0fb5ae");
    rect(c, x * U + 1, y * U + 1, U - 2, U - 2, no ? "rgba(226,64,47,.5)" : "rgba(15,181,174,.4)");
    c.save(); c.globalAlpha = 0.75; c.translate(x * U, y * U); if (tower) drawTower(c, tool.key, 1, -Math.PI / 2, 0, 0); else BUILD[tool.key](c, 1); c.restore();
  }

  // soft: another city comes on screen, but the time of day stays.
  function reset(soft) { fx = []; prev = new Map(); angles.clear(); shake = 0; if (!soft) dusk = 0; }

  DTD.render = { init, resize, toTile, frame, absorb, snapshot, icon, reset };
})(typeof globalThis !== "undefined" ? globalThis : this);
