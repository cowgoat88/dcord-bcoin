// One room: the lobby, then the match. The real match runs here; browsers replay the same commands.
// Nothing in this file touches the network: `send(client, message)` comes from outside.
"use strict";
require("../js/data.js"); require("../js/path.js"); require("../js/sim.js"); require("../js/ai.js"); require("../js/score.js");
const DTD = globalThis.DTD, S = DTD.sim, D = DTD.data, TPS = D.TPS;

const AI_NAMES = ["Qasr Amun", "Tel Zahra", "Wadi Karim", "Ur Sahra", "Bir Hadad", "Ain Safra"];
const STYLES = ["raider", "builder", "turtle"];
const SEATS = { duel: 2, ffa: 4, teams: 4, coop: 3, survival: 4 };
const ALLOWED = new Set(["place", "sell", "tier", "build", "level", "raze", "repair", "queue", "target", "skill", "wonder", "ready", "gift"]);
const SECRET = new Set(["queue", "target"]); // only the player and teammates hear of these before nightfall
const AWAY = 30000; // ms until an AI takes over a city whose player is gone
const SEND = 90;    // ms between two messages with commands

class Room {
  constructor(code, opts) {
    this.code = code; this.send = opts.send; this.onOver = opts.onOver || (() => {}); this.away = opts.away || AWAY;
    this.mode = "duel"; this.difficulty = "normal"; this.speed = 4; this.guided = true;
    this.seats = []; this.clients = new Map(); // player id -> client
    this.state = null; this.waiting = []; this.debt = 0; this.unsent = 0; this.emptyFor = 0; this.fresh = 0;
    this.resize();
  }

  // ---- lobby -------------------------------------------------------------
  resize() {
    const people = this.seats.filter((q) => q.kind === "human"), n = Math.max(SEATS[this.mode], people.length);
    this.seats = Array.from({ length: SEATS[this.mode] }, (_, i) => people[i] || { kind: "open" });
    return n === SEATS[this.mode];
  }
  host() { const q = this.seats.find((o) => o.kind === "human" && this.clients.has(o.id)); return q ? q.id : null; }
  has(id) { return this.seats.some((q) => q.id === id); }

  // Returns a reason when the player cannot come in.
  enter(client) {
    const mine = this.seats.find((q) => q.id === client.id);
    if (!mine) {
      if (this.playing()) return "That match has already started";
      const free = this.seats.find((q) => q.kind === "open") || this.seats.find((q) => q.kind === "ai");
      if (!free) return "That room is full";
      Object.assign(free, { kind: "human", id: client.id, name: this.unique(client.name) });
    } else if (!this.playing()) mine.name = this.unique(client.name, mine);
    const old = this.clients.get(client.id);
    if (old && old !== client) this.send(old, { t: "bye", text: "This room was opened in another window" });
    this.clients.set(client.id, client); this.emptyFor = 0;
    if (this.playing()) { this.handBack(client.id); this.sync(client); }
    this.tell();
    return null;
  }
  unique(name, self) {
    const taken = new Set(this.seats.filter((q) => q !== self && q.kind === "human").map((q) => q.name));
    let out = name, i = 2; while (taken.has(out)) out = name + " " + i++;
    return out;
  }
  // The connection broke (left = false) or the player pressed Leave.
  gone(client, left) {
    if (this.clients.get(client.id) !== client) return;
    this.clients.delete(client.id);
    const q = this.seats.find((o) => o.id === client.id);
    if (q && this.playing()) { q.goneAt = left ? -Infinity : this.now(); if (left) this.standIn(); }
    else if (q && left) this.free(q);
    else if (q) q.goneAt = this.now();
    this.tell();
  }
  free(q) { for (const k in q) delete q[k]; q.kind = "open"; }
  now() { return Date.now(); }

  wait() { // why the match cannot start yet
    const kind = (k) => this.seats.filter((q) => q.kind === k).length, people = kind("human"), full = !kind("open");
    if (this.mode === "duel" || this.mode === "teams") return full ? "" : "Waiting for players. The host can fill open seats with AI.";
    if (this.mode === "ffa") return people + kind("ai") >= 3 ? "" : "Free-for-all needs at least three cities.";
    if (this.mode === "coop") return people + kind("ai") >= 2 ? "" : "Co-op needs a teammate.";
    return "";
  }
  tell() {
    const host = this.host(), playing = this.playing(), wait = this.wait();
    for (const [id, c] of this.clients) this.send(c, {
      t: "room", code: this.code, id, host: id === host, playing, wait, mode: this.mode, difficulty: this.difficulty, speed: this.speed, guided: this.guided,
      seats: this.seats.map((q) => ({ kind: q.kind, name: q.name, me: q.id === id, host: !!q.id && q.id === host, away: q.kind === "human" && !this.clients.has(q.id) }))
    });
  }

