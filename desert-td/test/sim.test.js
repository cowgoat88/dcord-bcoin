"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const DTD = require("./load.js");
const { sim, ai, path, data } = DTD, R = data.RULES;

const make = (o) => sim.create({ seed: 42, players: [{ name: "A" }, { name: "B" }], ...o });
const bots = (seed, diff) => sim.create({ seed, difficulty: diff, players: ["raider", "builder", "turtle"].map((k) => ({ name: k, ai: k })) });
const cmd = (s, player, type, args) => { sim.step(s, [{ player, type, args }]); const no = s.ev.find((e) => e.k === "no"); return no ? no.text : null; };
const until = (s, f, max = 40000) => { while (!f(s) && max-- > 0) sim.step(s, []); assert.ok(max > 0, "condition was reached"); };
const rich = (p) => { p.gold = 1e6; p.water = 1e5; };

test("the same seed and commands replay to the same hash", () => {
  const a = bots(7), log = [];
  while (a.night < 7) { const c = ai.commands(a); log.push(...c); sim.step(a, c); }
  const b = bots(7); let i = 0;
  while (b.tick < a.tick) { const c = []; while (i < log.length && log[i].tick === b.tick) c.push(log[i++]); sim.step(b, c); }
  assert.equal(sim.hash(a), sim.hash(b));
  const c = bots(8); while (c.tick < a.tick) sim.step(c, ai.commands(c));
  assert.notEqual(sim.hash(a), sim.hash(c));
});

test("saving in mid-night and loading matches an uninterrupted run", () => {
  const a = bots(3);
  while (!(a.night === 5 && a.phase === "night" && a.players[0].monsters.length > 3)) sim.step(a, ai.commands(a));
  const b = JSON.parse(JSON.stringify(a));
  for (let i = 0; i < 3000; i++) { sim.step(a, ai.commands(a)); sim.step(b, ai.commands(b)); }
  assert.equal(sim.hash(a), sim.hash(b));
});

test("AI planning does not change the real state", () => {
  const s = bots(5), h = sim.hash(s);
  assert.ok(ai.plan(s, 0).length > 3);
  assert.equal(sim.hash(s), h);
});

test("a tower may bend the path but never close it", () => {
  const s = make(), p = s.players[0]; rich(p);
  for (let x = 0; x < R.W - 1; x++) assert.equal(cmd(s, 0, "place", { t: "ballista", x, y: 5 }), null);
  assert.match(cmd(s, 0, "place", { t: "ballista", x: R.W - 1, y: 5 }), /only path/);
  assert.equal(p.towers.length, R.W - 1);
  assert.ok(path.route(p.flow).length > R.FIELD + 5, "the walk got longer");
  assert.match(cmd(s, 0, "place", { t: "ballista", x: 6, y: 0 }), /gate/);
  assert.match(cmd(s, 0, "place", { t: "ballista", x: 0, y: 5 }), /taken/);
  assert.match(cmd(s, 0, "place", { t: "ballista", x: 0, y: 16 }), /open desert/);
});

test("bad commands are refused without harm", () => {
  const s = make(), h = JSON.stringify(s.players);
  for (const c of [null, {}, { player: 9, type: "ready" }, { player: 0, type: "constructor" }, { player: 0, type: "place", args: { t: "toString", x: 1, y: 1 } },
    { player: 0, type: "place", args: { t: "ballista", x: 1.5, y: 1 } }, { player: 0, type: "queue", args: { m: "jackal", n: 1e9 } }, { player: 0, type: "queue", args: { m: "jackal", n: -1 } },
    { player: 0, type: "skill", args: { id: "__proto__" } }, { player: 0, type: "target", args: { p: 0 } }, { player: 0, type: "target", args: { p: "1" } }]) assert.ok(sim.check(s, c), JSON.stringify(c));
  assert.equal(JSON.stringify(s.players), h);
});

