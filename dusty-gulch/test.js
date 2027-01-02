// Rules, AI and save tests. No dependencies: node test.js [games per player count]
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm"), assert = require("assert");
const file = process.env.ENGINE || path.join(__dirname, "index.html");
const src = fs.readFileSync(file, "utf8");
const block = process.env.ENGINE ? src : /<script id="engine">([\s\S]*?)<\/script>/.exec(src)[1];
vm.runInThisContext(block, { filename: "engine" });
const X = globalThis.Gulch, R = X.rules, C = X.CARDS;

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; } catch (e) { failed++; console.log("FAIL " + name + "\n  " + (e.stack || e)); }
}

/* Scenario builder. spec: [{ char, role, hp, hand: [types], table: [types] }], top: cards drawn next, in order.
   A card is a type name, or "type:suit", or ":suit" / ":suit+rank" for a check card. */
function scene(spec, top = []) {
  const G = R.createState({ players: 4, seed: 1, role: "random" });
  const pool = C.slice();
  const grab = (want) => {
    const [type, face] = want.split(":");
    const i = pool.findIndex((c) => (!type || c.type === type) &&
      (!face || (c.suit === face[0] && (face.length === 1 || c.rank === +face.slice(1)))));
    assert(i >= 0, "no card for " + want);
    return pool.splice(i, 1)[0];
  };
  const reserved = top.map(grab);
  const n = spec.length;
  G.players = spec.map((s, id) => {
    const char = s.char || "rapidless", hp = s.hp || 4;
    return { id, char, name: "P" + id, role: s.role, revealed: s.role === "sheriff", hp, maxHp: s.maxHp || Math.max(4, hp),
      alive: true, hand: (s.hand || []).map(grab), table: (s.table || []).map(grab) };
  });
  G.hostile = Array.from({ length: n }, () => new Array(n).fill(0));
  G.discard = []; G.log = []; G.turn = 0;
  G.deck = pool.concat(reserved.reverse());
  return G;
}
// Drive a generator with a list of answers: each picks an option by predicate or index. Returns requests seen.
function drive(G, gen, answers = []) {
  const seen = []; let v;
  for (;;) {
    let r;
    try { r = gen.next(v); } catch (e) { if (e === R.GAME_OVER) return seen; throw e; }
    if (r.done) { assert.strictEqual(answers.length, 0, "unused answers: " + answers.length); return seen; }
    seen.push(r.value);
    assert(answers.length, "unexpected request " + JSON.stringify(r.value));
    const a = answers.shift();
    v = typeof a === "number" ? a : r.value.options.findIndex(a);
    assert(v >= 0 && r.value.options[v], "no matching option in " + JSON.stringify(r.value));
  }
}
const pass = (o) => o.kind === "pass", end = (o) => o.kind === "end", use = (o) => o.kind === "card";
function play(G, type, target, answers, more = {}) {
  const p = G.players[0];
  const o = X.playOptions(G, p).find((o) => o.as === type && (target === undefined || o.target === target) &&
    Object.keys(more).every((k) => o[k] === more[k]));
  assert(o, "not playable: " + type + " -> " + target);
  return drive(G, R.perform(G, p, o), answers);
}
const canPlay = (G, type, target) => X.playOptions(G, G.players[0]).some((o) => o.as === type && (target === undefined || o.target === target));
const types = (l) => l.map((c) => c.type).sort().join();
function total(G) {
  const all = [].concat(G.deck, G.discard, G.draft || [], G.peek || [], ...G.players.map((p) => p.hand.concat(p.table)));
  assert.strictEqual(all.length, 80, "card count " + all.length);
  assert.strictEqual(new Set(all.map((c) => c.id)).size, 80, "duplicate card");
}
const four = (a = {}, b = {}, c = {}, d = {}) => [
  { role: "sheriff", ...a }, { role: "outlaw", ...b }, { role: "renegade", ...c }, { role: "outlaw", ...d }];

