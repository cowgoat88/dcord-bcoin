"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const S = require("../sky-math.js"), Data = require("../data.js"), L = require("../levels.js"), Q = require("../quiz.js");
const near = (a, b, e, m) => assert.ok(Math.abs(a - b) <= e, `${m || ""} ${a} vs ${b}`);
const row = (n) => Data.stars.find((s) => s[5] === n);
function rng(seed) { return () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646; }

test("Polaris stands at the observer's latitude, due north", () => {
  const p = row("Polaris");
  for (const lat of [20, 40, 60]) for (let t = 0; t < 360; t += 15) {
    const h = S.altAz(p[1], p[2], lat, t);
    near(h.alt, lat, 0.8);
    near(S.mod(h.az + 180, 360), 180, 1.6);
  }
});

test("a star crossing due south stands at 90 - latitude + declination", () => {
  for (const n of ["Sirius", "Altair", "Antares"]) {
    const s = row(n), h = S.altAz(s[1], s[2], 40, s[1]);
    near(h.alt, 90 - 40 + s[2], 1e-6); near(h.az, 180, 1e-6);
  }
});

test("stars rise in the east and set in the west", () => {
  const s = row("Alnilam");
  near(S.altAz(s[1], s[2], 40, s[1] - 90).az, 90, 3);
  near(S.altAz(s[1], s[2], 40, s[1] + 90).az, 270, 3);
});

test("projection round-trips, and east is right of north", () => {
  const c = S.camera({ az: 210, alt: 50, fov: 90 }, 390, 844);
  for (const [x, y] of [[0, 0], [195, 422], [390, 844], [50, 700]]) {
    const p = S.project(c, S.unproject(c, x, y)); near(p[0], x, 1e-6); near(p[1], y, 1e-6);
  }
  const n = S.camera({ az: 0, alt: 20, fov: 90 }, 400, 800);
  assert.ok(S.project(n, S.localOf(10, 20))[0] > 200);
  assert.ok(S.project(n, S.localOf(0, 30))[1] < 400);
});

test("distance to a line segment", () => {
  const a = S.eqVec(0, 0), b = S.eqVec(20, 0);
  near(S.angleToSegment(S.eqVec(10, 5), a, b), 5, 1e-6);
  near(S.angleToSegment(S.eqVec(30, 0), a, b), 10, 1e-6);
  near(S.angleToSegment(S.eqVec(190, 0), a, b), 170, 1e-6);
});

test("the navigation list is complete: 40 used plus 17 too far south", () => {
  assert.equal(Object.keys(L.STARS).length, 41);
  assert.equal(L.TOO_FAR_SOUTH.length, 17);
  for (const n of Object.keys(L.STARS)) assert.ok(50 + row(n)[2] >= 20 || row(n)[2] > 40, n);
  for (const n of L.TOO_FAR_SOUTH) assert.ok(50 + row(n)[2] < 20, n);
});

test("every target exists, has a note, and climbs to 20 degrees", () => {
  for (const l of L.LEVELS) for (const id of l.items) {
    assert.ok({ con: L.CONSTELLATIONS, star: L.STARS, hop: Q.hop, north: L.PLACES, polaris: L.PLACES, south: Q.star }[l.kind][id], id);
    if (!Q.isFix(l.kind)) assert.ok(Q.goodTimes(l.kind, id).length > 0, id);
  }
});

test("rounds are well formed", () => {
  for (const l of L.LEVELS) for (let seed = 1; seed < 40; seed++) {
    const r = Q.buildRound(l, {}, rng(seed * 7919));
    assert.equal(r.length, 10);
    assert.equal(new Set(r.map((q) => q.day)).size, 1, "one date per round");
    if (l.kind !== "polaris" && l.kind !== "south") assert.equal(new Set(r.map((q) => q.place + q.lat + "/" + q.lst)).size, 1, "one sky per round");
    r.forEach((q, i) => {
      const sun = S.sunAt(q.day); assert.ok(S.altAz(sun.ra, sun.dec, q.lat, q.lst).alt < -11, "dark");
      if (Q.isFix(q.kind)) return;
      if (i) assert.notEqual(q.id, r[i - 1].id);
      const m = S.skyMatrix(q.lat, q.lst);
      for (const v of Q.mustSee(q.kind, q.id)) assert.ok(S.altAzOf(S.toLocal(m, v)).alt >= 20);
      if (q.mode === "name") {
        assert.equal(new Set(q.choices.map((c) => Q.nameOf(q.kind, c))).size, 4);
        assert.ok(q.choices.includes(q.id));
      }
    });
  }
});