test("placing and selling are closed at night, upgrades are open", () => {
  const s = make(), p = s.players[0]; rich(p);
  cmd(s, 0, "place", { t: "ballista", x: 5, y: 5 }); cmd(s, 0, "build", { b: "workshop", x: 5, y: 16 });
  until(s, () => s.phase === "night");
  assert.match(cmd(s, 0, "place", { t: "ballista", x: 4, y: 5 }), /by day/);
  assert.match(cmd(s, 0, "sell", { id: p.towers[0].id }), /by day/);
  assert.equal(cmd(s, 0, "tier", { id: p.towers[0].id }), null);
  assert.equal(p.towers[0].tier, 2);
});

test("each damage type is strong against one armor and weak against another", () => {
  for (const [d, good, bad] of [["pierce", "light", "armored"], ["blast", "armored", "spirit"], ["magic", "spirit", "light"]]) {
    assert.ok(data.ARMOR[d][good] > 1); assert.ok(data.ARMOR[d][bad] < 1);
  }
});

test("skills need their parent, cost gold, and capstones rule each other out", () => {
  const s = make(), p = s.players[0]; rich(p);
  const buy = (id) => cmd(s, 0, "skill", { id });
  assert.match(buy("t.ballista.a1"), /before it/);
  const d0 = sim.towerStats(p, "ballista", 1).dmg, e0 = p.gold;
  assert.equal(buy("t.ballista.r"), null);
  assert.equal(p.gold, e0 - data.NODES["t.ballista.r"].cost);
  assert.ok(sim.towerStats(p, "ballista", 1).dmg > d0);
  for (const k of ["a1", "a2", "b1", "b2", "ca"]) assert.equal(buy("t.ballista." + k), null);
  assert.match(buy("t.ballista.cb"), /other choice/);
  assert.equal(sim.towerStats(p, "ballista", 1).multi, 2);
  const hp = p.hp; buy("def.0a"); assert.equal(p.hp, hp + 25);
});

test("every skill changes at least one stat of its owner", () => {
  for (const key in data.NODES) {
    const n = data.NODES[key], s = make(), p = s.players[0];
    const read = () => { const [k, name] = n.tree.split("."); return JSON.stringify(k === "t" ? sim.towerStats(p, name, 1) : k === "m" ? sim.monsterStats(p, name) : sim.realm(p)); };
    const before = read();
    rich(p); const path = []; let q = n; while (q) { path.unshift(q.id); q = data.NODES[q.req[0]]; }
    path.forEach((id, i) => { const b = i === path.length - 1 ? read() : ""; assert.equal(cmd(s, 0, "skill", { id }), null); if (b) assert.notEqual(read(), b, key); });
    assert.ok(before && !/null|NaN/.test(read()), key);
  }
  assert.equal(Object.keys(data.NODES).length, 92);
});

test("attacking needs a lair, and raises tribute with diminishing returns", () => {
  const s = make(), p = s.players[0]; rich(p);
  assert.match(cmd(s, 0, "queue", { m: "jackal", n: 1 }), /lair/);
  cmd(s, 0, "build", { b: "lair", x: 5, y: 16 });
  assert.match(cmd(s, 0, "queue", { m: "djinn", n: 1 }), /level 3/);
  const g = p.gold; cmd(s, 0, "queue", { m: "jackal", n: 10 }); cmd(s, 0, "queue", { m: "jackal", n: -10 });
  assert.equal(p.gold, g, "taking monsters back refunds them");
  cmd(s, 0, "queue", { m: "jackal", n: 20 });
  until(s, () => s.phase === "night");
  assert.ok(p.tribute > 0);
  assert.equal(s.players[1].spawn.filter((q) => q[1] === 0).length, 20 + sim.freePack(1)[0][1]);
  assert.ok(sim.tributeOf(p, 2000) < 2 * sim.tributeOf(p, 1000));
});

test("every night ends, even without towers or behind a long maze", () => {
  for (const wall of [false, true]) {
    const s = make(); s.night = 12;
    for (const p of s.players) {
      rich(p); p.hp = 1e6;
      if (wall) for (const y of [2, 4, 6, 8, 10, 12]) for (let x = 0; x < R.W; x++) if (x !== ((y / 2) % 2 ? 0 : R.W - 1)) assert.equal(sim.apply(s, { player: p.id, type: "place", args: { t: "obelisk", x, y } }), null);
    }
    until(s, () => s.phase === "night"); const t = s.tick;
    until(s, () => s.phase === "day");
    assert.ok(s.tick - t < 5 * R.NIGHT, "took " + (s.tick - t) / 20 + " s");
  }
});