/* ---------- Deck and setup ---------- */
test("deck composition", () => {
  const n = {}; C.forEach((c) => { n[c.type] = (n[c.type] || 0) + 1; });
  assert.deepStrictEqual(n, { shot: 25, dodge: 12, tonic: 6, steal: 4, wreck: 4, duel: 3, wagon: 2, train: 1, crossfire: 1,
    stampede: 2, post: 2, doctor: 1, lockup: 3, keg: 1, bale: 2, scope: 1, horse: 2, pepper: 2, longpistol: 3, carbine: 1, repeater: 1, buffalo: 1 });
});
test("setup", () => {
  for (const n of [4, 5, 6, 7]) for (const role of ["random", ...new Set(X.ROLE_SETS[n])]) {
    const G = R.createState({ players: n, seed: n * 31, role });
    assert.deepStrictEqual(G.players.map((p) => p.role).sort(), X.ROLE_SETS[n].slice().sort());
    if (role !== "random") assert.strictEqual(G.players[0].role, role);
    for (const p of G.players) {
      assert.strictEqual(p.hand.length, p.maxHp);
      assert.strictEqual(p.maxHp, X.CHARS[p.char].hp + (p.role === "sheriff" ? 1 : 0));
    }
    assert.strictEqual(G.players[G.turn].role, "sheriff"); total(G);
  }
});

/* ---------- Distance ---------- */
test("distance", () => {
  let G = scene(four({}, { table: ["horse"] })), P = G.players;
  assert.strictEqual(X.distance(G, P[0], P[1]), 2);
  assert.strictEqual(X.distance(G, P[1], P[0]), 1);
  assert.strictEqual(X.distance(G, P[0], P[2]), 2);
  assert.strictEqual(X.distance(G, P[0], P[3]), 1);
  P[1].alive = false;
  assert.strictEqual(X.distance(G, P[0], P[2]), 1);
  G = scene(four({ table: ["scope"] }, {}, { char: "far" })); P = G.players;
  assert.strictEqual(X.distance(G, P[0], P[1]), 1, "never below 1");
  assert.strictEqual(X.distance(G, P[0], P[2]), 2);
  assert.strictEqual(X.distance(G, P[1], P[2]), 2);
  G = scene(four({ char: "eagle" }));
  assert.strictEqual(X.distance(G, G.players[0], G.players[2]), 1);
});
test("weapon range", () => {
  assert(!canPlay(scene(four({ hand: ["shot"] })), "shot", 2));
  for (const w of ["longpistol", "carbine", "repeater", "buffalo"])
    assert(canPlay(scene(four({ hand: ["shot"], table: [w] })), "shot", 2), w);
});