  hear(client, m) {
    const host = this.host() === client.id, lobby = !this.playing(), q = Number.isInteger(m.i) ? this.seats[m.i] : null;
    if (m.t === "cmd") return this.command(client, m);
    if (m.t === "hash") return this.compare(client, m);
    if (m.t === "again") { if (this.state && this.state.over) { this.state = null; this.tell(); } return; }
    if (!lobby) return;
    if (m.t === "set" && host) {
      const v = String(m.v);
      if (m.k === "mode" && Object.hasOwn(SEATS, v)) {
        const old = this.mode, seats = this.seats; this.mode = v;
        if (!this.resize()) { this.mode = old; this.seats = seats; this.send(client, { t: "no", text: "Too many people for that mode" }); }
      } else if (m.k === "difficulty" && Object.hasOwn(D.RULES.AI_INCOME, v)) this.difficulty = v;
      else if (m.k === "speed" && ["3", "4", "5"].includes(v)) this.speed = +v;
      else if (m.k === "guided") this.guided = v === "true";
      else return;
    } else if (m.t === "sit" && q && q.kind !== "human") {
      const mine = this.seats.find((o) => o.id === client.id); if (!mine) return;
      Object.assign(q, mine); this.free(mine);
    } else if (m.t === "fill" && host && q && q.kind !== "human" && this.mode !== "survival") {
      if (q.kind === "ai") this.free(q);
      else { const used = this.seats.map((o) => o.name); q.kind = "ai"; q.name = AI_NAMES.find((n) => !used.includes(n)); }
    } else if (m.t === "start" && host && !this.wait()) return this.start();
    else return;
    this.tell();
  }

  // ---- match ---------------------------------------------------------------
  playing() { return !!this.state && !this.state.over; }

  start(seed) {
    seed = seed === undefined ? Math.floor(Math.random() * 0x7fffffff) : seed;
    const cities = this.seats.map((q, i) => ({ q, team: this.mode === "teams" ? (i < 2 ? 0 : 1) : this.mode === "coop" || this.mode === "survival" ? 0 : i })).filter((o) => o.q.kind !== "open");
    let k = seed % 3;
    const players = cities.map((o) => ({ name: o.q.name, team: o.team, ai: o.q.kind === "ai" ? STYLES[k++ % 3] : null }));
    if (this.mode === "coop") { const used = players.map((p) => p.name), n = players.length; for (const name of AI_NAMES.filter((a) => !used.includes(a)).slice(0, n)) players.push({ name, team: 1, ai: STYLES[k++ % 3] }); }
    this.ids = players.map((p, i) => cities[i] && cities[i].q.kind === "human" ? cities[i].q.id : null);
    this.state = S.create({ seed, difficulty: this.difficulty, guided: this.guided, mode: this.mode === "survival" ? "survival" : "versus", players });
    this.waiting = []; this.debt = 0; this.unsent = 0; this.hashes = new Map();
    this.out = new Map(); // player id -> [[tick, commands]] not sent yet
    this.dawn();
    for (const c of this.clients.values()) this.sync(c);
    this.tell();
  }
  // What rivals may know of each city's plans: the target it had this morning, and no orders.
  dawn() { this.known = this.state.players.map((p) => p.target); }

  sees(viewer, owner) { const s = this.state, a = this.ids.indexOf(viewer); return a >= 0 && s.players[a].team === s.players[owner].team; }

  sync(client) { // the whole state, with rivals' secret plans taken out
    const me = this.ids.indexOf(client.id); if (me < 0) return;
    const s = JSON.parse(JSON.stringify(Object.assign({}, this.state, { ev: [] })));
    if (s.phase === "day") for (const p of s.players) if (!this.sees(client.id, p.id)) {
      for (const m in p.queue) { const d = D.MONSTERS[m], n = p.queue[m]; p.gold += d.cost * n; p.stats.spent.monsters -= d.cost * n; p.water += d.water * n; }
      p.queue = {}; p.target = this.known[p.id];
    }
    this.out.set(client.id, []);
    this.send(client, { t: "start", me, state: s, speed: this.speed });
  }

  command(client, m) {
    const player = this.ids ? this.ids.indexOf(client.id) : -1;
    if (!this.playing() || player < 0 || !ALLOWED.has(m.type)) return;
    const args = {};
    if (m.args && typeof m.args === "object") for (const k of ["t", "b", "m", "id", "x", "y", "n", "p", "on"]) if (["string", "number", "boolean"].includes(typeof m.args[k])) args[k] = m.args[k];
    if (this.waiting.length < 400) this.waiting.push({ player, type: m.type, args, client });
  }