test("leaks hurt the city and wreck a building until it is repaired", () => {
  const s = make(), p = s.players[0]; rich(p);
  cmd(s, 0, "build", { b: "house", x: 5, y: 16 });
  until(s, () => s.phase === "night"); until(s, () => s.phase === "day");
  assert.ok(p.stats.leaked > 0 && p.buildings[0].broken);
  assert.equal(sim.forecast(s, p).housing, 0);
  assert.equal(cmd(s, 0, "repair", { id: p.buildings[0].id }), null);
  assert.ok(sim.forecast(s, p).housing > 0);
});

test("conquest: the last living city wins", () => {
  const s = make(); s.players[1].hp = 1; s.players[0].hp = 1e5;
  until(s, () => s.over);
  assert.deepEqual([s.over.winner, s.over.how], [0, "conquest"]);
});

test("the Wonder: three stages that survive the night win, a mauled one is ruined", () => {
  const s = make(), p = s.players[0];
  for (const q of s.players) q.hp = 1e6;
  for (let i = 0; i < 3; i++) { rich(p); assert.equal(cmd(s, 0, "wonder", {}), null); assert.match(cmd(s, 0, "wonder", {}), /survive/); until(s, () => s.phase === "night"); until(s, () => s.phase === "day"); }
  assert.deepEqual([s.over.winner, s.over.how], [0, "wonder"]);
  const r = make(), q = r.players[0]; rich(q); r.night = 9; for (const o of r.players) o.hp = 1000;
  cmd(r, 0, "wonder", {}); until(r, () => r.phase === "night"); until(r, () => r.phase === "day");
  assert.equal(q.wonder.stage, 0); assert.equal(q.wonder.pending, false);
});

test("hard rivals earn more, easy rivals less", () => {
  const g = (d) => { const s = bots(1, d); return sim.forecast(s, s.players[0]).gold; };
  assert.ok(g("easy") < g("normal") && g("normal") < g("hard"));
});

test("a dune blocks but never fires, and a tower can be built on it for the difference", () => {
  const s = make(), p = s.players[0]; rich(p);
  for (let x = 0; x < R.W - 1; x++) assert.equal(cmd(s, 0, "place", { t: "dune", x, y: 5 }), null);
  assert.ok(path.route(p.flow).length > R.FIELD + 5, "the walk got longer");
  assert.match(cmd(s, 0, "place", { t: "dune", x: R.W - 1, y: 5 }), /only path/);
  assert.match(cmd(s, 0, "place", { t: "dune", x: 3, y: 5 }), /taken/);
  assert.match(cmd(s, 0, "tier", { id: p.towers[0].id }), /Build a tower/);
  const len = path.route(p.flow).length, g = p.gold, n = p.towers.length;
  assert.equal(cmd(s, 0, "place", { t: "ballista", x: 3, y: 5 }), null);
  assert.equal(p.gold, g - data.TOWERS.ballista.cost + data.TOWERS.dune.cost);
  assert.equal(p.towers.length, n); assert.equal(path.route(p.flow).length, len);
  assert.equal(p.towers.find((t) => t.x === 3).spent, data.TOWERS.ballista.cost);
  assert.match(cmd(s, 0, "place", { t: "mortar", x: 3, y: 5 }), /taken/);
  const w = make(), q = w.players[0]; rich(q); q.hp = 1e6;
  for (let x = 0; x < R.W - 1; x++) cmd(w, 0, "place", { t: "dune", x, y: 5 });
  until(w, () => w.phase === "night"); let shots = 0;
  while (w.phase !== "day") { sim.step(w, []); shots += w.ev.filter((e) => e.p === 0 && (e.k === "shot" || e.k === "pulse")).length; }
  assert.equal(shots, 0); assert.equal(q.stats.kills, 0);
  const id = q.towers[0].id, m = q.gold; assert.equal(cmd(w, 0, "sell", { id }), null); assert.ok(q.gold > m);
});

