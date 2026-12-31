// All-time results: one line of JSON per match in an append-only file, totals in memory.
"use strict";
const fs = require("fs"), path = require("path");
const K = 32, START = 1200;

class Scores {
  constructor(dir) {
    this.file = dir ? path.join(dir, "matches.jsonl") : null;
    this.players = new Map(); this.runs = [];
    if (!this.file) return;
    fs.mkdirSync(dir, { recursive: true });
    if (!fs.existsSync(this.file)) return;
    const text = fs.readFileSync(this.file, "utf8");
    for (const line of text.split("\n")) if (line) { try { this.count(JSON.parse(line)); } catch (e) { console.error("skipped a damaged line in", this.file); } }
    if (text && !text.endsWith("\n")) fs.appendFileSync(this.file, "\n"); // a crash cut the last line short
  }
  add(match) {
    match = Object.assign({ at: new Date().toISOString() }, match);
    this.count(match);
    if (this.file) fs.appendFile(this.file, JSON.stringify(match) + "\n", (e) => { if (e) console.error("result not saved:", e.message); });
  }
  count(m) {
    if (m.mode === "survival") {
      const names = m.sides.flatMap((o) => o.cities).map((c) => c.name);
      this.runs.push({ night: m.night, names, at: m.at });
      this.runs.sort((a, b) => b.night - a.night || (a.at < b.at ? -1 : 1)); this.runs.length = Math.min(this.runs.length, 10);
      return;
    }
    // Only people playing against people are rated.
    const sides = m.sides.map((o) => ({ place: o.place, people: o.cities.filter((c) => c.id) })).filter((o) => o.people.length);
    if (sides.length < 2) return;
    for (const c of sides.flatMap((o) => o.people)) {
      if (!this.players.has(c.id)) this.players.set(c.id, { id: c.id, name: c.name, rating: START, won: 0, played: 0, streak: 0, wonder: 0 });
      this.players.get(c.id).name = c.name;
    }
    for (const o of sides) o.rating = o.people.reduce((a, c) => a + this.players.get(c.id).rating, 0) / o.people.length;
    for (const o of sides) {
      let d = 0;
      for (const q of sides) if (q !== o) d += (o.place < q.place ? 1 : 0) - 1 / (1 + 10 ** ((q.rating - o.rating) / 400));
      o.change = Math.round(K * d / (sides.length - 1));
    }
    for (const o of sides) for (const c of o.people) {
      const p = this.players.get(c.id); p.rating += o.change; p.played++;
      if (o.place === 1) { p.won++; p.streak++; } else p.streak = 0;
      if (o.place === 1 && m.how === "wonder" && c.wonder === 3 && (!p.wonder || m.night < p.wonder)) p.wonder = m.night;
    }
  }
  board() {
    return { players: [...this.players.values()].sort((a, b) => b.rating - a.rating || b.won - a.won).slice(0, 50), survival: this.runs };
  }
}
module.exports = { Scores };