/* ---------- Cards ---------- */
test("shoot: hit, duck, decline", () => {
  let G = scene(four({ hand: ["shot"] })); play(G, "shot", 1); assert.strictEqual(G.players[1].hp, 3); total(G);
  G = scene(four({ hand: ["shot"] }, { hand: ["dodge"] })); play(G, "shot", 1, [use]);
  assert.strictEqual(G.players[1].hp, 4); assert.strictEqual(G.players[1].hand.length, 0);
  G = scene(four({ hand: ["shot"] }, { hand: ["dodge"] })); play(G, "shot", 1, [pass]); assert.strictEqual(G.players[1].hp, 3);
});
test("one shot per turn, unlimited with pepperbox or rapid", () => {
  for (const [extra, ok] of [[{}, false], [{ table: ["pepper"] }, true], [{ char: "rapid" }, true]]) {
    const G = scene(four({ hand: ["shot", "shot"], ...extra })); play(G, "shot", 1);
    assert.strictEqual(canPlay(G, "shot", 1), ok);
  }
});
test("duck is not playable on own turn", () => assert(!canPlay(scene(four({ hand: ["dodge"] })), "dodge")));
test("tonic", () => {
  let G = scene(four({ hp: 2, hand: ["tonic"] })); play(G, "tonic"); assert.strictEqual(G.players[0].hp, 3);
  assert(!canPlay(scene(four({ hand: ["tonic"] })), "tonic"), "full health");
  G = scene(four({ hp: 2, hand: ["tonic"] })); G.players[1].alive = G.players[3].alive = false;
  assert(!canPlay(G, "tonic"), "two players");
});
test("doctor heals all, capped", () => {
  const G = scene(four({ hp: 2, hand: ["doctor"] }, { hp: 1 })); play(G, "doctor");
  assert.deepStrictEqual(G.players.map((p) => p.hp), [3, 2, 4, 4]);
});
test("pickpocket", () => {
  let G = scene(four({ hand: ["steal"] }, { hand: ["tonic"] }, { hand: ["shot"] }));
  assert(!canPlay(G, "steal", 2)); assert(!canPlay(G, "steal", 3), "no cards");
  play(G, "steal", 1); assert.strictEqual(types(G.players[0].hand), "tonic"); total(G);
  G = scene(four({ hand: ["steal"] }, { table: ["bale"] })); play(G, "steal", 1, [], { zone: "table" });
  assert.strictEqual(types(G.players[0].hand), "bale");
  G = scene(four({ hand: ["steal"], table: ["buffalo"] }, {}, { hand: ["shot"] })); assert(!canPlay(G, "steal", 2), "weapon does not extend");
});
test("sabotage", () => {
  const G = scene(four({ hand: ["wreck"] }, {}, { table: ["horse"] })); play(G, "wreck", 2);
  assert.strictEqual(G.players[2].table.length, 0); total(G);
});
test("standoff", () => {
  let G = scene(four({ hand: ["duel", "shot"] }, {}, { hand: ["shot"] })); play(G, "duel", 2, [use, use]);
  assert.strictEqual(G.players[2].hp, 3); assert.strictEqual(G.shots, 0);
  G = scene(four({ hand: ["duel"] }, {}, { hand: ["shot"] })); play(G, "duel", 2, [use]); assert.strictEqual(G.players[0].hp, 3);
});
test("draw cards", () => {
  let G = scene(four({ hand: ["wagon"] })); play(G, "wagon"); assert.strictEqual(G.players[0].hand.length, 2);
  G = scene(four({ hand: ["train"] })); play(G, "train"); assert.strictEqual(G.players[0].hand.length, 3); total(G);
});
test("crossfire and stampede", () => {
  let G = scene(four({ hand: ["crossfire"] }, { hand: ["dodge"] }, {}, { hand: ["shot"] })); play(G, "crossfire", undefined, [use]);
  assert.deepStrictEqual(G.players.map((p) => p.hp), [4, 4, 3, 3]); assert.strictEqual(G.shots, 0);
  G = scene(four({ hand: ["stampede"] }, { hand: ["dodge"] }, {}, { hand: ["shot"] })); play(G, "stampede", undefined, [use]);
  assert.deepStrictEqual(G.players.map((p) => p.hp), [4, 3, 3, 4]);
});
test("trading post order", () => {
  const G = scene(four({ hand: ["post"] }), ["train", "shot", "dodge", "tonic"]);
  const seen = play(G, "post", undefined, [0, 0, 0]);
  assert.deepStrictEqual(seen.map((r) => r.player), [0, 1, 2]);
  assert.deepStrictEqual(G.players.map((p) => types(p.hand)), ["train", "shot", "dodge", "tonic"]); total(G);
});
test("gear: no duplicates, weapon replaced", () => {
  let G = scene(four({ hand: ["bale"], table: ["bale"] })); assert(!canPlay(G, "bale"));
  G = scene(four({ hand: ["carbine"], table: ["pepper"] })); play(G, "carbine");
  assert.strictEqual(types(G.players[0].table), "carbine"); total(G);
});
test("hay bale", () => {
  let G = scene(four({ hand: ["shot"] }, { table: ["bale"] }), [":H"]); play(G, "shot", 1); assert.strictEqual(G.players[1].hp, 4);
  G = scene(four({ hand: ["shot"] }, { table: ["bale"] }), [":S"]); play(G, "shot", 1); assert.strictEqual(G.players[1].hp, 3);
});
test("lockup", () => {
  let G = scene(four({ hand: ["lockup"] }, { table: ["lockup"] })); assert(!canPlay(G, "lockup", 1), "already locked");
  play(G, "lockup", 2); assert.strictEqual(types(G.players[2].table), "lockup");
  G = scene([{ role: "outlaw", hand: ["lockup"] }, { role: "sheriff" }, { role: "renegade" }, { role: "outlaw" }]); assert(!canPlay(G, "lockup", 1), "sheriff");
  G = scene(four({}, { table: ["lockup"] }), [":S"]); drive(G, R.turn(G, G.players[1])); assert.strictEqual(G.players[1].hand.length, 0);
  G = scene(four({}, { table: ["lockup"] }), [":H"]); drive(G, R.turn(G, G.players[1]), [end]); assert.strictEqual(G.players[1].hand.length, 2); total(G);
});
test("powder keg", () => {
  let G = scene(four({ table: ["keg"] }), [":S5"]); drive(G, R.turn(G, G.players[0]), [end, 0]);
  assert.strictEqual(G.players[0].hp, 1); assert.strictEqual(G.players[1].table.length, 0); total(G);
  for (const face of [":S10", ":C5", ":H6"]) {
    G = scene(four({ table: ["keg"] }), [face]); drive(G, R.turn(G, G.players[0]), [end]);
    assert.strictEqual(types(G.players[1].table), "keg"); assert.strictEqual(G.players[0].hp, 4);
  }
  G = scene(four({}, { hp: 2, table: ["keg"] }), [":S5"]); drive(G, R.turn(G, G.players[1])); assert(!G.players[1].alive); total(G);
});
test("hand limit", () => {
  const G = scene(four({ hp: 2, hand: ["dodge", "dodge"] }), ["dodge", "dodge"]);
  drive(G, R.turn(G, G.players[0]), [end, 0, 0]); assert.strictEqual(G.players[0].hand.length, 2);
});
test("deck reshuffle", () => {
  const G = scene(four({ hand: ["train"] })); G.discard = G.deck.splice(0, G.deck.length - 1);
  play(G, "train"); assert.strictEqual(G.players[0].hand.length, 3); total(G);
});