test("wells store water, and two city skills make every skill cheaper", () => {
  const s = make(), p = s.players[0]; rich(p); p.water = 0;
  const before = sim.forecast(s, p); cmd(s, 0, "build", { b: "well", x: 5, y: 16 }); const after = sim.forecast(s, p);
  assert.ok(after.store > before.store && after.waterIn > before.waterIn);
  const n = data.NODES["t.ballista.r"], full = sim.skillPrice(p, n);
  let q = data.NODES["city.3a"]; const chain = []; while (q) { chain.unshift(q.id); q = data.NODES[q.req[0]]; }
  chain.forEach((id) => assert.equal(cmd(s, 0, "skill", { id }), null));
  assert.ok(sim.skillPrice(p, n) < full);
  const g = p.gold; cmd(s, 0, "skill", { id: n.id }); assert.equal(p.gold, g - sim.skillPrice(p, n));
});

test("killing a monster pays its share of the price", () => {
  const s = make(), p = s.players[0]; rich(p);
  for (let x = 2; x < 12; x++) if (x !== 6) cmd(s, 0, "place", { t: "ballista", x, y: 5 });
  until(s, () => s.phase === "night"); const g = p.gold; until(s, () => p.stats.kills > 0);
  assert.equal(p.gold - g, p.stats.kills * Math.round(data.MONSTERS.jackal.cost * R.BOUNTY));
});

test("a version 1 save converts, refunds what was removed, and plays on", () => {
  const s = bots(4); while (s.night < 3) sim.step(s, ai.commands(s));
  s.v = 1; delete s.opts.guided;
  for (const p of s.players) { p.essence = 20; p.towers = p.towers.filter((t) => !t.wall); for (const t of p.towers) delete t.wall; p.flow = path.field(p.towers); }
  const p = s.players[0];
  p.skills["city.3a"] = 1; p.buildings.push({ id: 9999, type: "cistern", x: 13, y: 19, level: 2, broken: false, spent: 150 });
  const g = p.gold, towers = p.towers.length, up = sim.upgradeSave(JSON.parse(JSON.stringify(s))), q = up.players[0];
  assert.equal(up.v, 3); assert.equal(q.essence, undefined); assert.equal(q.towers.length, towers);
  assert.equal(q.gold, g + 20 * R.SKILL_GOLD + data.NODES["city.3a"].cost + 150);
  assert.ok(!q.skills["city.3a"] && !q.buildings.some((b) => b.type === "cistern"));
  while (up.night < 6 && !up.over) sim.step(up, ai.commands(up));
  assert.equal(sim.upgradeSave({ v: 7 }), null); assert.equal(sim.upgradeSave(null), null);
});

test("nothing of the old third resource is left in the state or the data", () => {
  assert.doesNotMatch(JSON.stringify([bots(1), data]), /essence|cistern|observatory/i);
});

test("AI cities build nothing before the day a guided game shows it", () => {
  const U = data.UNLOCK;
  for (let seed = 1; seed <= 8; seed++) {
    const s = bots(seed);
    while (s.night < U.wonder && !s.over) {
      const cmds = ai.commands(s); 
      for (const c of cmds) {
        const day = c.type === "skill" ? U.skills : c.type === "wonder" ? U.wonder : c.type === "build" ? U[c.args.b] || 1 : c.type === "place" && data.TOWERS[c.args.t].ws ? U.workshop : 1;
        assert.ok(s.night >= day, `${c.type} ${JSON.stringify(c.args)} on day ${s.night}`);
      }
      sim.step(s, cmds);
    }
  }
});

