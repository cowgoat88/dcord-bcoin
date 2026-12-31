"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("fs"), os = require("os"), path = require("path");
const { Room } = require("../server/room.js"), { Scores } = require("../server/scores.js"), { createServer } = require("../server/server.js");
const WebSocket = require("../server/node_modules/ws");
const { sim, ai, data } = globalThis.DTD;

// A browser without a screen: it replays what the server sends, late and in bursts.
class Copy {
  constructor(id, name) { this.id = id; this.name = name; this.log = []; this.s = null; this.orders = new Map(); this.to = 0; this.hashes = new Map(); this.snaps = 0; this.lag = []; }
  take(m) {
    this.log.push(m);
    if (m.t === "room") this.room = m;
    if (m.t === "start") { this.s = JSON.parse(JSON.stringify(m.state)); this.me = m.me; this.orders = new Map(); this.to = this.s.tick; this.snaps++; }
    if (m.t === "go") { for (const [t, c] of m.c) this.orders.set(t, c); this.to = Math.max(this.to, m.to); }
  }
  play() {
    while (this.s && this.s.tick < this.to) {
      const night = this.s.phase === "night"; const c = this.orders.get(this.s.tick) || []; this.orders.delete(this.s.tick); sim.step(this.s, c);
      assert.equal(this.s.ev.filter((e) => e.k === "no").length, 0, "nothing the server let through is refused");
      if (!night && this.s.phase === "night") this.hashes.set(this.s.tick, sim.hash(this.s));
    }
  }
}
function table(mode, names, set) {
  let clock = 0; const lines = new Map(), over = [];
  const room = new Room("ABCDE", { away: 30000, onOver: (r) => over.push(r), send: (c, m) => lines.get(c).push(JSON.parse(JSON.stringify(m))) });
  room.now = () => clock;
  const people = names.map((n) => new Copy("id-" + n, n));
  for (const p of people) lines.set(p, []);
  const deliver = (p) => { for (const m of lines.get(p).splice(0)) p.take(m); p.play(); };
  const h = {
    room, people, over, deliver, lines,
    run(ms) { for (let i = 0; i < ms; i += 25) { clock += 25; room.advance(25); } },
    say: (p, m) => room.hear(p, m), cmd: (p, type, args) => room.hear(p, { t: "cmd", type, args })
  };
  people.forEach((p, i) => { assert.equal(room.enter(p), null); if (!i) h.say(p, { t: "set", k: "mode", v: mode }); });
  for (const [k, v] of Object.entries(set || {})) h.say(people[0], { t: "set", k, v });
  return h;
}
// People played by the AI's own planning, through the same door as real orders.
function auto(h, who) {
  const s = h.room.state; if (!s || s.phase !== "day" || data.RULES.DAY - s.left < 4) return;
  for (const p of who || h.people) {
    const i = h.room.ids.indexOf(p.id), city = s.players[i]; if (!city.alive || city.ai || p.planned === s.night) continue;
    p.planned = s.night; const twin = JSON.parse(JSON.stringify(s)); twin.players[i].ai = ["raider", "builder", "turtle"][i % 3];
    for (const c of ai.plan(twin, i)) h.cmd(p, c.type, c.args);
    h.cmd(p, "ready", { on: true });
  }
}
const real = (h) => h.room.state;

for (const [mode, names, fill] of [["duel", ["Ann", "Bo"], 0], ["ffa", ["Ann", "Bo", "Cy", "Di"], 0], ["teams", ["Ann", "Bo", "Cy"], 1], ["coop", ["Ann", "Bo"], 0], ["survival", ["Ann", "Bo", "Cy"], 0]]) {
  test(`${mode}: every copy matches the server each night, and rivals' plans stay secret until dark`, () => {
    const h = table(mode, names, { guided: "false" }); if (fill) h.say(h.people[0], { t: "fill", i: 3 });
    assert.equal(h.room.wait(), ""); h.say(h.people[0], { t: "start" }); assert.ok(h.room.playing());
    let nights = 0, secrets = 0, seed = 7; const chance = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    for (let i = 0; i < 60000 && h.room.playing(); i++) {
      h.run(50); auto(h);
      for (const p of h.people) if (chance() < 0.2) h.deliver(p); // held back, then delivered in one go
      if (real(h).phase === "day") for (const p of h.people) for (const m of h.lines.get(p)) if (m.t === "go") for (const [t, list] of m.c) for (const c of list)
        if (t > real(h).tick - (data.RULES.DAY - real(h).left)) { assert.notEqual(c.type, "orders"); if (c.type === "queue" || c.type === "target") { secrets++; assert.equal(real(h).players[c.player].team, real(h).players[h.room.ids.indexOf(p.id)].team, "secret order leaked"); } }
    }
    assert.ok(real(h).over, "the match ends");
    for (const p of h.people) { h.deliver(p); assert.equal(p.snaps, 1); assert.equal(sim.hash(p.s), sim.hash(real(h)), "the final states match"); nights = p.hashes.size; for (const [t, x] of h.room.hashes) assert.equal(p.hashes.get(t), x); }
    assert.ok(nights >= 5); if (mode !== "survival") assert.ok(secrets > 0, "attacks were planned");
    assert.equal(h.over.length, 1); assert.equal(h.over[0].sides.flatMap((o) => o.cities).filter((c) => c.id).length, names.length);
  });
}