/* ---------- Death and winning ---------- */
test("last-chance tonic", () => {
  let G = scene(four({ hand: ["shot"] }, { hp: 1, hand: ["tonic"] })); play(G, "shot", 1, [use]);
  assert(G.players[1].alive); assert.strictEqual(G.players[1].hp, 1);
  G = scene(four({ hand: ["shot"] }, { hp: 1, hand: ["tonic"] })); play(G, "shot", 1, [pass]); assert(!G.players[1].alive);
  G = scene(four({}, { hp: 1, table: ["keg"], hand: ["tonic", "tonic"] }), [":S5"]);
  drive(G, R.turn(G, G.players[1])); assert(!G.players[1].alive, "two tonics cannot cover three needed");
});
test("bounty and deputy penalty", () => {
  let G = scene(four({ hand: ["shot"] }, { hp: 1, table: ["bale"] }), [":S"]); play(G, "shot", 1);
  assert.strictEqual(G.players[0].hand.length, 3); assert(G.players[1].revealed); total(G);
  G = scene([{ role: "sheriff", hand: ["shot", "dodge"], table: ["horse"] }, { role: "deputy", hp: 1 }, { role: "outlaw" }, { role: "renegade" }]);
  play(G, "shot", 1); assert.strictEqual(G.players[0].hand.length + G.players[0].table.length, 0); total(G);
});
test("win conditions", () => {
  const S = (r0, r1, r2, r3) => [r0, r1, r2, r3].map((role) => ({ role }));
  const end2 = (roles, dead, victim) => {
    const spec = S(...roles); spec[0].hand = ["duel"]; spec[victim].hp = 1;
    const G = scene(spec); dead.forEach((i) => { G.players[i].alive = false; }); play(G, "duel", victim); return G.winner;
  };
  assert.strictEqual(end2(["outlaw", "sheriff", "renegade", "outlaw"], [], 1), "outlaw");
  assert.strictEqual(end2(["renegade", "sheriff", "outlaw", "outlaw"], [], 1), "outlaw");
  assert.strictEqual(end2(["renegade", "sheriff", "deputy", "outlaw"], [3], 1), "outlaw", "deputy still alive");
  assert.strictEqual(end2(["renegade", "sheriff", "outlaw", "outlaw"], [2, 3], 1), "renegade");
  assert.strictEqual(end2(["sheriff", "renegade", "outlaw", "outlaw"], [2, 3], 1), "sheriff");
  assert.strictEqual(end2(["sheriff", "renegade", "outlaw", "outlaw"], [3], 2), null, "renegade remains");
});