test("each Wonder stage, standing or rising, makes monsters attacking that city tougher", () => {
  const hp = (stage, pending) => {
    const s = make(), p = s.players[0]; p.wonder.stage = stage; p.wonder.pending = pending;
    until(s, () => p.monsters.length && s.players[1].monsters.length);
    return p.monsters[0].max / s.players[1].monsters[0].max;
  };
  assert.equal(hp(0, false), 1);
  assert.ok(Math.abs(hp(0, true) - 1 - R.WONDER_LURE) < 2e-3);
  assert.ok(Math.abs(hp(2, true) - 1 - 3 * R.WONDER_LURE) < 2e-3);
});

test("the simulation uses no clock, chance, trigonometry or power functions", () => {
  const fs = require("fs");
  for (const f of ["sim", "path", "ai"]) {
    const src = fs.readFileSync(__dirname + "/../js/" + f + ".js", "utf8").replace(/\/\/.*$/gm, "");
    assert.doesNotMatch(src, /Math\.(random|sin|cos|tan|atan2?|pow|exp|log|hypot)|\*\*|Date|performance|document/);
  }
});

// ---- whole numbers, statistics, teams, survival ----
const match = (seed, teams, mode, diff) => sim.create({ seed, mode, difficulty: diff, players: teams.map((team, i) => ({ name: "P" + i, team, ai: ["raider", "builder", "turtle"][i % 3] })) });
const run = (s, each) => { while (!s.over && s.night < 60) { sim.step(s, ai.commands(s)); if (each) each(s); } return s; };

test("gold, water, health and damage are whole numbers through a whole match", () => {
  for (const s of [match(11, [0, 1, 2]), match(12, [0, 0, 1, 1]), match(13, [0, 0], "survival")]) run(s, () => {
    if (s.tick % 7) return;
    for (const p of s.players) {
      for (const k of ["gold", "water", "hp", "tribute"]) assert.ok(Number.isInteger(p[k]), k + " " + p[k]);
      for (const m of p.monsters) for (const k of ["hp", "max", "pd", "bd"]) assert.ok(Number.isInteger(m[k]), k + " " + m[k]);
      JSON.stringify([p.stats, p.report], (k, v) => { if (typeof v === "number") assert.ok(Number.isInteger(v), k + " " + v); return v; });
    }
  });
});

test("the books balance: start gold + earned - spent is the gold in hand", () => {
  const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
  for (const seed of [21, 22, 23]) {
    const s = run(match(seed, [0, 1, 2]));
    for (const p of s.players) {
      assert.equal(R.START.gold + sum(p.stats.earned) - sum(p.stats.spent), p.gold);
      assert.equal(sum(p.stats.killsBy), p.stats.kills); assert.equal(sum(p.stats.sentBy), p.stats.sent);
      assert.ok(sum(p.stats.dmg) > 0 && p.stats.hist.length >= 5);
    }
  }
});

test("teammates cannot be attacked, attacks come only from enemies, and the team wins together", () => {
  const s = match(31, [0, 0, 1, 1]);
  assert.match(sim.check(s, { player: 0, type: "target", args: { p: 1 } }), /rival/);
  assert.equal(sim.check(s, { player: 0, type: "target", args: { p: 2 } }), null);
  run(s, () => { for (const p of s.players) for (const m of p.monsters) assert.notEqual(s.players[m.from].team, p.team); });
  assert.ok(s.over); assert.equal(s.over.team, s.players[s.over.winner].team);
  if (s.over.how === "conquest") assert.ok(s.players.filter((p) => p.alive).every((p) => p.team === s.over.team));
});

test("gold can be sent to a living teammate by day only", () => {
  const s = sim.create({ seed: 1, players: [{ name: "A", team: 0 }, { name: "B", team: 0 }, { name: "C", team: 1 }] }), [a, b] = s.players;
  assert.equal(cmd(s, 0, "gift", { p: 1, n: 100 }), null);
  assert.deepEqual([a.gold, b.gold], [R.START.gold - 100, R.START.gold + 100]);
  for (const args of [{ p: 2, n: 1 }, { p: 0, n: 1 }, { p: 1, n: -5 }, { p: 1, n: 1e9 }, { p: 1, n: 1.5 }, { p: 9, n: 1 }]) assert.ok(cmd(s, 0, "gift", args), JSON.stringify(args));
  until(s, () => s.phase === "night"); assert.match(cmd(s, 0, "gift", { p: 1, n: 1 }), /day/);
});