test("across rounds every item is asked, in many places and seasons", () => {
  for (const l of L.LEVELS.filter((x) => !Q.isFix(x.kind))) {
    const ids = new Set(), sites = new Set(), days = new Set(), r = rng(11);
    for (let k = 0; k < 200; k++) for (const q of Q.buildRound(l, {}, r)) { ids.add(q.id); sites.add(q.place); days.add(q.day); }
    assert.equal(ids.size, l.items.length, l.id); assert.ok(sites.size >= 8, l.id + " places " + sites.size); assert.ok(days.size >= 12, l.id + " days " + days.size);
  }
});

test("voyages: ports are new, and neither repeats nor leaps", () => {
  for (const id of ["polaris", "south"]) for (let k = 1; k < 80; k++) {
    const r = Q.buildRound(L.LEVELS.find((l) => l.id === id), {}, rng(k * 7919));
    assert.equal(new Set(r.map((q) => q.place)).size, 10);
    r.forEach((q, i) => { if (i) { const d = Math.abs(q.lat - r[i - 1].lat); assert.ok(d >= 2.5 && d <= 12); assert.ok(!Q.correct(q, r[i - 1].lat)); } });
    if (id === "south") assert.deepEqual(r.map((q) => S.mod(q.hour - 12, 24)), r.map((q) => S.mod(q.hour - 12, 24)).sort((a, b) => a - b), "the night moves forward");
  }
});

test("missed items come up more often", () => {
  const items = L.LEVELS[6].items, r = rng(42);
  const count = (m) => { let n = 0; for (let i = 0; i < 500; i++) n += Q.sequence(items, m, 10, r).includes("Sabik"); return n; };
  assert.ok(count({ Sabik: 3 }) > 1.8 * count({}));
});

test("the Sun rises and sets where the season says", () => {
  const bearings = (d) => { const t = S.sunTrack(d, 40); return [t[0], t[30], t[60]].map(S.altAzOf); };
  const [june, dec, march] = [171, 354, 79].map(bearings);
  near(june[0].az, 58.7, 0.5); near(june[2].az, 301.3, 0.5); near(june[1].alt, 73.4, 0.2);
  near(dec[0].az, 121.3, 0.5); near(dec[2].az, 238.7, 0.5); near(dec[1].alt, 26.6, 0.2);
  near(march[0].az, 90, 1); near(march[2].az, 270, 1);
  for (const t of [...june, ...dec]) assert.ok(t.alt > -0.01);
});

test("10 pm is dark all year, and dates round-trip", () => {
  for (let d = 0; d < 365; d++) {
    const s = S.sunAt(d), t = S.lstOn(d, 22);
    assert.ok(S.altAz(s.ra, s.dec, 40, t).alt < -15, "day " + d);
    assert.ok(Math.abs(S.dayOf(t, 22) - d) <= 1);
  }
});

test("every constellation in the levels has a picture pinned to its own stars", () => {
  const Art = require("../art.js"), fs = require("fs"), path = require("path");
  assert.deepEqual(Object.keys(Art).sort(), Object.keys(L.CONSTELLATIONS).sort());
  for (const id in Art) {
    const { size: n, pins } = Art[id], f = S.pinned(pins);
    const png = fs.readFileSync(path.join(__dirname, "../art", id + ".png"));
    assert.equal(png.readUInt32BE(16), n); assert.equal(png.readUInt32BE(20), n);
    for (const [x, y, ra, dec] of pins) assert.ok(S.angle(f(x, y), S.eqVec(ra, dec)) < 1e-4);
    assert.ok(S.angle(f(n / 2, n / 2), Q.con[id].mid) < Q.con[id].radius, id + " is off its stars");
    // Not mirrored: seen from inside the sky, picture-right then picture-down turns clockwise.
    const [o, r, d] = [f(n / 2, n / 2), f(n / 2 + 9, n / 2), f(n / 2, n / 2 + 9)].map((v) => v);
    const u = r.map((v, i) => v - o[i]), w = d.map((v, i) => v - o[i]);
    const c = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    assert.ok(c[0] * o[0] + c[1] * o[1] + c[2] * o[2] > 0, id + " is mirrored");
    assert.ok(L.CONSTELLATIONS[id].means);
  }
});