test("a player who drops is replaced by an AI after 30 s, comes back to the same city, and hides nothing", () => {
  const h = table("duel", ["Ann", "Bo"], { guided: "false" }), [a, b] = h.people; h.say(a, { t: "start" });
  while (real(h).night < 6) { h.run(50); auto(h); }
  h.run(1000); // plan in secret, then the rival reconnects by day
  const me = real(h).players[0]; me.gold += 500; me.buildings.push({ id: 9999, type: "lair", x: 0, y: 19, level: 3, broken: false, spent: 1 }); h.room.sync(a); h.room.sync(b); h.deliver(a); h.deliver(b);
  h.cmd(a, "queue", { m: "jackal", n: 9 }); h.run(200); assert.equal(me.queue.jackal, 9);
  h.room.gone(b, false); h.run(20000); assert.equal(real(h).players[1].ai, null, "not yet"); assert.equal(real(h).phase, "day");
  h.lines.get(b).length = 0; h.room.enter(b); h.deliver(b);
  assert.deepEqual(b.s.players[0].queue, {}, "the queue is hidden in the snapshot"); assert.ok(b.s.players[0].gold > real(h).players[0].gold, "and so is what it cost");
  while (real(h).phase === "day") h.run(50); h.run(500); h.deliver(a); h.deliver(b);
  for (const [t, x] of h.room.hashes) if (t > b.s.tick - 400) { assert.equal(b.hashes.get(t), x); assert.equal(a.hashes.get(t), x); }
  h.room.gone(b, false); h.run(31000); assert.equal(real(h).players[1].ai, "turtle"); assert.ok(a.room.seats[1].away || (h.deliver(a), a.room.seats[1].away));
  h.lines.get(b).length = 0; h.room.enter(b); h.run(100); h.deliver(b); assert.equal(real(h).players[1].ai, null); assert.equal(b.me, 1); assert.equal(sim.hash(b.s).length > 0, true);
  h.room.gone(b, true); h.run(100); assert.equal(real(h).players[1].ai, "turtle", "leaving hands over at once");
});

test("a copy that went wrong gets the whole state again", () => {
  const h = table("duel", ["Ann", "Bo"]), [a] = h.people; h.say(a, { t: "start" });
  h.deliver(a); while (real(h).phase === "day") { h.run(50); auto(h); } h.run(200); h.deliver(a);
  const [t, x] = [...h.room.hashes][0]; assert.equal(a.hashes.get(t), x);
  h.say(a, { t: "hash", tick: t, h: x }); h.deliver(a); assert.equal(a.snaps, 1);
  h.say(a, { t: "hash", tick: t, h: "bad" }); h.deliver(a); assert.equal(a.snaps, 2); h.run(300); h.room.flush(); h.deliver(a); assert.equal(sim.hash(a.s), sim.hash(real(h)));
});

test("lobby: only the host sets up and starts, seats can be changed, a rematch reopens it", () => {
  const h = table("teams", ["Ann", "Bo", "Cy"]), [a, b, c] = h.people, r = h.room;
  h.say(b, { t: "set", k: "mode", v: "duel" }); assert.equal(r.mode, "teams"); h.say(a, { t: "set", k: "mode", v: "duel" }); assert.equal(r.mode, "teams", "three people do not fit");
  h.say(a, { t: "set", k: "mode", v: "__proto__" }); h.say(a, { t: "set", k: "speed", v: "99" }); assert.equal(r.speed, 4);
  h.say(a, { t: "start" }); assert.ok(!r.playing(), "an open seat"); h.say(b, { t: "sit", i: 3 }); assert.equal(r.seats[3].name, "Bo"); assert.equal(r.seats[1].kind, "open");
  h.say(b, { t: "sit", i: 0 }); assert.equal(r.seats[0].name, "Ann", "a taken seat stays taken");
  h.say(b, { t: "fill", i: 1 }); assert.equal(r.seats[1].kind, "open"); h.say(a, { t: "fill", i: 1 }); h.say(b, { t: "start" }); assert.ok(!r.playing()); h.say(a, { t: "start" }); assert.ok(r.playing());
  for (const type of ["control", "orders", "constructor", 5, null]) h.cmd(c, type, { ai: "turtle", q: { jackal: 50 }, target: 0 }); h.run(100); assert.equal(real(h).players[2].ai, null); assert.deepEqual(real(h).players[2].queue, {});
  const x = new Copy("id-Eve", "Eve"); h.lines.set(x, []); assert.match(r.enter(x), /started/);
  while (r.playing()) { h.run(500); auto(h); } h.say(c, { t: "again" }); assert.equal(r.state, null); h.say(a, { t: "start" }); assert.ok(r.playing());
});