/* ---------- Characters ---------- */
test("tough draws per damage", () => {
  let G = scene(four({ hand: ["shot"] }, { char: "tough" })); play(G, "shot", 1); assert.strictEqual(G.players[1].hand.length, 1);
  G = scene(four({}, {})); G.players[1].char = "tough"; drive(G, R.damage(G, G.players[1], 3, null)); assert.strictEqual(G.players[1].hand.length, 3);
});
test("redDraw", () => {
  let G = scene(four({ char: "redDraw" }), ["shot:C", ":D"]); drive(G, R.drawPhase(G, G.players[0])); assert.strictEqual(G.players[0].hand.length, 3);
  G = scene(four({ char: "redDraw" }), [":D", "shot:C"]); drive(G, R.drawPhase(G, G.players[0])); assert.strictEqual(G.players[0].hand.length, 2);
});
test("swap", () => {
  let G = scene(four({ char: "swap", hand: ["dodge"] })); play(G, "shot", 1); assert.strictEqual(G.players[1].hp, 3); assert.strictEqual(G.shots, 1);
  G = scene(four({ hand: ["shot"] }, { char: "swap", hand: ["shot"] })); play(G, "shot", 1, [use]); assert.strictEqual(G.players[1].hp, 4);
  G = scene(four({ hand: ["duel"] }, { char: "swap", hand: ["dodge"] })); play(G, "duel", 1, [use]); assert.strictEqual(G.players[0].hp, 3);
});
test("revenge", () => {
  const G = scene(four({ hand: ["shot", "tonic"] }, { char: "revenge" })); play(G, "shot", 1); assert.strictEqual(types(G.players[1].hand), "tonic");
});
test("pickhand", () => {
  let G = scene(four({ char: "pickhand" }, {}, { hand: ["tonic"] })); drive(G, R.drawPhase(G, G.players[0]), [(o) => o.target === 2]);
  assert.strictEqual(G.players[2].hand.length, 0); assert.strictEqual(G.players[0].hand.length, 2);
  G = scene(four({ char: "pickhand" }, {}, { hand: ["tonic"] })); drive(G, R.drawPhase(G, G.players[0]), [0]); assert.strictEqual(G.players[2].hand.length, 1);
});
test("hay, and stacking with a bale", () => {
  let G = scene(four({ hand: ["shot"] }, { char: "hay" }), [":H"]); play(G, "shot", 1); assert.strictEqual(G.players[1].hp, 4);
  G = scene(four({ hand: ["shot"] }, { char: "hay", table: ["bale"] }), [":S", ":H"]); play(G, "shot", 1); assert.strictEqual(G.players[1].hp, 4);
});
test("choose3", () => {
  const G = scene(four({ char: "choose3" }), ["shot", "train", "tonic"]); drive(G, R.drawPhase(G, G.players[0]), [0]);
  assert.strictEqual(types(G.players[0].hand), "tonic,train"); assert.strictEqual(G.deck[G.deck.length - 1].type, "shot"); total(G);
});
test("lucky", () => {
  const G = scene(four({}, { char: "lucky", table: ["lockup"] }), [":S", ":H"]);
  drive(G, R.turn(G, G.players[1]), [1, end]); assert.strictEqual(G.players[1].hand.length, 2); total(G);
});
test("scavenge", () => {
  const G = scene(four({ char: "scavenge" })); G.discard.push(G.deck.splice(G.deck.findIndex((c) => c.type === "train"), 1)[0]);
  drive(G, R.drawPhase(G, G.players[0]), [1]); assert(G.players[0].hand.some((c) => c.type === "train")); assert.strictEqual(G.players[0].hand.length, 2); total(G);
});
test("medic", () => {
  let G = scene(four({ char: "medic", hp: 2, hand: ["shot", "shot"] }));
  drive(G, R.perform(G, G.players[0], { kind: "medic" }), [0, 0]); assert.strictEqual(G.players[0].hp, 3); total(G);
  G = scene(four({ hand: ["shot"] }, { char: "medic", hp: 1, hand: ["shot", "shot"] })); play(G, "shot", 1, [(o) => o.kind === "medic", 0, 0]); assert(G.players[1].alive);
});
test("heavy needs two ducks", () => {
  let G = scene(four({ char: "heavy", hand: ["shot"] }, { hand: ["dodge"] })); play(G, "shot", 1); assert.strictEqual(G.players[1].hp, 3); assert.strictEqual(G.players[1].hand.length, 1);
  G = scene(four({ char: "heavy", hand: ["shot"] }, { hand: ["dodge", "dodge"] })); play(G, "shot", 1, [use, use]); assert.strictEqual(G.players[1].hp, 4);
  G = scene(four({ char: "heavy", hand: ["shot"] }, { table: ["bale"], hand: ["dodge"] }), [":H"]); play(G, "shot", 1, [use]); assert.strictEqual(G.players[1].hp, 4);
  G = scene(four({ char: "heavy", hand: ["crossfire"] }, { hand: ["dodge"] })); play(G, "crossfire", undefined, [use]); assert.strictEqual(G.players[1].hp, 4, "crossfire needs one");
});
test("empty", () => {
  const G = scene(four({ char: "empty", hand: ["shot"] })); play(G, "shot", 1); R.settle(G); assert.strictEqual(G.players[0].hand.length, 1);
});
test("undertaker", () => {
  const G = scene(four({ hand: ["shot"] }, { hp: 1, hand: ["tonic"], table: ["horse"] }, { char: "undertaker" }));
  G.players[0].table.push(G.deck.splice(G.deck.findIndex((c) => c.type === "carbine"), 1)[0]);
  play(G, "shot", 1, [pass]); assert.strictEqual(types(G.players[2].hand), "horse,tonic"); total(G);
});

