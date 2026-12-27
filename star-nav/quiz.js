// Round building and scoring. No DOM, so it runs under the tests.
(function (root) {
  "use strict";
  const node = typeof module !== "undefined";
  const Sky = node ? require("./sky-math.js") : root.Sky;
  const Data = node ? require("./data.js") : root.SkyData;
  const L = node ? require("./levels.js") : root.Levels;

  const LATITUDE = 40, MIN_ALT = 20, ROUND = 10, PASS = 8;

  const star = {}, con = {};
  for (const s of Data.stars) if (s[5]) star[s[5]] = { name: s[5], mag: s[3], con: s[7], v: Sky.eqVec(s[1], s[2]) };
  for (const id in Data.constellations) {
    const c = Data.constellations[id];
    const lines = c.lines.map((l) => l.map((p) => Sky.eqVec(p[0], p[1])));
    const pts = [...new Map(c.lines.flat().map((p) => [p.join(), Sky.eqVec(p[0], p[1])])).values()];
    const mid = Sky.centroid(pts);
    con[id] = { id, name: c.name, gen: c.gen, lines, pts, mid, radius: Math.max(...pts.map((p) => Sky.angle(p, mid))) };
  }
  const hop = Object.fromEntries(L.HOPS.map((h) => [h.id, h]));

  // The directions that must be above MIN_ALT for a target to be fairly askable.
  function mustSee(kind, id) {
    if (kind === "star") return [star[id].v];
    if (kind === "hop") return hop[id].path.map((n) => star[n].v);
    const a = L.CONSTELLATIONS[id].anchor;
    return [a ? star[a].v : con[id].mid];
  }
  // Every sidereal time, in 1-degree steps, at which the target qualifies.
  function goodTimes(kind, id, lat = LATITUDE) {
    const vs = mustSee(kind, id), out = [];
    for (let t = 0; t < 360; t++) {
      const m = Sky.skyMatrix(lat, t);
      if (vs.every((v) => Sky.altAzOf(Sky.toLocal(m, v)).alt >= MIN_ALT)) out.push(t);
    }
    return out;
  }

  const nameOf = (kind, id) => (kind === "con" ? con[id].name : id);

  function shuffle(a, rnd) {
    a = a.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }

  // The answer plus three wrong choices taken from the most confusable targets.
  function choices(kind, id, rnd) {
    const pool = Object.keys(kind === "con" ? L.CONSTELLATIONS : L.STARS).filter((x) => x !== id);
    const gap = kind === "con"
      ? (x) => Sky.angle(con[x].mid, con[id].mid)
      : (x) => Sky.angle(star[x].v, star[id].v) + 20 * Math.abs(star[x].mag - star[id].mag);
    const near = pool.sort((a, b) => gap(a) - gap(b)).slice(0, 7);
    return shuffle(shuffle(near, rnd).slice(0, 3).concat(id), rnd);
  }

  // Weighted draw without replacement; refills once every item has been used.
  function sequence(items, misses, n, rnd) {
    const out = [];
    let bag = [];
    while (out.length < n) {
      if (!bag.length) bag = items.slice();
      let c = bag.filter((x) => x !== out[out.length - 1]);
      if (!c.length) c = bag;
      const w = c.map((x) => 1 + 2 * (misses[x] || 0));
      let r = rnd() * w.reduce((a, b) => a + b, 0), i = 0;
      while (i < c.length - 1 && (r -= w[i]) >= 0) i++;
      out.push(c[i]);
      bag = bag.filter((x) => x !== c[i]);
    }
    return out;
  }

  // stage 0: figure lines shown. 1: faint lines. 2: stars only.
  const stageOf = (i) => (i < 4 ? 0 : i < 7 ? 1 : 2);

  function buildRound(level, misses = {}, rnd = Math.random) {
    return sequence(level.items, misses, ROUND, rnd).map((id, i) => {
      const stage = stageOf(i), times = goodTimes(level.kind, id);
      const mode = level.kind === "hop" ? "hop" : rnd() < 0.5 ? "find" : "name";
      const q = { kind: level.kind, mode, id, stage, lst: times[Math.floor(rnd() * times.length)],
        turn: (rnd() < 0.5 ? -1 : 1) * [8, 28, 60][stage] * (0.5 + rnd() / 2), tilt: rnd() * 16 - 8 };
      if (mode === "name") q.choices = choices(level.kind, id, rnd);
      return q;
    });
  }

  function points({ right, seconds, streak, hint, mode }) {
    if (!right) return 0;
    const limit = mode === "hop" ? 30 : 15;
    const speed = Math.round(50 * Sky.clamp(1 - seconds / limit, 0, 1));
    return 100 + speed + 10 * Sky.clamp(streak - 1, 0, 5) - (hint ? 40 : 0);
  }
  const starsFor = (right) => (right >= ROUND ? 3 : right > PASS ? 2 : right >= PASS ? 1 : 0);

  const api = { LATITUDE, MIN_ALT, ROUND, PASS, star, con, hop, mustSee, goodTimes, nameOf, choices,
    sequence, stageOf, buildRound, points, starsFor };
  if (node) module.exports = api;
  else root.Quiz = api;
})(this);
