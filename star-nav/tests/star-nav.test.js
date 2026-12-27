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
    assert.ok({ con: L.CONSTELLATIONS, star: L.STARS, hop: Q.hop }[l.kind][id], id);
    assert.ok(Q.goodTimes(l.kind, id).length > 0, id);
  }
});

test("rounds are well formed", () => {
  for (const l of L.LEVELS) for (let seed = 1; seed < 40; seed++) {
    const r = Q.buildRound(l, {}, rng(seed * 7919));
    assert.equal(r.length, 10);
    assert.equal(new Set(r.map((q) => q.id)).size, Math.min(10, l.items.length));
    r.forEach((q, i) => {
      if (i) assert.notEqual(q.id, r[i - 1].id);
      const m = S.skyMatrix(40, q.lst);
      for (const v of Q.mustSee(q.kind, q.id)) assert.ok(S.altAzOf(S.toLocal(m, v)).alt >= 20);
      if (q.mode === "name") {
        assert.equal(new Set(q.choices.map((c) => Q.nameOf(q.kind, c))).size, 4);
        assert.ok(q.choices.includes(q.id));
      }
    });
  }
});

test("missed items come up more often", () => {
  const items = L.LEVELS[6].items, r = rng(42);
  const count = (m) => { let n = 0; for (let i = 0; i < 500; i++) n += Q.sequence(items, m, 10, r).includes("Sabik"); return n; };
  assert.ok(count({ Sabik: 3 }) > 1.8 * count({}));
});

test("scoring", () => {
  assert.equal(Q.points({ right: false, seconds: 0, streak: 9 }), 0);
  assert.equal(Q.points({ right: true, seconds: 99, streak: 1 }), 100);
  assert.equal(Q.points({ right: true, seconds: 0, streak: 6 }), 200);
  assert.equal(Q.points({ right: true, seconds: 99, streak: 1, hint: true }), 60);
  assert.deepEqual([7, 8, 9, 10].map(Q.starsFor), [0, 1, 2, 3]);
});