/* ---------- AI ---------- */
test("AI view hides hands and roles", () => {
  const g = new X.Game({ players: 7, seed: 5 }), id = g.pending.player, before = JSON.stringify(X.viewFor(g.G, id));
  const hidden = g.G.players.filter((p) => p.id !== id && !p.revealed);
  const roles = hidden.map((p) => p.role); roles.push(roles.shift()); hidden.forEach((p, i) => { p.role = roles[i]; });
  for (const p of hidden) for (let i = 0; i < p.hand.length; i++) [p.hand[i], g.G.deck[i]] = [g.G.deck[i], p.hand[i]];
  g.G.deck.reverse();
  assert.strictEqual(JSON.stringify(X.viewFor(g.G, id)), before);
});
test("beliefs", () => {
  const g = new X.Game({ players: 7, seed: 5, role: "sheriff" }), v = X.viewFor(g.G, 0);
  v.hostile[2][0] = 2; v.hostile[3][2] = 2;
  const B = X.beliefs(v);
  assert(B[2].outlaw > 0.75, "attacker of sheriff: " + B[2].outlaw);
  assert(B[3].deputy > 2 / 6, "attacker of outlaw: " + B[3].deputy);
  B.forEach((b) => assert(Math.abs(b.sheriff + b.deputy + b.outlaw + b.renegade - 1) < 1e-9));
});
test("renegade and deputy never area-attack a sheriff on 1 health", () => {
  for (const role of ["renegade", "deputy"]) for (const type of ["stampede", "crossfire"]) {
    const G = scene([{ role, hand: [type] }, { role: "sheriff", hp: 1 }, { role: "outlaw", hp: 1 }, { role: "outlaw", hp: 1 }]);
    const options = X.playOptions(G, G.players[0]);
    const i = X.decide(X.viewFor(G, 0), { player: 0, type: "play", options }, { rng: 1 });
    assert.strictEqual(options[i].kind, "end", role + " " + type);
  }
});
test("save and replay", () => {
  for (let seed = 1; seed <= 40; seed++) {
    const a = new X.Game({ players: 4 + seed % 4, seed });
    for (let i = 0; i < seed * 5 && a.pending; i++) a.answer(X.aiAnswer(a));
    const b = X.Game.load(JSON.parse(JSON.stringify(a.save())));
    assert.deepStrictEqual(b.G, a.G); assert.deepStrictEqual(b.pending, a.pending);
  }
});
test("illegal answers are rejected", () => {
  const g = new X.Game({ players: 4, seed: 1 });
  for (const bad of [-1, 9999, 0.5, undefined]) assert.throws(() => g.answer(bad));
});