test("ready can be taken back", () => {
  const s = make(); for (let i = 0; i < 30; i++) sim.step(s, []);
  cmd(s, 0, "ready"); cmd(s, 0, "ready", { on: false }); cmd(s, 1, "ready"); assert.equal(s.phase, "day");
  cmd(s, 0, "ready"); assert.equal(s.phase, "night");
});

test("survival has no attackers, Wonder or lair, and ends with the last city", () => {
  const s = match(41, [0, 1, 2], "survival");
  assert.ok(s.players.every((p) => p.team === 0));
  s.players[0].gold = 1e5;
  assert.ok(sim.check(s, { player: 0, type: "wonder", args: {} })); assert.ok(sim.check(s, { player: 0, type: "build", args: { b: "lair", x: 2, y: 17 } }));
  run(s); assert.equal(s.over.how, "survival"); assert.equal(s.over.winner, -1);
  assert.ok(s.players.every((p) => !p.alive && p.stats.sent === 0)); assert.equal(s.over.night, Math.max(...s.players.map((p) => p.diedOn)));
  const one = match(41, [0], "survival"); run(one); assert.ok(one.over.night > 3);
});

test("a fallen survival city passes half of its waves to the others", () => {
  const s = match(43, [0, 1], "survival"), n = (q) => sim.pack(q, q.players[0]).reduce((a, x) => a + x[1], 0); s.night = 9;
  const before = n(s); s.players[1].alive = false; assert.ok(Math.abs(n(s) / before - 1 - R.SURVIVAL.share) < 0.06);
});

test("an AI can stand in for a person and hand the city back", () => {
  const s = make({ difficulty: "hard" }), p = s.players[0], income = sim.forecast(s, p).gold;
  cmd(s, 0, "control", { ai: "turtle" }); assert.equal(sim.forecast(s, p).gold, income, "no AI bonus for a stand-in");
  until(s, () => s.phase === "night"); while (s.phase !== "day") sim.step(s, []);
  for (let i = 0; i < 3; i++) sim.step(s, ai.commands(s)); assert.ok(p.towers.length > 5);
  cmd(s, 0, "control", { ai: null }); assert.equal(p.ai, null);
});

test("standings put the winning side first and award winners are real", () => {
  for (const s of [match(51, [0, 1, 2]), match(52, [0, 0, 1, 1]), match(53, [0, 1], "survival")]) {
    run(s); const st = DTD.score.standings(s), aw = DTD.score.awards(s);
    assert.equal(st.flatMap((o) => o.cities).length, s.players.length);
    if (s.over.winner >= 0) assert.equal(st[0].team, s.over.team);
    for (let i = 1; i < st.length; i++) assert.equal(st[i].place, i + 1);
    assert.ok(aw.length >= 3 && aw.every((a) => s.players[a.player] && Number.isInteger(a.value)));
  }
});

test("a secret attack revealed at nightfall gives the same state as one made in the open", () => {
  const base = bots(9); while (base.night < 9) sim.step(base, ai.commands(base));
  for (const p of base.players) { p.ai = null; p.gold = 5000; p.water = 500; }
  base.players[0].buildings.push({ id: 9000, type: "lair", x: 1, y: 19, level: 3, broken: false, spent: 100 });
  const a = JSON.parse(JSON.stringify(base)), b = JSON.parse(JSON.stringify(base));
  const tail = ["scarab", "jackal"].map((m) => ({ player: 0, type: "queue", args: { m, n: 7 } }));
  sim.step(a, [...tail, { player: 0, type: "target", args: { p: 2 } }]); sim.step(b, []);
  while (a.left > 1) { sim.step(a, []); sim.step(b, []); }
  sim.step(a, []); sim.step(b, [{ player: 0, type: "orders", args: { q: { jackal: 7, scarab: 7 }, target: 2 } }]);
  assert.equal(a.phase, "night"); assert.equal(sim.hash(a), sim.hash(b));
});