test("the match stands still while nobody is connected, and the room closes after ten minutes", () => {
  const h = table("duel", ["Ann", "Bo"]); h.say(h.people[0], { t: "start" }); h.run(1000); const t = real(h).tick;
  for (const p of h.people) h.room.gone(p, false); h.run(60000); assert.equal(real(h).tick, t); assert.equal(h.room.advance(1e6), false);
});

test("ratings move between people only, survive a restart, and a damaged line is skipped", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dune-")), s = new Scores(dir), side = (place, id, wonder) => ({ place, team: place, cities: [{ id, name: id || "AI", wonder: wonder || 0 }] });
  s.add({ mode: "duel", night: 14, how: "wonder", sides: [side(1, "a", 3), side(2, "b")] }); s.add({ mode: "duel", night: 9, how: "conquest", sides: [side(1, "a"), side(2, null)] });
  s.add({ mode: "survival", night: 17, how: "survival", sides: [side(1, "a")] });
  const [a, b] = s.board().players; assert.deepEqual([a.id, a.rating, a.won, a.played, a.streak, a.wonder, b.rating], ["a", 1216, 1, 1, 1, 14, 1184]); assert.equal(s.board().survival[0].night, 17);
  await new Promise((r) => setTimeout(r, 100)); fs.appendFileSync(path.join(dir, "matches.jsonl"), '{"mode":"du');
  assert.deepEqual(new Scores(dir).board(), s.board()); fs.rmSync(dir, { recursive: true });
});

test("the real server: files, origin check, limits, and a room of two", async () => {
  const srv = createServer({}), port = await srv.listen(0, "127.0.0.1"), base = `http://127.0.0.1:${port}`;
  try {
    assert.match(await (await fetch(base)).text(), /name="dune-online"/);
    for (const u of ["/server/server.js", "/js/../server/room.js", "/js/%2e%2e/package.json", "/data"]) assert.equal((await fetch(base + u)).status, 404, u);
    assert.deepEqual(await (await fetch(base + "/api/board")).json(), { players: [], survival: [] });
    const open = (origin) => new Promise((ok) => { const w = new WebSocket(`ws://127.0.0.1:${port}/ws`, { origin }); w.got = []; w.on("message", (m) => w.got.push(JSON.parse(m))); w.on("open", () => ok(w)); w.on("error", () => ok(null)); });
    const wait = async (f) => { for (let i = 0; i < 200; i++) { if (f()) return; await new Promise((r) => setTimeout(r, 10)); } assert.fail("timed out: " + f); };
    assert.equal(await open("http://evil.example"), null); assert.equal(await open(undefined), null);
    const hi = (w, k, name, code) => w.send(JSON.stringify({ t: "hi", key: k.repeat(32), name, code: code || "" }));
    const a = await open(base), b = await open(base); hi(a, "a", "<b>Ann</b>"); await wait(() => a.got.length); const code = a.got[0].code; assert.match(code, /^[A-Z]{5}$/); assert.equal(a.got[0].seats[0].name, "bAnnb");
    hi(b, "b", "Bo", code.toLowerCase()); await wait(() => b.got.length); a.send('{"t":"start"}'); await wait(() => b.got.some((m) => m.t === "go")); assert.equal(b.got.find((m) => m.t === "start").me, 1);
    assert.doesNotMatch(JSON.stringify(b.got), /a{32}/, "keys are never passed on");
    const bad = async (raw) => { const w = await open(base); let gone = 0; w.on("close", () => { gone = 1; }); w.send(raw); await wait(() => gone); };
    await bad("{nope"); await bad("null"); await bad("x".repeat(3000)); await bad(JSON.stringify({ t: "hi", key: "short", name: "x" })); await bad(JSON.stringify({ t: "hi", key: "c".repeat(32), name: "x", code: "ZZZZZ" }));
    { const w = await open(base); let gone = 0; w.on("close", () => { gone = 1; }); for (let i = 0; i < 400; i++) w.send('{"t":"x"}'); await wait(() => gone); }
    a.close(); b.close();
  } finally { await srv.close(); }
});