/* ---------- Bulk simulation ---------- */
const N = +process.argv[2] || 1000;
function simulate(n, pick, label) {
  const wins = { sheriff: 0, outlaw: 0, renegade: 0 }; let turns = 0, most = 0;
  for (let seed = 1; seed <= N; seed++) {
    const g = new X.Game({ players: n, seed: seed * 101 + n });
    while (g.pending) {
      if (g.decisions.length > 20000) throw new Error("game does not end: seed " + seed);
      g.answer(pick(g, seed)); total(g.G);
      for (const p of g.G.players) {
        assert(p.hp <= p.maxHp); assert(p.alive || g.G.over || !p.hand.length && !p.table.length);
        assert.strictEqual(new Set(p.table.map((c) => c.type)).size, p.table.length, "duplicate gear");
        assert(p.table.filter((c) => X.TYPES[c.type].range).length <= 1, "two weapons");
      }
    }
    assert.strictEqual(g.G.winner, R.winnerNow(g.G)); wins[g.G.winner]++; turns += g.G.turnNo; most = Math.max(most, g.G.turnNo);
  }
  const pc = (x) => (100 * x / N).toFixed(1).padStart(5) + "%";
  console.log(`${label} ${n} players: law ${pc(wins.sheriff)}  outlaws ${pc(wins.outlaw)}  renegade ${pc(wins.renegade)}  turns avg ${(turns / N).toFixed(1)}, max ${most}`);
}
for (const n of [4, 5, 6, 7]) test("simulate AI " + n, () => simulate(n, X.aiAnswer, "AI    "));
// Random play reaches odd states the AI avoids.
let r = 1; const rnd = (k) => { r = (Math.imul(r, 1103515245) + 12345) >>> 0; return (r >>> 8) % k; };
for (const n of [4, 7]) test("simulate random " + n, () => simulate(n, (g) => rnd(g.pending.options.length), "Random"));

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
