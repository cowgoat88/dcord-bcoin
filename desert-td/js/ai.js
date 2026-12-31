// Rival cities. plan() works on a private copy of the state and returns ordinary commands,
// so an AI can do nothing a person could not do.
(function (root) {
  "use strict";
  const DTD = root.DTD;
  const D = DTD.data, S = DTD.sim, P = DTD.path, R = D.RULES, FROM = D.UNLOCK;

  // guard: defense against the expected threat. army: share of income put into attacks.
  // pulse: nights between attacks; the gold is held back until then. wonder: first night on which
  // it saves for the Wonder. payback: longest acceptable payback for buildings, in days.
  const STYLES = {
    raider: { label: "Raider", guard: 1.05, army: 0.16, pulse: 2, lair: 4, wonder: 20, payback: 9 },
    builder: { label: "Builder", guard: 1.1, army: 0.18, pulse: 3, lair: 7, wonder: 12, payback: 9 },
    turtle: { label: "Turtle", guard: 1.1, army: 0.28, pulse: 3, lair: 5, wonder: 13, payback: 8 }
  };

  // Tower strength wanted = guard * (expected monster health) ^ 0.75. A maze gets more out of each
  // further tower, so the need grows slower than the threat. save: share of gold kept for the Wonder.
  // raid: monster health expected per point of income of each rival that owns a lair.
  // reach: saving starts once a stage costs less than this many days of income.
  const TUNE = { guard: 1.1, save: 0.8, reach: 3.5, skill: 0.2, maze: 4, raid: 4 };
  const SHARE = { ballista: 0.26, mortar: 0.26, obelisk: 0.1, nest: 0.14, mirror: 0.14, spire: 0.26 };

  // Serpentine walls, one row at a time, each from the middle outward. The gaps alternate sides.
  const SPOTS = [];
  [6, 8, 4, 10, 2, 12].forEach((y, rank) => {
    const gap = (y / 2) % 2 ? 0 : R.W - 1;
    for (let x = 0; x < R.W; x++) if (x !== gap) SPOTS.push({ x, y, key: Math.abs(x - 6.5) + rank * 20 });
  });
  const byKey = (k) => (a, b) => a[k] - b[k] || a.y - b.y || a.x - b.x;
  SPOTS.sort(byKey("key"));

  const CITY = [];
  for (let y = R.FIELD + 1; y < R.H; y++) for (let x = 0; x < R.W; x++) if (S.isCity(x, y)) CITY.push({ x, y, key: Math.abs(x - 6.5) + (y - R.FIELD) * 0.6 });
  CITY.sort(byKey("key"));

  const power34 = (v) => Math.sqrt(v) * Math.sqrt(Math.sqrt(v)); // v^0.75 with exact operations only

  // Total health of the free pack on a given night.
  function threat(n) {
    let hp = 0;
    for (const [type, first, base, per, every] of D.WAVES) {
      if (n < first) continue;
      const m = D.MONSTERS[type];
      hp += Math.floor(base + per * (n - first)) * m.hp / 10 * (1 + (m.revive || 0)) / every * (every > 1 ? 1.5 : 1);
    }
    return hp * S.nightHp(n);
  }

  const worth = (p) => p.towers.reduce((a, t) => a + (t.wall ? 0 : t.spent), 0);

  function plan(state, id) {
    const s = JSON.parse(JSON.stringify(state)), p = s.players[id], style = STYLES[p.ai], out = [];
    const act = (type, args) => {
      const c = { tick: state.tick, player: id, type, args: args || {} };
      if (S.apply(s, c)) return false;
      out.push(c);
      return true;
    };
    const rivals = S.enemies(s, p), alone = S.survival(s);
    if (!rivals.length && !alone) return out;
    const n = s.night, income = S.forecast(s, p).gold;

    // Choose a victim: a Wonder in progress first, then the weakest city.
    const score = (o) => (o.wonder.pending ? -900 : 0) - o.wonder.stage * 300 + o.hp + worth(o) / 25 + ((o.id - id + s.players.length) % s.players.length) * 4;
    const foe = rivals.slice().sort((a, b) => score(a) - score(b))[0] || null;
    if (foe) act("target", { p: foe.id });

    for (const b of p.buildings.slice()) if (b.broken) act("repair", { id: b.id });

    // Gold held back for the next attack.
    const canSend = foe && n >= style.lair && style.army > 0, beat = n % style.pulse;
    const strike = canSend && !beat;
    const purse = income * style.army * (foe && (foe.wonder.stage || foe.wonder.pending) ? 1.6 : 1);
    let held = canSend ? Math.min(p.gold * 0.8, purse * (beat || style.pulse)) : 0;
    const free = () => p.gold - held;

    const build = (type) => { const c = CITY.find((q) => !p.buildings.some((b) => b.x === q.x && b.y === q.y)); return c ? act("build", { b: type, x: c.x, y: c.y }) : false; };
    const goal = (type, level) => {
      const b = p.buildings.find((o) => o.type === type);
      if (!b) return build(type);
      return b.level < level && !b.broken && act("level", { id: b.id });
    };
    const skills = (tree) => D.TREES[tree].nodes.filter((k) => p.skills[k.id]).length;
    const nextSkill = (tree) => n < FROM.skills ? null : D.TREES[tree].nodes.filter((k) => !p.skills[k.id] && !(k.excl && p.skills[k.excl]) && k.req.every((r) => p.skills[r]))
      .sort((a, b) => a.cost - b.cost || ((s.seed + id + a.id.length) % 2 ? 1 : -1) * (a.id < b.id ? -1 : 1))[0] || null;

    // --- defense: walls, towers, tiers and tower skills compete on value ---
    const hurtLast = p.report ? p.report.lost : 0;
    const raid = rivals.reduce((a, o) => a + (S.levelOf(o, "lair") ? S.forecast(s, o).gold : 0), 0) / Math.max(1, rivals.length) * TUNE.raid * S.nightHp(n);
    const spentOn = (t) => p.towers.reduce((a, o) => a + (o.type === t ? o.spent : 0), 0);
    const strength = () => Object.keys(SHARE).reduce((a, t) => a + spentOn(t) * (1 + TUNE.skill * skills("t." + t)), 0);
    // A Wonder makes every attacker tougher, so a city that means to build one arms for that first.
    const w = S.wonderCost(p), dream = w && !alone && n >= Math.max(FROM.wonder, style.wonder) && !p.wonder.pending && (w.gold < income * TUNE.reach || n >= style.wonder + 6);
    const crowd = alone ? S.pack(s, p).reduce((a, q) => a + q[1], 0) / Math.max(1, S.freePack(n).reduce((a, q) => a + q[1], 0)) : 1;
    const siege = S.grind(s) * (S.lure(p) + (dream ? R.WONDER_LURE : 0));
    const need = (power34((threat(n) * crowd + raid) * siege) * TUNE.guard + 80) * style.guard * (1 + Math.min(1, hurtLast / 12));
    const ws = () => S.levelOf(p, "workshop");
    // Free wall spots, best first: those with the most of the monsters' route in reach.
    function posts(range) {
      const route = P.route(p.flow), r2 = range * range;
      return SPOTS.filter((q) => !p.towers.some((o) => o.x === q.x && o.y === q.y && !o.wall))
        .map((q) => ({ q, v: route.reduce((a, [x, y]) => a + ((x - q.x) * (x - q.x) + (y - q.y) * (y - q.y) <= r2 ? 1 : 0), 0) }))
        .sort((a, b) => b.v - a.v || a.q.key - b.q.key || a.q.x - b.q.x).slice(0, 6).map((o) => o.q);
    }
    function defend() {
      if (!style.noDunes && p.towers.length < Math.min(SPOTS.length, (n + 1) * TUNE.maze) && free() >= D.TOWERS.dune.cost) {
        for (const q of SPOTS) if (!p.towers.some((o) => o.x === q.x && o.y === q.y) && act("place", { t: "dune", x: q.x, y: q.y })) return true;
      }
      const types = Object.keys(SHARE).filter((t) => ws() >= D.TOWERS[t].ws).sort((a, b) => spentOn(a) / SHARE[a] - spentOn(b) / SHARE[b]);
      // A skill lifts every tower of its type, so it is worth a share of what stands.
      let best = null, top = 1;
      for (const t of types) {
        const k = nextSkill("t." + t);
        if (!k || S.skillPrice(p, k) > free()) continue;
        const v = TUNE.skill * spentOn(t) / S.skillPrice(p, k);
        if (v > top) { top = v; best = k; }
      }
      const war = n < FROM.skills ? null : ["def.2a", "def.2b", "def.0a", "def.0b"].map((k) => D.NODES[k]).find((k) => !p.skills[k.id] && k.req.every((q) => p.skills[q]));
      if (!best && war && S.skillPrice(p, war) <= free() && worth(p) * 0.08 > S.skillPrice(p, war)) best = war;
      if (best && act("skill", { id: best.id })) return true;
      if (ws() > 0 && p.towers.filter((t) => !t.wall).length >= 5 + n * 0.8) {
        const list = p.towers.filter((t) => !t.wall && t.tier <= ws() && t.tier < 3)
          .sort((a, b) => spentOn(a.type) / SHARE[a.type] - spentOn(b.type) / SHARE[b.type] || a.tier - b.tier || a.id - b.id);
        for (const t of list.slice(0, 4)) if (S.tierCost(t) <= free() && act("tier", { id: t.id })) return true;
      }
      for (const t of types.slice(0, 2)) {
        if (free() < D.TOWERS[t].cost) continue;
        for (const q of posts(D.TOWERS[t].range)) if (act("place", { t, x: q.x, y: q.y })) return true;
      }
      return false;
    }
    if (n >= 5) goal("workshop", 1);
    if (n >= 8) goal("workshop", 2);
    // Until it has been hurt, a city keeps part of its gold back so that it can grow.
    if (dream) act("wonder");
    const reserve = dream && !p.wonder.pending ? w.gold : 0, saving = reserve > 0;
    const floor = hurtLast > 3 && !saving ? 0 : free() * (saving ? (hurtLast > 12 ? 0.3 : TUNE.save) : n < 4 ? 0.55 : 0.45);
    for (let i = 0; i < 90 && strength() < need && free() > floor; i++) if (!defend()) break;

    // --- army ---
    if (foe) for (const [day, level] of [[0, 1], [3, 2], [6, 3]]) if (n >= style.lair + day) goal("lair", level);
    let parched = false; // the army was limited by water, not gold
    const lair = S.levelOf(p, "lair");
    if (lair && strike) {
      let army = held * (saving ? 0.5 : 1);
      // Rate each monster by the armor match-up against the victim's towers, and by its own skills.
      const rate = (m) => {
        const d = S.monsterStats(p, m);
        let sum = 1, hit = 1;
        for (const t of foe.towers) {
          const q = D.TOWERS[t.type];
          if (t.wall) continue;
          sum += t.spent;
          if (!d.fly || q.air) hit += t.spent * D.ARMOR[q.type][d.armor];
        }
        return d.hp / d.resist * (1 + (d.revive || 0)) * (0.6 + d.speed * 0.4) * (0.5 + d.leak / d.cost * 6) / d.cost * sum / (hit + sum * 0.15);
      };
      const menu = style.only ? [style.only] : Object.keys(D.MONSTERS);
      const list = menu.filter((m) => D.MONSTERS[m].lair <= lair)
        .map((m) => { // what the budget really buys, given lair space and water
          const d = D.MONSTERS[m], k = Math.min(army / d.cost, p.water * 0.8 / d.water, R.QUEUE_CAP[lair]);
          return [m, rate(m) * k * d.cost];
        }).sort((a, b) => b[1] - a[1]).slice(0, 2).map((q) => q[0]);
      if (list.length) { // a skill pays off over the attacks to come
        const k = nextSkill("m." + list[0]);
        if (k && army * 0.6 > S.skillPrice(p, k)) { if (act("skill", { id: k.id })) army -= S.skillPrice(p, k); }
      }
      list.forEach((m, i) => {
        const d = D.MONSTERS[m], money = army;
        let k = Math.min(Math.floor(money / d.cost), Math.floor(p.water * 0.8 / d.water), R.QUEUE_CAP[lair] - S.queued(p));
        if (i === 0 && list.length > 1) k = Math.floor(k * 0.75);
        if (Math.floor(p.water * 0.8 / d.water) < Math.min(20, Math.floor(money / d.cost))) parched = true;
        if (k > 0 && act("queue", { m, n: k })) army -= k * d.cost;
      });
    }

    if (strike) held = 0;

    // --- economy: best payback first. Water is bought when the coming population would run dry ---
    for (let i = 0; i < 40; i++) {
      const f = S.forecast(s, p), r = S.realm(p), k = R.AI_INCOME[s.opts.difficulty];
      const thirsty = f.waterIn < f.housing * R.THIRST * r.thirst + (n >= style.wonder - 3 ? 40 : 6) + (canSend ? 5 * style.army * n : 0) + (parched ? 20 : 0);
      const shallow = (w && f.store < w.water * 1.1 && n >= style.wonder - 2) || (parched && f.store < 150 + 25 * n);
      const options = [];
      const consider = (type, lvl, cost, b) => {
        const d = D.BUILDINGS[type], delta = (a) => a[lvl] - (lvl ? a[lvl - 1] : 0);
        let gain = 0;
        if (d.housing) gain = thirsty ? 0 : delta(d.housing) * R.TAX * r.tax * k * 0.85;
        else if (type === "well") gain = (thirsty ? delta(d.water) * 3.2 : 0) + (shallow ? delta(d.store) : 0);
        else if (d.gold && n >= FROM.bazaar) gain = (delta(d.gold) * r.bazaar + delta(d.tax) * p.pop * R.TAX) * k;
        if (gain > 0) options.push({ type, b, cost, pay: cost / gain });
      };
      for (const t of ["house", "well", "bazaar"]) {
        if (p.buildings.length < CITY.length) consider(t, 0, S.buildCost(p, t), null);
        for (const b of p.buildings) if (b.type === t && b.level < 3 && !b.broken) consider(t, b.level, S.upgradeCost(p, b), b);
      }
      for (const [node, gain] of [["city.0a", f.taxes * 0.1], ["city.0b", f.taxes * 0.15], ["city.4a", f.tribute * 0.15], ["city.4b", p.skills["city.4a"] ? f.trade * 0.25 : 0]]) {
        if (n >= FROM.skills && gain > 0 && !p.skills[node]) options.push({ node, cost: S.skillPrice(p, D.NODES[node]), pay: S.skillPrice(p, D.NODES[node]) / gain });
      }
      options.sort((a, b) => a.pay - b.pay);
      const best = options.find((o) => o.pay <= (saving ? 1.5 : style.payback));
      if (!best || free() < best.cost) break;
      if (!(best.node ? act("skill", { id: best.node }) : best.b ? act("level", { id: best.b.id }) : build(best.type))) break;
    }

    // Spare gold beyond the savings goal strengthens the walls.
    for (let i = 0; i < 60 && free() > reserve + 60 + 20 * n; i++) if (!defend()) break;
    return out;
  }

  // Commands for every AI city this tick. All plan on the same tick, early in the day, so none
  // of them gets to see what another has just done.
  function commands(s) {
    if (s.phase !== "day" || s.over || R.DAY - s.left !== 2) return [];
    return s.players.filter((p) => p.alive && p.ai).flatMap((p) => plan(s, p.id));
  }

  DTD.ai = { STYLES, TUNE, plan, commands, threat, worth };
})(typeof globalThis !== "undefined" ? globalThis : this);