const rounds = (id) => { const l = L.LEVELS.find((x) => x.id === id), out = []; for (let s = 1; s < 80; s++) out.push(...Q.buildRound(l, {}, rng(s * 7919))); return out; };

test("north: marks are judged across the 0/360 seam, and guides are always usable", () => {
  for (const q of rounds("north")) {
    assert.ok(Q.correct(q, S.mod(q.target - 4.9, 360))); assert.ok(Q.correct(q, q.target + 4.9)); assert.ok(!Q.correct(q, S.mod(q.target - 11, 360)));
    assert.ok(Q.guidesUp(q.lat, q.lst));
    const pole = Q.star.Polaris.v;
    assert.equal(Q.covered(q, pole), q.stage === 2);
    for (const v of [Q.star.Dubhe.v, Q.star.Merak.v, ...Q.con.Cas.pts]) assert.ok(!Q.covered(q, v), "cloud must spare the guides");
    if (q.stage === 0) assert.ok(Math.abs(S.turnTo(0, S.altAz(Q.star.Polaris.ra, Q.star.Polaris.dec, q.lat, q.lst).az)) < 2);
  }
});

test("the taught latitude formulas give a correct answer every time", () => {
  for (const q of rounds("polaris")) assert.ok(Q.correct(q, Math.round(90 - Q.zenithAngle(q, "Polaris"))), q.place);
  for (const q of rounds("south")) {
    const s = Q.star[q.id], h = S.altAz(s.ra, s.dec, q.lat, q.lst);
    near(h.az, 180, 1e-6); assert.ok(h.alt > 15 && h.alt < 83);
    near(Q.zenithAngle(q, q.id) + s.dec, q.lat, 0.11);
    assert.ok(Q.correct(q, Math.round(Q.zenithAngle(q, q.id) + s.dec)));
    assert.ok(!Q.covered(q, s.v) && Q.covered(q, Q.star.Polaris.v));
  }
});

test("position levels open after Key stars, and old progress still counts", () => {
  const i = (id) => L.LEVELS.findIndex((l) => l.id === id);
  assert.ok(Q.isOpen(i("north"), { keystars: 8 })); assert.ok(!Q.isOpen(i("north"), { navigator: 10 }));
  assert.ok(!Q.isOpen(i("polaris"), { keystars: 10 })); assert.ok(Q.isOpen(i("hopping"), { keystars: 8 }));
  assert.deepEqual(Q.opens("keystars").map((l) => l.id), ["hopping", "north"]);
});

test("scoring", () => {
  assert.equal(Q.points({ right: false, seconds: 0, streak: 9 }), 0);
  assert.equal(Q.points({ right: true, seconds: 99, streak: 1 }), 100);
  assert.equal(Q.points({ right: true, seconds: 0, streak: 6 }), 200);
  assert.equal(Q.points({ right: true, seconds: 99, streak: 1, hint: true }), 60);
  assert.deepEqual([7, 8, 9, 10].map(Q.starsFor), [0, 1, 2, 3]);
});

test("every name in the levels, and every constellation, can be heard", () => {
  const Say = require("../say.js"), fs = require("fs"), path = require("path");
  const need = [...Object.keys(L.STARS), ...L.TOO_FAR_SOUTH, ...L.SOUTHERN, ...L.HOPS.flatMap((h) => h.path), ...Object.values(Q.con).map((c) => c.name)];
  for (const n of need) assert.ok(Say.names[n], n);
  const files = Object.keys(Say.names).map(Say.file);
  assert.equal(new Set(files).size, files.length);
  for (const f of files) { const n = fs.statSync(path.join(__dirname, "..", f)).size; assert.ok(n > 2500 && n < 20000, f + " " + n); }
  assert.equal(fs.readdirSync(path.join(__dirname, "../audio")).filter((f) => f.endsWith(".mp3")).length, files.length);
});