  compare(client, m) {
    const want = this.hashes && this.hashes.get(m.tick);
    if (!want || want === m.h || !this.playing()) return;
    this.mismatches = (this.mismatches || 0) + 1;
    this.sync(client);
  }

  standIn() {
    if (!this.playing()) return;
    const now = this.now();
    this.ids.forEach((id, i) => {
      const p = this.state.players[i], q = id && this.seats.find((o) => o.id === id);
      if (q && p.alive && !p.ai && !this.clients.has(id) && now - q.goneAt > this.away && !this.waiting.some((c) => c.player === i && c.type === "control")) this.waiting.push({ player: i, type: "control", args: { ai: "turtle" } });
    });
  }
  handBack(id) {
    const i = this.ids.indexOf(id); if (i < 0) return;
    this.waiting = this.waiting.filter((c) => c.player !== i || c.type !== "control");
    if (this.state.players[i].sub) this.waiting.push({ player: i, type: "control", args: { ai: null } });
  }

  tick() {
    const s = this.state, tick = s.tick, day = s.phase === "day";
    const asked = this.waiting.concat(DTD.ai.commands(s)); this.waiting = [];
    // Refused commands must not go out: a rival's copy does not know of secret spending and would accept them.
    const plans = day ? s.players.map((p) => Object.assign({}, p.queue)) : null, cmds = [];
    const given = asked.map((c) => ({ player: c.player, type: c.type, args: c.args }));
    S.step(s, given);
    const refused = new Map(s.ev.filter((e) => e.k === "no").map((e) => [e.i, e.text]));
    given.forEach((c, i) => {
      if (!refused.has(i)) cmds.push(c);
      else if (asked[i].client) this.send(asked[i].client, { t: "no", text: refused.get(i) });
    });
    const fell = day && s.phase !== "day";
    let reveal = [];
    if (fell) {
      for (const c of cmds) if (c.type === "queue") { const q = plans[c.player]; q[c.args.m] = (q[c.args.m] || 0) + c.args.n; }
      reveal = s.players.filter((p) => p.alive).map((p) => { const q = {}; for (const m in D.MONSTERS) if (plans[p.id][m]) q[m] = plans[p.id][m]; return { player: p.id, type: "orders", args: { q, target: p.target } }; });
    }
    for (const id of this.clients.keys()) {
      const list = cmds.filter((c) => !SECRET.has(c.type) || this.sees(id, c.player)).concat(reveal.filter((c) => !this.sees(id, c.player)));
      if (list.length && this.out.has(id)) this.out.get(id).push([tick, list]);
    }
    if (fell) { this.hashes.set(s.tick, S.hash(s)); if (this.hashes.size > 3) this.hashes.delete(this.hashes.keys().next().value); }
    if (s.phase === "day" && !day) this.dawn();
    if (s.over) this.finish();
  }

  flush() {
    this.unsent = 0;
    for (const [id, c] of this.clients) if (this.out.has(id)) { this.send(c, { t: "go", to: this.state.tick, c: this.out.get(id) }); this.out.set(id, []); }
  }

  finish() {
    this.flush();
    const s = this.state;
    this.onOver({
      mode: this.mode, difficulty: this.difficulty, night: s.over.night, how: s.over.how,
      sides: DTD.score.standings(s).map((o) => ({ place: o.place, team: o.team, cities: o.cities.map((p) => ({ id: this.ids[p.id], name: p.name, kills: p.stats.kills, dealt: p.stats.dealt, wonder: p.wonder.stage })) }))
    });
    for (const q of this.seats) if (q.kind === "human" && !this.clients.has(q.id)) this.free(q);
    this.tell();
  }

  // Called about every 25 ms with the time that passed. Returns false once the room can be closed.
  advance(ms) {
    if (!this.clients.size) { // nobody is watching: the match stands still until someone returns
      this.emptyFor += ms;
      return this.emptyFor < 600000;
    }
    if (!this.playing()) {
      const now = this.now(); let changed = false;
      for (const q of this.seats) if (q.kind === "human" && !this.clients.has(q.id) && now - q.goneAt > 15000) { this.free(q); changed = true; }
      if (changed) this.tell();
      return true;
    }
    this.standIn();
    this.debt += Math.min(ms, 1000) / 1000 * TPS * (this.state.phase === "day" ? 1 : this.speed);
    while (this.debt >= 1 && this.playing()) { this.debt--; this.tick(); }
    this.unsent += ms;
    if (this.unsent >= SEND && this.playing()) this.flush();
    return true;
  }
}

module.exports = { Room, SEATS };
