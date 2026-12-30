// Rival cities. plan() works on a private copy of the state and returns ordinary commands,
// so an AI can do nothing a person could not do.
(function (root) {
  "use strict";
  const DTD = root.DTD;
  const D = DTD.data, S = DTD.sim, R = D.RULES;

  // guard: defense spending against the expected threat. army: share of free gold spent on attacks.
  // wonder: first night on which it saves for the Wonder. payback: longest acceptable building payback, in days.
  const STYLES = {
    raider: { label: "Raider", guard: 1.1, army: 0.35, lair: 4, wonder: 16, payback: 9, essence: { mon: 3, tow: 2, def: 1, city: 0.6 } },
    builder: { label: "Builder", guard: 1.0, army: 0.12, lair: 7, wonder: 11, payback: 9, essence: { mon: 0.4, tow: 2, def: 1.2, city: 2 } },
    turtle: { label: "Turtle", guard: 1.06, army: 0.3, lair: 5, wonder: 13, payback: 8, essence: { mon: 1, tow: 3, def: 2, city: 1 } }
  };

  // Tower gold wanted = guard * (expected monster health) ^ 0.75. A maze gets more out of each
  // further tower, so the need grows slower than the threat. save: share of gold kept for the Wonder.
  const TUNE = { guard: 1.6, save: 0.8, reach: 3 };
  const SHARE = { ballista: 0.26, mortar: 0.26, obelisk: 0.1, nest: 0.14, mirror: 0.14, spire: 0.26 };

  // Serpentine walls, filled from the middle outward. The gaps alternate sides.
  const SPOTS = [];
  [6, 8, 4, 10, 2, 12].forEach((y, rank) => {
    const gap = (y / 2) % 2 ? 0 : R.W - 1;
    for (let x = 0; x < R.W; x++) if (x !== gap) SPOTS.push({ x, y, key: Math.abs(x - 6.5) + rank * 2.6 });
  });
  SPOTS.sort((a, b) => a.key - b.key || a.y - b.y || a.x - b.x);

  const CITY = [];
  for (let y = R.FIELD + 1; y < R.H; y++) for (let x = 0; x < R.W; x++) if (S.isCity(x, y)) CITY.push({ x, y, key: Math.abs(x - 6.5) + (y - R.FIELD) * 0.6 });
  CITY.sort((a, b) => a.key - b.key || a.y - b.y || a.x - b.x);

  const power34 = (v) => Math.sqrt(v) * Math.sqrt(Math.sqrt(v)); // v^0.75 with exact operations only

  // Total health of the free pack on a given night.
  function threat(n) {
    let hp = 0;
    for (const [type, first, base, per, every] of D.WAVES) {
      if (n < first) continue;
      const m = D.MONSTERS[type];
      hp += Math.floor(base + per * (n - first)) * m.hp * (1 + (m.revive || 0)) / every * (every > 1 ? 1.5 : 1);
    }
    return hp * S.nightHp(n);
  }

  function plan(state, id) {
    const s = JSON.parse(JSON.stringify(state)), p = s.players[id], style = STYLES[p.ai], out = [];
    const act = (type, args) => {
      const c = { tick: state.tick, player: id, type, args: args || {} };
      if (S.apply(s, c)) return false;
      out.push(c);
      return true;
    };
    const rivals = s.players.filter((o) => o.alive && o.id !== id);
    if (!rivals.length) return out;
    const n = s.night;

    // Choose a victim: a Wonder in progress first, then the weakest city.
    const worth = (o) => o.towers.reduce((a, t) => a + t.spent, 0);
    const score = (o) => (o.wonder.pending ? -900 : 0) - o.wonder.stage * 300 + o.hp + worth(o) / 25 + ((o.id - id + s.players.length) % s.players.length) * 4;
    const foe = rivals.slice().sort((a, b) => score(a) - score(b))[0];
    act("target", { p: foe.id });

    for (const b of p.buildings.slice()) if (b.broken) act("repair", { id: b.id });

    // --- must-haves ---
    const build = (type) => { const c = CITY.find((q) => !p.buildings.some((b) => b.x === q.x && b.y === q.y)); return c ? act("build", { b: type, x: c.x, y: c.y }) : false; };
    const goal = (type, level) => {
      const b = p.buildings.find((o) => o.type === type);
      if (!b) return build(type);
      return b.level < level && !b.broken && act("level", { id: b.id });
    };

    // --- defense ---
    const hurtLast = p.report ? p.report.lost : 0;
    const need = (power34(threat(n)) * TUNE.guard + 60) * style.guard * (1 + Math.min(1, hurtLast / 12));
    const spentOn = (t) => p.towers.reduce((a, o) => a + (o.type === t ? o.spent : 0), 0);
    const ws = () => S.levelOf(p, "workshop");
    function defend() {
      const types = Object.keys(SHARE).filter((t) => ws() >= D.TOWERS[t].ws);
      types.sort((a, b) => spentOn(a) / SHARE[a] - spentOn(b) / SHARE[b]);
      const up = ws() > 0 && p.towers.length >= Math.min(48, 9 + n * 2);
      if (up) {
        const list = p.towers.filter((t) => t.tier <= ws() && t.tier < 3)
          .sort((a, b) => spentOn(a.type) / SHARE[a.type] - spentOn(b.type) / SHARE[b.type] || a.tier - b.tier || a.id - b.id);
        for (const t of list.slice(0, 4)) if (act("tier", { id: t.id })) return true;
      }
      for (const t of types.slice(0, 2)) {
        if (p.gold < D.TOWERS[t].cost) continue;
        for (const q of SPOTS) {
          if (p.towers.some((o) => o.x === q.x && o.y === q.y)) continue;
          if (act("place", { t, x: q.x, y: q.y })) return true;
        }
      }
      return false;
    }
    if (n >= 5) goal("workshop", 1);
    if (n >= 8) goal("workshop", 2);
    // Until it has been hurt, a city keeps part of its gold back so that it can grow.
    const w = S.wonderCost(p), income = S.forecast(s, p).gold;
    // Saving starts once the stage is within reach, or when the game has gone long.
    const dream = w && n >= style.wonder && !p.wonder.pending && (w.gold < income * TUNE.reach || n >= style.wonder + 6);
    if (dream) act("wonder");
    const reserve = dream && !p.wonder.pending ? w.gold : 0, saving = reserve > 0;
    const floor = hurtLast > 3 && !saving ? 0 : p.gold * (saving ? (hurtLast > 12 ? 0.3 : TUNE.save) : n < 4 ? 0.6 : 0.5);
    for (let i = 0; i < 60 && worth(p) < need && p.gold > floor; i++) if (!defend()) break;

    // --- savings, army and economy share what is left ---
    if (n >= style.lair) goal("lair", 1);
    if (n >= style.lair + 3) goal("lair", 2);
    if (n >= style.lair + 7) goal("lair", 3);

    let army = p.gold * style.army * (saving ? 0.4 : 1) * (foe.wonder.stage + (foe.wonder.pending ? 1 : 0) > 0 ? 1.6 : 1);
    army = Math.min(army, p.gold);
    const lair = S.levelOf(p, "lair");
    let parched = false; // the army was limited by water, not gold
    if (lair) {
      // Rate each monster by the armor match-up against the victim's towers.
      const rate = (m) => {
        const d = D.MONSTERS[m];
        let sum = 1, hit = 1;
        for (const t of foe.towers) {
          const q = D.TOWERS[t.type];
          sum += t.spent;
          if (!d.fly || q.air) hit += t.spent * D.ARMOR[q.type][d.armor];
        }
        return d.hp * (1 + (d.revive || 0)) * (0.6 + d.speed * 0.4) * (0.5 + d.leak / d.cost * 6) / d.cost * sum / (hit + sum * 0.15);
      };
      const menu = Object.keys(D.MONSTERS).filter((m) => D.MONSTERS[m].lair <= lair).sort((a, b) => rate(b) - rate(a)).slice(0, 2);
      menu.forEach((m, i) => {
        const d = D.MONSTERS[m], money = i === 0 ? army * 0.65 : army;
        const k = Math.min(Math.floor(money / d.cost), Math.floor(p.water * 0.7 / d.water), R.QUEUE_CAP[lair] - S.queued(p));
        if (Math.floor(p.water * 0.7 / d.water) < Math.min(20, Math.floor(money / d.cost))) parched = true;
        if (k > 0 && act("queue", { m, n: k })) army -= k * d.cost;
      });
    }

    // Best payback first. Water is bought when the coming population would run dry.
    for (let i = 0; i < 40; i++) {
      const f = S.forecast(s, p), r = S.realm(p), k = p.ai ? R.AI_INCOME[s.opts.difficulty] : 1;
      const count = (t) => p.buildings.filter((b) => b.type === t).length;
      const thirsty = f.waterIn < f.housing * R.THIRST * r.thirst + (n >= style.wonder - 3 ? 40 : 6) + (lair ? 5 * style.army * n : 0) + (parched ? 20 : 0);
      const options = [];
      const consider = (type, lvl, cost, b) => {
        const d = D.BUILDINGS[type], delta = (a) => a[lvl] - (lvl ? a[lvl - 1] : 0);
        let gain = 0;
        if (d.housing) gain = thirsty ? 0 : delta(d.housing) * R.TAX * r.tax * k * 0.85;
        else if (type === "well") gain = thirsty ? delta(d.water) * 3.2 : 0;
        else if (d.gold) gain = (delta(d.gold) * r.bazaar + delta(d.tax) * p.pop * R.TAX) * k;
        else if (d.essence) gain = delta(d.essence) * (count("observatory") > 3 ? 2 : 4.5);
        else if (type === "cistern") gain = (w && f.store < w.water * 1.1 && n >= style.wonder - 2) || (parched && f.store < 150 + 25 * n) ? 999 : 0;
        if (gain > 0) options.push({ type, b, cost, pay: cost / gain });
      };
      for (const t of ["house", "well", "bazaar", "observatory", "cistern"]) {
        if (p.buildings.length < CITY.length) consider(t, 0, S.buildCost(p, t), null);
        for (const b of p.buildings) if (b.type === t && b.level < 3 && !b.broken) consider(t, b.level, S.upgradeCost(p, b), b);
      }
      options.sort((a, b) => a.pay - b.pay);
      const best = options.find((o) => o.pay <= (saving ? 1.5 : style.payback));
      if (!best || p.gold < best.cost) break;
      if (!(best.b ? act("level", { id: best.b.id }) : build(best.type))) break;
    }

    // Spare gold beyond the savings goal strengthens the walls.
    for (let i = 0; i < 40 && p.gold > reserve + 60 + 20 * n; i++) if (!defend()) break;

    // --- essence ---
    const hold = w && n >= style.wonder ? w.essence : 0;
    for (let i = 0; i < 12; i++) {
      let best = null, top = 0;
      for (const key in D.NODES) {
        const node = D.NODES[key];
        if (p.essence - hold < node.cost || S.check(s, { player: id, type: "skill", args: { id: key } })) continue;
        const kind = key[0] === "t" ? "tow" : key[0] === "m" ? "mon" : key.slice(0, 3) === "def" ? "def" : "city";
        let v = style.essence[kind];
        const name = node.tree.slice(2);
        if (kind === "tow") v *= spentOn(name) / (worth(p) + 1) * 4;
        if (kind === "mon") v *= (p.queue[name] || 0) > 0 ? 1.2 : 0.1;
        if (kind !== "tow" && kind !== "mon") v *= 0.8;
        v = v / (node.cost + 12) * (1 + ((s.seed + id * 7 + key.length * 3) % 5) * 0.04);
        if (v > top) { top = v; best = key; }
      }
      if (!best || !act("skill", { id: best })) break;
    }
    return out;
  }

  // Commands for every AI city this tick. Each city plans once, early in the day.
  function commands(s) {
    if (s.phase !== "day" || s.over) return [];
    const i = R.DAY - s.left - 2;
    const p = s.players[i];
    return p && p.alive && p.ai ? plan(s, i) : [];
  }

  DTD.ai = { STYLES, TUNE, plan, commands, threat };
})(typeof globalThis !== "undefined" ? globalThis : this);
