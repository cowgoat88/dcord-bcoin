// Round building and scoring. No DOM, so it runs under the tests.
(function (root) {
  "use strict";
  const node = typeof module !== "undefined";
  const Sky = node ? require("./sky-math.js") : root.Sky;
  const Data = node ? require("./data.js") : root.SkyData;
  const L = node ? require("./levels.js") : root.Levels;

  const LATITUDE = 40, MIN_ALT = 20, ROUND = 10, PASS = 8;

  const star = {}, con = {};
  const isFix = (kind) => kind === "north" || kind === "polaris" || kind === "south"; // position levels
  for (const s of Data.stars) if (s[5]) star[s[5]] = { name: s[5], ra: s[1], dec: s[2], mag: s[3], con: s[7], v: Sky.eqVec(s[1], s[2]) };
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

  // ---- Position levels. The place, and so the latitude, changes with every question.
  const CLOUD = 16; // degrees; hides the pole but never the Dipper's pointers or Cassiopeia
  const covered = (q, v) => !!q.cloud && Sky.angle(v, Sky.eqVec(q.cloud[0], q.cloud[1])) < CLOUD;
  function guidesUp(lat, lst) { // can north be found without Polaris?
    const m = Sky.skyMatrix(lat, lst), alt = (v) => Sky.altAzOf(Sky.toLocal(m, v)).alt;
    return Math.min(alt(star.Dubhe.v), alt(star.Merak.v)) > 12 || alt(con.Cas.mid) > 20;
  }
  function fixQuestion(kind, id, stage, rnd) {
    const between = (a, b) => (rnd() < 0.5 ? -1 : 1) * (a + rnd() * (b - a));
    const q = { kind, mode: kind, id, stage, place: id };
    if (kind === "south") {
      const all = Object.keys(L.PLACES), dec = star[id].dec;
      const ok = all.filter((p) => { const za = L.PLACES[p] - dec; return za > 8 && za < 72; });
      q.place = ok[Math.floor(rnd() * ok.length)];
    }
    q.lat = L.PLACES[q.place];
    if (kind === "north") {
      q.target = stage === 1 ? [0, 90, 180, 270][Math.floor(rnd() * 4)] : 0;
      q.tol = stage === 0 ? 5 : 10;
      if (stage === 2) q.cloud = [rnd() * 360, 82 + rnd() * 8];
    }
    if (kind === "south") q.cloud = [0, 90];
    do q.lst = kind === "south" ? Sky.mod(star[id].ra, 360) : Math.floor(rnd() * 360); while (kind === "north" && !guidesUp(q.lat, q.lst));
    q.view = { az: Sky.mod(kind === "north" ? between(70, 180) : kind === "polaris" ? between(25, 80) : 180 + between(12, 35), 360), alt: kind === "north" ? 20 : 38, fov: 95 };
    return q;
  }
  // How far off an answer is, in degrees, and whether that is close enough.
  const LAT_TOL = 2;
  const miss = (q, given) => Math.abs(q.kind === "north" ? Sky.turnTo(q.target, given) : given - q.lat);
  const correct = (q, given) => (isFix(q.kind) ? miss(q, given) <= (q.tol || LAT_TOL) : given === q.id);
  const sighted = (q) => (q.kind === "south" ? q.id : "Polaris");
  const zenithAngle = (q, name) => Math.round((90 - Sky.altAz(star[name].ra, star[name].dec, q.lat, q.lst).alt) * 10) / 10;

  const opens = (id) => L.LEVELS.filter((l, i) => (l.after || (i && L.LEVELS[i - 1].id)) === id);
  const isOpen = (i, best) => i === 0 || (best[L.LEVELS[i].after || L.LEVELS[i - 1].id] || 0) >= PASS;

  function buildRound(level, misses = {}, rnd = Math.random) {
    return sequence(level.items, misses, ROUND, rnd).map((id, i) => {
      if (isFix(level.kind)) return fixQuestion(level.kind, id, stageOf(i), rnd);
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
    const limit = isFix(mode) ? 60 : mode === "hop" ? 30 : 15;
    const speed = Math.round(50 * Sky.clamp(1 - seconds / limit, 0, 1));
    return 100 + speed + 10 * Sky.clamp(streak - 1, 0, 5) - (hint ? 40 : 0);
  }
  const starsFor = (right) => (right >= ROUND ? 3 : right > PASS ? 2 : right >= PASS ? 1 : 0);

  const api = { LATITUDE, MIN_ALT, ROUND, PASS, star, con, hop, mustSee, goodTimes, nameOf, choices,
    sequence, stageOf, buildRound, points, starsFor,
    isFix, covered, CLOUD, guidesUp, miss, correct, sighted, zenithAngle, opens, isOpen };
  if (node) module.exports = api;
  else root.Quiz = api;
})(this);
