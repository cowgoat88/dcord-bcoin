// Headless AI matches. Usage: node test/balance.js [matches] [difficulty] [-v] [mode]
// mode: --strategy (economy, attack and mixed test cities), --monsters (cities that send one kind only),
//       --dunes (with dunes, without, and dunes with few towers), --rush (straight for the Wonder)
"use strict";
const os = require("os"), { fork } = require("child_process");
const DTD = require("./load.js");
const { sim, ai } = DTD;
const N = +process.argv[2] || 200, difficulty = process.argv[3] || "normal", verbose = process.argv.includes("-v");
const T = ai.STYLES.turtle;
const MODES = {
  "--strategy": {
    economy: { guard: 1.05, army: 0, lair: 99, wonder: 11, payback: 9 },
    attack: { guard: 1.0, army: 0.37, pulse: 2, lair: 4, wonder: 20, payback: 8 },
    mixed: { guard: 1.1, army: 0.2, pulse: 3, lair: 5, wonder: 14, payback: 9 }
  },
  "--dunes": { dunes: {}, noDunes: { noDunes: true }, fewTowers: { guard: 0.3 } },
  "--rush": { rush: { army: 0, lair: 99, wonder: 6, reach: 99 }, turtle: {}, raider: ai.STYLES.raider }
};
let styles = ["raider", "builder", "turtle"];
for (const m in MODES) if (process.argv.includes(m)) { styles = Object.keys(MODES[m]); for (const k of styles) ai.STYLES[k] = Object.assign({}, T, MODES[m][k]); }
if (process.argv.includes("--monsters")) {
  styles = Object.keys(DTD.data.MONSTERS).map((k) => "only-" + k);
  for (const k of styles) ai.STYLES[k] = Object.assign({}, T, { army: 0.4, lair: 4, only: k.slice(5) });
}
const orders = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
const t0 = Date.now();

function play(g) {
  // With more than three kinds, each match draws a different three of them.
  const m = styles.length, pick = m === 3 ? [0, 1, 2] : [g % m, (g + 1 + Math.floor(g / m) % (m - 1)) % m, (g + 1 + (Math.floor(g / m) + 1) % (m - 1)) % m];
  const o = orders[Math.floor(g / (m === 3 ? 1 : m)) % 6].map((i) => pick[i]);
  const s = sim.create({ seed: 1000 + g * 7919, difficulty, players: o.map((k) => ({ name: styles[k], ai: styles[k] })) });
  let last = 0;
  while (!s.over && s.night < 60) {
    sim.step(s, ai.commands(s));
    if (verbose && g === 0 && s.phase === "day" && s.night !== last) {
      last = s.night;
      console.log("night", s.night, s.players.map((p) => p.alive ? `${p.name} hp${p.hp | 0} g${p.gold | 0} in${sim.forecast(s, p).gold | 0} w${p.water | 0} pop${p.pop} walls${p.towers.length} tw${p.towers.filter((t) => !t.wall).length}/${ai.worth(p)} sk${Object.keys(p.skills).length} trib${sim.tributeOf(p, p.tribute) | 0} lost${p.stats.lastLeak} W${p.wonder.stage}` : p.name + " dead").join(" | "));
    }
  }
  return {
    played: o.map((k) => styles[k]), won: s.over ? s.players[s.over.winner].ai : null, seat: s.over ? s.over.winner : -1, how: s.over ? s.over.how : "none",
    night: s.night, fell: s.players.filter((p) => !p.alive).map((p) => p.diedOn)
  };
}

function report(all) {
  const count = (f) => all.reduce((o, r) => { const k = f(r); o[k] = (o[k] || 0) + 1; return o; }, {});
  const pc = (o) => Object.entries(o).sort().map(([k, v]) => `${k} ${(100 * v / all.length).toFixed(0)}%`).join(", ");
  const nights = all.map((r) => r.night).sort((a, b) => a - b), fell = all.flatMap((r) => r.fell).sort((a, b) => a - b);
  const q = (a, f) => a[Math.floor((a.length - 1) * f)];
  console.log(`${all.length} matches, ${difficulty}, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  console.log("wins by personality:", pc(count((r) => r.won)));
  if (styles.length > 3) console.log("won of matches played:", styles.map((k) => `${k} ${(100 * all.filter((r) => r.won === k).length / all.filter((r) => r.played.includes(k)).length).toFixed(0)}%`).join(", "));
  console.log("wins by victory:", pc(count((r) => r.how)), "| by seat:", pc(count((r) => r.seat)));
  console.log(`final night: median ${q(nights, 0.5)}, 10-90% ${q(nights, 0.1)}-${q(nights, 0.9)} | cities fell: ${fell.length}, median night ${q(fell, 0.5)}, earliest ${fell[0]}`);
}

if (process.send) { // worker: plays every k-th match
  process.on("message", ([from, by]) => {
    const out = [];
    for (let g = from; g < N; g += by) out.push(play(g));
    process.send(out, () => process.exit());
  });
} else {
  const jobs = Math.max(1, Math.min(N, os.cpus().length - 1));
  let all = [], left = jobs;
  for (let i = 0; i < jobs; i++) {
    const w = fork(__filename, process.argv.slice(2));
    w.on("message", (r) => { all = all.concat(r); if (--left === 0) report(all); });
    w.on("exit", (code) => { if (code) { console.error("worker failed"); process.exit(1); } });
    w.send([i, jobs]);
  }
}
