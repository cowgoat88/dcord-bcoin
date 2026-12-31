// The whole game as data: create() makes a state, step(state, commands) advances it one tick.
// Nothing else may change state. No clock, DOM, Math.random, trigonometry or Math.pow in here,
// so the same seed and the same commands give the same result on every machine.
// Gold, water, health and damage are always whole numbers.
(function (root) {
  "use strict";
  const DTD = root.DTD;
  const D = DTD.data, P = DTD.path, R = D.RULES, TPS = D.TPS;
  const { W, H, FIELD, GATES } = R;

  // ---- helpers -----------------------------------------------------------
  function rand(s) { // mulberry32; the generator's memory is part of the state
    s.rng = (s.rng + 0x6D2B79F5) | 0;
    let t = s.rng;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  const applyFx = (st, fx) => {
    for (const [k, op, v] of fx) st[k] = op === "mul" ? st[k] * v : op === "add" ? st[k] + v : v;
  };

  // Derived stats are cached outside the state and dropped whenever a skill is bought.
  const cache = new WeakMap();
  function cached(p, key, make) {
    let c = cache.get(p);
    if (!c) cache.set(p, c = {});
    return c[key] || (c[key] = make());
  }
  function fold(p, tree, st) {
    for (const n of D.TREES[tree].nodes) if (p.skills[n.id]) applyFx(st, n.fx);
    return st;
  }

  function realm(p) {
    return cached(p, "realm", () => fold(p, "city", fold(p, "def", {
      cityHp: R.CITY_HP, regen: R.REGEN, towerDmg: 1, towerRange: 0, sell: R.SELL, bounty: 1, burnDawn: 1,
      tax: 1, water: 1, thirst: 1, buildCost: 1, wonderCost: 1, skillCost: 1, tribute: 1, bazaar: 1
    })));
  }
  function towerStats(p, type, tier) {
    return cached(p, type + tier, () => {
      const s = fold(p, "t." + type, Object.assign({ multi: 1 }, D.TOWERS[type])), r = realm(p);
      s.dmg *= R.TIER_DMG[tier - 1] * r.towerDmg;
      s.dmg = Math.round(s.dmg);
      if (s.poison) s.poison = Math.round(s.poison * R.TIER_DMG[tier - 1] * r.towerDmg);
      if (s.slow) s.slow += 0.05 * (tier - 1);
      s.range += R.TIER_RANGE[tier - 1] + r.towerRange;
      s.cd = Math.max(2, Math.round(s.cd));
      return s;
    });
  }
  function monsterStats(p, type) {
    return cached(p, "m." + type, () => fold(p, "m." + type, Object.assign({ resist: 1 }, D.MONSTERS[type])));
  }
  const nightHp = (n) => 1 + R.HP_GROWTH * (n - 1) + R.HP_CURVE * (n - 1) * (n - 1);

  // ---- costs and economy -------------------------------------------------
  function levelOf(p, type) {
    let l = 0;
    for (const b of p.buildings) if (b.type === type && !b.broken && b.level > l) l = b.level;
    return l;
  }
  function buildCost(p, type) {
    let c = D.BUILDINGS[type].cost[0] * realm(p).buildCost;
    for (const b of p.buildings) if (b.type === type) c *= R.COST_STEP;
    return Math.round(c);
  }
  function upgradeCost(p, b) {
    const c = D.BUILDINGS[b.type].cost[b.level];
    return c ? Math.round(c * realm(p).buildCost) : 0;
  }
  const tierCost = (t) => t.tier < 3 ? Math.round(D.TOWERS[t.type].cost * R.TIER_COST[t.tier]) : 0;
  const repairCost = (b) => Math.round(b.spent * R.REPAIR);
  const sellValue = (p, t) => Math.round(t.spent * realm(p).sell);
  // How much tougher monsters are when they march on this city.
  // In survival, health compounds, so that every defense breaks in the end.
  function grind(s) {
    let k = 1;
    if (survival(s)) for (let i = 1; i < s.night; i++) k *= R.SURVIVAL.hp;
    return k;
  }
  const lure = (p) => 1 + R.WONDER_LURE * (p.wonder.stage + (p.wonder.pending ? 1 : 0));
  function wonderCost(p) {
    const w = D.WONDER[p.wonder.stage], m = realm(p).wonderCost;
    return w ? { name: w.name, gold: Math.round(w.gold * m), water: Math.round(w.water * m) } : null;
  }
  const skillPrice = (p, n) => Math.round(n.cost * realm(p).skillCost);
  const tributeOf = (p, raw) => Math.round(raw * R.TRIBUTE_SOFT / (R.TRIBUTE_SOFT + raw) * realm(p).tribute);
  // Everything put into the city itself: towers, buildings, skills and the Wonder.
  const value = (p) => { const x = p.stats.spent; return x.towers + x.city + x.skills + x.wonder; };

  // ---- sides -------------------------------------------------------------
  const enemies = (s, p) => s.players.filter((o) => o.alive && o.team !== p.team);
  const allies = (s, p) => s.players.filter((o) => o !== p && o.team === p.team);
  const survival = (s) => s.opts.mode === "survival";

  // What the next morning brings. The UI shows it; startDay pays it.
  function forecast(s, p) {
    const r = realm(p);
    let housing = 0, homes = 0, water = R.BASE_WATER, store = R.BASE_STORE, trade = 0, tax = 1;
    for (const b of p.buildings) {
      const d = D.BUILDINGS[b.type], i = b.level - 1;
      if (d.housing) homes += d.housing[i]; // people stay with a wrecked house but earn nothing
      if (b.broken) continue;
      if (d.housing) housing += d.housing[i];
      if (d.water) water += d.water[i];
      if (d.store) store += d.store[i];
      if (d.gold) { trade += d.gold[i] * r.bazaar; tax += d.tax[i]; }
    }
    water = Math.round(water * r.water); trade = Math.round(trade);
    const drink = Math.round(p.pop * R.THIRST * r.thirst), dry = p.water + water < drink;
    tax = Math.min(tax, 1 + R.MARKET_CAP);
    const taxes = Math.round(Math.min(p.pop, housing) * R.TAX * tax * r.tax * (dry ? 0.5 : 1));
    const tribute = tributeOf(p, p.tribute);
    let gold = R.BASE_INCOME + taxes + trade + tribute;
    if (p.ai && !p.sub) gold = Math.round(gold * R.AI_INCOME[s.opts.difficulty]); // sub: an AI standing in for a person
    return { housing, homes, store, waterIn: water, drink, dry, taxes, trade, tribute, gold };
  }

  // lost: city health lost. worst: the most lost in a night it lived through. dmg: by tower type. killsBy, sentBy: by monster.
  // earned and spent add up: start gold + all earned - all spent = gold in hand.
  // hist: one [city value, health, income] for every morning.
  const newStats = () => ({
    kills: 0, sent: 0, leaked: 0, lastLeak: 0, lost: 0, worst: 0, dealt: 0, maze: 0, dmg: {}, killsBy: {}, sentBy: {},
    earned: { city: 0, tribute: 0, kills: 0, gifts: 0 }, spent: { towers: 0, city: 0, monsters: 0, skills: 0, wonder: 0, gifts: 0 }, hist: []
  });
  const pay = (p, what, n) => { p.gold -= n; p.stats.spent[what] += n; };
  const earn = (p, what, n) => { p.gold += n; p.stats.earned[what] += n; };
  const count = (o, k, n) => { o[k] = (o[k] || 0) + n; };

  // ---- setup -------------------------------------------------------------
  function create(opts) {
    const s = {
      v: 3, seed: opts.seed | 0, rng: opts.seed | 0, tick: 0, phase: "day", left: R.DAY, night: 1, nextId: 1,
      opts: { difficulty: opts.difficulty || "normal", guided: !!opts.guided, mode: opts.mode || "versus" }, over: null, players: [], ev: []
    };
    opts.players.forEach((o, id) => s.players.push({
      id, name: o.name, team: Number.isInteger(o.team) ? o.team : id, ai: o.ai || null, sub: false, alive: true, ready: false,
      gold: R.START.gold, water: R.START.water, pop: 0, tribute: 0,
      hp: R.CITY_HP, hpNight: R.CITY_HP, breaks: 0, target: -1, diedOn: 0,
      towers: [], buildings: [], skills: {}, queue: {}, spawn: [], spawnGap: R.SPAWN_GAP, spawnCd: 0,
      monsters: [], flow: P.field([]), wonder: { stage: 0, pending: false, paid: 0 },
      stats: newStats(), report: null
    }));
    if (survival(s)) for (const p of s.players) p.team = 0;
    for (const p of s.players) {
      const foe = s.players.map((o, i) => s.players[(p.id + 1 + i) % s.players.length]).find((o) => o.team !== p.team);
      p.target = foe ? foe.id : -1;
    }
    return s;
  }

  // ---- commands ----------------------------------------------------------
  // Each handler returns a refusal text, or null. With dry = true it only checks.
  const isCity = (x, y) => y > FIELD && y < H && x >= 0 && x < W && !GATES.includes(x);
  const int = Number.isInteger;
  const own = (o, k) => typeof k === "string" && Object.prototype.hasOwnProperty.call(o, k);
  const byId = (list, id) => list.find((o) => o.id === id);
  const queued = (p) => { let n = 0; for (const k in p.queue) n += p.queue[k]; return n; };

  const CMD = {
    place(s, p, a, dry) {
      if (!own(D.TOWERS, a.t)) return "Unknown tower";
      const d = D.TOWERS[a.t];
      if (s.phase !== "day") return "Towers can only be placed by day";
      if (levelOf(p, "workshop") < d.ws) return "Needs Workshop level " + d.ws;
      if (!int(a.x) || !int(a.y) || a.x < 0 || a.x >= W || a.y < 0 || a.y >= FIELD) return "Towers go on open desert";
      if (P.isReserved(a.x, a.y)) return "Keep the gate clear";
      // A tower may stand on a dune; the price of the dune counts toward it.
      const old = p.towers.find((t) => t.x === a.x && t.y === a.y);
      if (old && (!old.wall || d.wall)) return "Tile is taken";
      const cost = d.cost - (old ? old.spent : 0);
      if (p.gold < cost) return "Not enough gold";
      const flow = old ? p.flow : P.field(p.towers, a);
      if (!P.open(flow)) return "That would block the only path";
      if (dry) return null;
      pay(p, "towers", cost);
      if (old) p.towers = p.towers.filter((t) => t !== old);
      p.towers.push({ id: s.nextId++, type: a.t, wall: !!d.wall, x: a.x, y: a.y, tier: 1, spent: d.cost, cd: 0, off: 0, aim: 0, heat: 0 });
      p.flow = flow;
      return null;
    },
    sell(s, p, a, dry) {
      const t = byId(p.towers, a.id);
      if (!t) return "No such tower";
      if (s.phase !== "day") return "Towers can only be sold by day";
      if (dry) return null;
      pay(p, "towers", -sellValue(p, t));
      p.towers = p.towers.filter((o) => o !== t);
      p.flow = P.field(p.towers);
      return null;
    },
    tier(s, p, a, dry) {
      const t = byId(p.towers, a.id);
      if (!t) return "No such tower";
      if (t.wall) return "Build a tower on it instead";
      if (t.tier >= 3) return "Already at the top tier";
      if (levelOf(p, "workshop") < t.tier) return "Needs Workshop level " + t.tier;
      const c = tierCost(t);
      if (p.gold < c) return "Not enough gold";
      if (dry) return null;
      pay(p, "towers", c); t.spent += c; t.tier++;
      return null;
    },
    build(s, p, a, dry) {
      if (!own(D.BUILDINGS, a.b)) return "Unknown building";
      const d = D.BUILDINGS[a.b];
      if (s.phase !== "day") return "Builders only work by day";
      if (!int(a.x) || !int(a.y) || !isCity(a.x, a.y)) return "Buildings go inside the city walls";
      if (p.buildings.some((b) => b.x === a.x && b.y === a.y)) return "Tile is taken";
      if (a.b === "lair" && survival(s)) return "There is nobody to attack";
      if (d.max && p.buildings.filter((b) => b.type === a.b).length >= d.max) return "Only one allowed";
      const c = buildCost(p, a.b);
      if (p.gold < c) return "Not enough gold";
      if (dry) return null;
      pay(p, "city", c);
      p.buildings.push({ id: s.nextId++, type: a.b, x: a.x, y: a.y, level: 1, broken: false, spent: c });
      return null;
    },
    level(s, p, a, dry) {
      const b = byId(p.buildings, a.id);
      if (!b) return "No such building";
      if (s.phase !== "day") return "Builders only work by day";
      if (b.broken) return "Repair it first";
      const c = upgradeCost(p, b);
      if (!c) return "Already at the top level";
      if (p.gold < c) return "Not enough gold";
      if (dry) return null;
      pay(p, "city", c); b.spent += c; b.level++;
      return null;
    },
    raze(s, p, a, dry) {
      const b = byId(p.buildings, a.id);
      if (!b) return "No such building";
      if (s.phase !== "day") return "Builders only work by day";
      if (dry) return null;
      pay(p, "city", b.broken ? 0 : -Math.round(b.spent * R.RAZE));
      p.buildings = p.buildings.filter((o) => o !== b);
      return null;
    },
    repair(s, p, a, dry) {
      const b = byId(p.buildings, a.id);
      if (!b || !b.broken) return "Nothing to repair";
      if (s.phase !== "day") return "Builders only work by day";
      if (p.gold < repairCost(b)) return "Not enough gold";
      if (dry) return null;
      pay(p, "city", repairCost(b)); b.broken = false;
      return null;
    },
    queue(s, p, a, dry) { // negative n takes monsters back at full price
      if (!own(D.MONSTERS, a.m)) return "Unknown monster";
      const d = D.MONSTERS[a.m], have = p.queue[a.m] || 0, lair = levelOf(p, "lair");
      if (s.phase !== "day") return "The army is chosen by day";
      if (!int(a.n) || a.n === 0) return "Bad amount";
      if (a.n < 0) {
        if (have + a.n < 0) return "None queued";
      } else {
        if (lair < d.lair) return "Needs Monster lair level " + d.lair;
        if (queued(p) + a.n > R.QUEUE_CAP[lair]) return "The lair is full";
        if (p.gold < d.cost * a.n) return "Not enough gold";
        if (p.water < d.water * a.n) return "Not enough water";
      }
      if (dry) return null;
      pay(p, "monsters", d.cost * a.n); p.water -= d.water * a.n;
      p.queue[a.m] = have + a.n;
      return null;
    },
    target(s, p, a, dry) {
      const q = int(a.p) ? s.players[a.p] : null;
      if (!q || q.team === p.team || !q.alive) return "Pick a living rival";
      if (dry) return null;
      p.target = q.id;
      return null;
    },
    skill(s, p, a, dry) {
      if (!own(D.NODES, a.id)) return "Unknown skill";
      const n = D.NODES[a.id];
      if (p.skills[n.id]) return "Already learned";
      if (n.excl && p.skills[n.excl]) return "Locked by your other choice";
      if (n.req.some((r) => !p.skills[r])) return "Learn the skill before it first";
      const c = skillPrice(p, n);
      if (p.gold < c) return "Not enough gold";
      if (dry) return null;
      const before = realm(p).cityHp;
      pay(p, "skills", c); p.skills[n.id] = 1;
      cache.delete(p);
      p.hp += realm(p).cityHp - before;
      return null;
    },
    wonder(s, p, a, dry) {
      const c = wonderCost(p);
      if (s.phase !== "day") return "Builders only work by day";
      if (survival(s)) return "There is no Wonder in survival";
      if (!c) return "The Wonder is finished";
      if (p.wonder.pending) return "This stage must survive the night first";
      if (p.gold < c.gold) return "Not enough gold";
      if (p.water < c.water) return "Not enough water";
      if (dry) return null;
      pay(p, "wonder", c.gold); p.water -= c.water;
      p.wonder.pending = true; p.wonder.paid = c.gold;
      s.ev.push({ k: "news", text: p.name + " began the Wonder: " + c.name });
      return null;
    },
    ready(s, p, a, dry) {
      if (s.phase !== "day") return "It is already night";
      if (!dry) p.ready = a.on !== false;
      return null;
    },
    gift(s, p, a, dry) {
      const q = int(a.p) ? s.players[a.p] : null;
      if (!q || q === p || q.team !== p.team || !q.alive) return "Pick a living teammate";
      if (s.phase !== "day") return "Gold travels by day";
      if (!int(a.n) || a.n <= 0) return "Bad amount";
      if (p.gold < a.n) return "Not enough gold";
      if (dry) return null;
      pay(p, "gifts", a.n); earn(q, "gifts", a.n);
      s.ev.push({ k: "gift", p: q.id, from: p.id, n: a.n });
      return null;
    },
    // Only the server sends the next two; it never accepts them from a person.
    control(s, p, a, dry) { // an AI stands in for a person who left, or hands the city back
      if (a.ai !== null && a.ai !== "turtle") return "Bad command";
      if (!dry) { p.ai = a.ai; p.sub = !!a.ai; }
      return null;
    },
    orders(s, p, a, dry) { // reveals an attack that was planned in secret and already checked
      if (dry) return null;
      for (const m in a.q) { const d = D.MONSTERS[m], n = a.q[m]; pay(p, "monsters", d.cost * n); p.water -= d.water * n; p.queue[m] = n; }
      p.target = a.target;
      return null;
    }
  };

  function run(s, c, dry) {
    const p = c && int(c.player) ? s.players[c.player] : null;
    if (!p || !own(CMD, c.type)) return "Bad command";
    if (s.over || !p.alive) return "This city has fallen";
    return CMD[c.type](s, p, c.args || {}, dry);
  }
  const check = (s, c) => run(s, c, true);
  const apply = (s, c) => run(s, c, false); // for planning on a copy; the real game goes through step()

  // ---- phases ------------------------------------------------------------
  // The monsters every city faces for free on night n, as [type, count].
  const freePack = (n) => D.WAVES.map(([type, first, base, per, every]) => [type, n < first || (n - first) % every ? 0 : Math.floor(base + per * (n - first))]);
  // What actually marches on city p tonight, before rivals add their own.
  function pack(s, p) {
    const n = s.night;
    if (!survival(s)) return freePack(n);
    const v = R.SURVIVAL, alive = s.players.filter((o) => o.alive).length || 1;
    const k = (1 + v.more * (n - 1)) * (1 + v.share * (s.players.length - alive) / alive);
    return freePack(n).map(([type, c]) => [type, type === "sandworm" ? (n % v.boss ? 0 : Math.ceil(n / 10 * k)) : Math.round(c * k)]);
  }

  function startNight(s) {
    const alive = s.players.filter((p) => p.alive);
    s.phase = "night"; s.left = R.NIGHT;
    for (const p of alive) { p.spawn = []; p.breaks = 0; p.hpNight = p.hp; p.ready = false; p.stats.lastLeak = 0; p.stats.maze = Math.max(p.stats.maze, P.route(p.flow).length); }
    for (const p of alive) {
      const others = enemies(s, p);
      let turn = s.night;
      for (const [type, n] of pack(s, p)) {
        for (let i = 0; i < n; i++) p.spawn.push([type, others.length ? others[turn++ % others.length].id : -1]);
      }
    }
    for (const p of alive) {
      let foe = s.players[p.target];
      if (!foe || !foe.alive) foe = enemies(s, p)[0];
      if (!foe) continue;
      p.target = foe.id;
      for (const type in D.MONSTERS) { // fixed order, whatever order they were chosen in
        const n = p.queue[type];
        if (!n) continue;
        const m = monsterStats(p, type), total = n + (m.bonus ? Math.floor(n / m.bonus) : 0);
        for (let i = 0; i < total; i++) foe.spawn.push([type, p.id]);
        p.tribute += Math.round(D.MONSTERS[type].cost * n * R.TRIBUTE_RATE);
        p.stats.sent += total; count(p.stats.sentBy, type, total);
      }
      p.queue = {};
    }
    for (const p of alive) {
      const a = p.spawn;
      for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(rand(s) * (i + 1)), t = a[i];
        a[i] = a[j]; a[j] = t;
      }
      p.spawnGap = Math.max(2, Math.min(R.SPAWN_GAP, Math.floor(R.SPAWN_WINDOW / Math.max(1, a.length))));
      p.spawnCd = 0;
    }
    s.ev.push({ k: "phase", phase: "night" });
  }

  function startDay(s) {
    s.phase = "day"; s.left = R.DAY; s.night++;
    for (const p of s.players) {
      if (!p.alive) continue;
      const r = realm(p);
      if (p.wonder.pending) {
        p.wonder.pending = false;
        if (p.hpNight - p.hp >= R.WONDER_CRACK) {
          pay(p, "wonder", -Math.round(p.wonder.paid / 2));
          s.ev.push({ k: "news", text: p.name + "'s Wonder stage was ruined in the night" });
        } else {
          p.wonder.stage++;
          s.ev.push({ k: "news", text: p.name + " finished Wonder stage " + p.wonder.stage + " of 3" });
        }
      }
      p.stats.worst = Math.max(p.stats.worst, p.stats.lastLeak);
      const f = forecast(s, p);
      const tribute = Math.min(f.gold, f.tribute);
      earn(p, "tribute", tribute); earn(p, "city", f.gold - tribute);
      p.water = Math.max(0, Math.min(f.store, p.water + f.waterIn - f.drink));
      if (f.dry) p.pop = Math.floor(p.pop * 0.85);
      else p.pop = Math.min(f.homes, p.pop + Math.ceil(f.housing * R.GROWTH));
      p.hp = Math.min(r.cityHp, p.hp + r.regen);
      p.report = { gold: f.gold, water: f.waterIn - f.drink, dry: f.dry, lost: p.stats.lastLeak };
      p.stats.hist.push([value(p), p.hp, f.gold]);
      for (const t of p.towers) { t.off = 0; t.heat = 0; t.aim = 0; t.cd = 0; }
    }
    const done = s.players.filter((p) => p.alive && p.wonder.stage >= D.WONDER.length).sort((a, b) => b.hp - a.hp || a.id - b.id);
    if (done.length) finish(s, done[0], "wonder");
    s.ev.push({ k: "phase", phase: "day" });
  }

  function finish(s, p, how) {
    if (s.over) return;
    s.over = { winner: p ? p.id : -1, team: p ? p.team : -1, how, night: s.night };
    s.ev.push({ k: "over" });
  }

  // ---- combat ------------------------------------------------------------
  function spawnOne(s, p, type, from) {
    const m = from < 0 ? D.MONSTERS[type] : monsterStats(s.players[from], type), hp = Math.round(m.hp * nightHp(s.night) * lure(p) * grind(s));
    const x = m.fly ? Math.floor(rand(s) * W) : GATES[Math.floor(rand(s) * GATES.length)];
    p.monsters.push({
      id: s.nextId++, type, from, hp, max: hp, x, y: -1, tx: x, ty: 0, dx: 0, dy: 1, d: 99,
      spd: m.speed / TPS, armor: m.armor, res: m.resist || 1, leak: m.leak, fly: !!m.fly, noSlow: !!m.noSlow,
      rev: m.revive || 0, blink: m.blink || 0, scd: m.blink ? Math.round(m.blinkCd) : m.stunR ? m.stunCd : 0,
      slow: 0, slowT: 0, stun: 0, vuln: 1, ps: 0, pd: 0, pt: 0, pslow: 0, psp: 0, bd: 0, bt: 0, dead: false
    });
  }

  // by: the tower type that gets the credit.
  function hurt(s, p, m, amount, type, st, by) {
    if (m.dead) return;
    let k = type ? D.ARMOR[type][m.armor] : 1;
    if (st && st.trueDmg && k < 1) k = 1;
    const had = m.hp;
    m.hp = Math.max(0, had - Math.max(1, Math.round(amount * k * m.res * (m.slowT > 0 ? m.vuln : 1))));
    if (st && st.execute && m.type !== "sandworm" && m.hp < m.max * st.execute) m.hp = 0;
    if (by) count(p.stats.dmg, by, had - m.hp);
    if (m.hp > 0) return;
    if (m.rev > 0) {
      m.hp = Math.round(m.max * m.rev); m.rev = 0; m.ps = 0; m.pt = 0; m.bt = 0;
      s.ev.push({ k: "rise", p: p.id, x: m.x, y: m.y });
      return;
    }
    m.dead = true;
    const r = realm(p);
    earn(p, "kills", Math.round(D.MONSTERS[m.type].cost * R.BOUNTY * r.bounty));
    p.stats.kills++; count(p.stats.killsBy, m.type, 1);
    s.ev.push({ k: "die", p: p.id, x: m.x, y: m.y, type: m.type });
    if (m.ps && m.psp) {
      for (const o of p.monsters) {
        if (o.dead || o.fly || (o.x - m.x) * (o.x - m.x) + (o.y - m.y) * (o.y - m.y) > 2.25) continue;
        o.ps = Math.max(o.ps, m.ps); o.pd = Math.max(o.pd, m.pd); o.pt = Math.max(o.pt, 60); o.psp = 1;
      }
    }
  }

  const stunIt = (s, m, t) => { if (s.phase === "night" && m.type !== "sandworm") m.stun = Math.max(m.stun, t); };

  // The n reachable monsters closest to the gate.
  function pick(p, t, st, n) {
    const r2 = st.range * st.range, best = [];
    for (const m of p.monsters) {
      if (m.dead || (m.fly ? !st.air : !st.ground)) continue;
      const dx = m.x - t.x, dy = m.y - t.y;
      if (dx * dx + dy * dy > r2) continue;
      let i = best.length;
      while (i > 0 && m.d < best[i - 1].d) i--;
      if (i < n) { best.splice(i, 0, m); if (best.length > n) best.pop(); }
    }
    return best;
  }

  function fire(s, p, t, st) {
    const shot = (m, extra) => s.ev.push(Object.assign({ k: "shot", p: p.id, type: t.type, tier: t.tier, x: t.x, y: t.y, tx: m.x, ty: m.y }, extra));
    if (t.type === "obelisk") {
      const all = pick(p, t, st, 999);
      if (!all.length) return false;
      for (const m of all) {
        if (!m.noSlow) {
          m.slow = Math.max(m.slowT > 0 ? m.slow : 0, m.type === "sandworm" ? st.slow / 2 : st.slow);
          m.slowT = st.slowT;
          if (st.vuln) m.vuln = Math.max(m.vuln, st.vuln);
        }
        if (st.stun && rand(s) < st.stunP) stunIt(s, m, st.stun);
        hurt(s, p, m, st.dmg, st.type, st, t.type);
      }
      s.ev.push({ k: "pulse", p: p.id, x: t.x, y: t.y, r: st.range });
      return true;
    }
    if (t.type === "mirror") {
      // Hold the current target while it stays in reach, otherwise the heat is lost.
      const hot = p.monsters.find((m) => m.id === t.aim && !m.dead);
      let list = pick(p, t, st, st.multi);
      if (hot && (hot.x - t.x) * (hot.x - t.x) + (hot.y - t.y) * (hot.y - t.y) <= st.range * st.range) {
        list = [hot].concat(list.filter((m) => m !== hot)).slice(0, st.multi);
        t.heat = Math.min(st.rampMax, t.heat + st.ramp);
      } else t.heat = 0;
      if (!list.length) { t.aim = 0; return false; }
      t.aim = list[0].id;
      for (const m of list) { shot(m, { heat: t.heat }); hurt(s, p, m, st.dmg * (1 + t.heat), st.type, st, t.type); }
      return true;
    }
    const list = pick(p, t, st, st.multi);
    if (!list.length) return false;
    for (const m of list) {
      if (t.type === "mortar") {
        shot(m, { r: st.splash });
        const r2 = st.splash * st.splash, cx = m.x, cy = m.y;
        for (const o of p.monsters) {
          if (o.dead || o.fly || (o.x - cx) * (o.x - cx) + (o.y - cy) * (o.y - cy) > r2) continue;
          if (st.burn) { o.bd = Math.max(o.bt > 0 ? o.bd : 0, Math.round(st.dmg * st.burn * R.PULSE / (2 * TPS))); o.bt = 2 * TPS; }
          if (st.stun) stunIt(s, o, st.stun);
          hurt(s, p, o, st.dmg, st.type, st, t.type);
        }
      } else if (t.type === "spire") {
        let from = m, hits = [m], pts = [[m.x, m.y]];
        for (let i = 1; i < st.chain; i++) {
          let near = null, nd = st.chainR * st.chainR;
          for (const o of p.monsters) {
            if (o.dead || hits.includes(o)) continue;
            const d = (o.x - from.x) * (o.x - from.x) + (o.y - from.y) * (o.y - from.y);
            if (d < nd) { nd = d; near = o; }
          }
          if (!near) break;
          hits.push(near); pts.push([near.x, near.y]); from = near;
        }
        shot(m, { pts });
        hits.forEach((o, i) => {
          if (st.stun) stunIt(s, o, st.stun);
          hurt(s, p, o, st.dmg * (i === 0 && st.first ? st.first : 1), st.type, st, t.type);
        });
      } else {
        shot(m);
        if (st.poison) {
          m.ps = Math.min(st.stacks, m.ps + 1); m.pd = Math.max(m.pd, st.poison); m.pt = Math.round(st.poisonT);
          if (st.poisonSlow) m.pslow = st.poisonSlow;
          if (st.spread) m.psp = 1;
        }
        hurt(s, p, m, st.dmg, st.type, st, t.type);
      }
    }
    return true;
  }

  function leak(s, p, m) {
    m.dead = true;
    p.hp -= m.leak;
    p.stats.leaked++; p.stats.lastLeak += m.leak; p.stats.lost += m.leak;
    if (m.from >= 0) s.players[m.from].stats.dealt += m.leak;
    s.ev.push({ k: "leak", p: p.id, x: m.x, dmg: m.leak });
    const whole = p.buildings.filter((b) => !b.broken);
    if (p.breaks < R.MAX_BREAK && whole.length) {
      const b = whole[Math.floor(rand(s) * whole.length)];
      b.broken = true; p.breaks++;
      s.ev.push({ k: "break", p: p.id, x: b.x, y: b.y, type: b.type });
    }
  }

  function advance(p, m) { // the walker has arrived at (tx, ty); choose the next tile
    if (m.fly) { m.ty++; return; }
    const [nx, ny] = P.next(p.flow, m.tx, m.ty, m.dx, m.dy);
    m.dx = nx - m.tx; m.dy = ny - m.ty; m.tx = nx; m.ty = ny;
  }

  function moveMonster(s, p, m) {
    const dawn = s.phase === "dawn";
    if (m.stun > 0) { m.stun--; if (!dawn) return; }
    let v = m.spd;
    if (dawn) v *= R.DAWN_SPEED;
    else if (!m.noSlow) {
      let k = m.slowT > 0 ? m.slow : 0;
      if (m.pt > 0 && m.pslow > k) k = m.pslow;
      v *= 1 - Math.min(0.75, k);
    }
    if (m.slowT > 0) m.slowT--;
    if (m.scd > 0 && --m.scd === 0) {
      const st = m.from < 0 ? D.MONSTERS[m.type] : monsterStats(s.players[m.from], m.type);
      if (m.blink) {
        s.ev.push({ k: "blink", p: p.id, x: m.x, y: m.y });
        for (let i = 0; i < m.blink && m.ty < FIELD - 1; i++) { m.x = m.tx; m.y = m.ty; advance(p, m); }
        m.scd = Math.round(st.blinkCd);
      } else {
        for (const t of p.towers) {
          if (!t.wall && (t.x - m.x) * (t.x - m.x) + (t.y - m.y) * (t.y - m.y) <= st.stunR * st.stunR) t.off = Math.round(st.stunT);
        }
        s.ev.push({ k: "quake", p: p.id, x: m.x, y: m.y, r: st.stunR });
        m.scd = st.stunCd;
      }
    }
    while (v > 0) {
      const dx = m.tx - m.x, dy = m.ty - m.y, left = Math.abs(dx) + Math.abs(dy);
      if (left > v) {
        if (dx) m.x += dx > 0 ? v : -v; else m.y += dy > 0 ? v : -v;
        break;
      }
      m.x = m.tx; m.y = m.ty; v -= left;
      if (m.ty >= FIELD) { leak(s, p, m); return; }
      advance(p, m);
    }
    m.d = m.fly || m.ty >= FIELD ? FIELD - m.y : p.flow[m.ty * W + m.tx] + Math.abs(m.tx - m.x) + Math.abs(m.ty - m.y);
  }

  function battle(s, p) {
    if (p.spawn.length && --p.spawnCd <= 0) {
      const [type, from] = p.spawn.pop();
      spawnOne(s, p, type, from);
      p.spawnCd = p.spawnGap;
    }
    if (!p.monsters.length) return;
    const pulse = s.tick % R.PULSE === 0;
    for (const m of p.monsters) {
      if (m.pt > 0) { m.pt--; if (pulse) hurt(s, p, m, m.pd * m.ps * R.PULSE / TPS, null, null, "nest"); if (m.pt <= 0) { m.ps = 0; m.pd = 0; } }
      if (m.bt > 0 && !m.dead) { m.bt--; if (pulse) hurt(s, p, m, m.bd, null, null, "mortar"); }
      if (pulse && s.phase === "dawn" && !m.dead) hurt(s, p, m, m.max * R.DAWN_BURN * realm(p).burnDawn * R.PULSE / TPS, null, null);
      if (!m.dead) moveMonster(s, p, m);
    }
    for (const t of p.towers) {
      if (t.wall) continue;
      if (t.off > 0) { t.off--; t.heat = 0; continue; }
      if (t.cd > 0) { t.cd--; continue; }
      const st = towerStats(p, t.type, t.tier);
      t.cd = fire(s, p, t, st) ? st.cd - 1 : 2;
    }
    p.monsters = p.monsters.filter((m) => !m.dead);
  }

  function bury(s) {
    let alive = s.players.filter((p) => p.alive);
    const fallen = alive.filter((p) => p.hp <= 0).sort((a, b) => a.hp - b.hp || a.id - b.id);
    for (const p of fallen) {
      if (!survival(s) && alive.every((o) => o.team === alive[0].team)) break; // somebody has to win
      p.alive = false; p.hp = 0; p.diedOn = s.night; p.monsters = []; p.spawn = []; p.queue = {};
      p.stats.hist.push([value(p), 0, 0]);
      alive = alive.filter((o) => o !== p);
      s.ev.push({ k: "fall", p: p.id });
      s.ev.push({ k: "news", text: p.name + " has fallen" });
    }
    if (survival(s)) { if (!alive.length) finish(s, null, "survival"); }
    else if (alive.every((o) => o.team === alive[0].team)) {
      for (const p of alive) { p.stats.worst = Math.max(p.stats.worst, p.stats.lastLeak); p.stats.hist.push([value(p), p.hp, 0]); }
      finish(s, alive.slice().sort((a, b) => b.hp - a.hp || a.id - b.id)[0], "conquest");
    }
  }

  function step(s, commands) {
    s.ev = [];
    if (s.over) return s;
    for (const [i, c] of (commands || []).entries()) {
      const no = c.tick !== undefined && c.tick !== s.tick ? "Late command" : run(s, c, false);
      if (no) s.ev.push({ k: "no", p: c.player, text: no, i });
    }
    s.tick++;
    s.left--;
    if (s.phase === "day") {
      // AI cities plan during the first ticks of the day, so a day is never shorter than that.
      const waited = R.DAY - s.left >= 15;
      if (s.left <= 0 || (waited && s.players.every((p) => !p.alive || p.ai || p.ready))) startNight(s);
      return s;
    }
    for (const p of s.players) if (p.alive) battle(s, p);
    bury(s);
    if (s.over) return s;
    if (s.players.every((p) => !p.monsters.length && !p.spawn.length)) startDay(s);
    else if (s.phase === "night" && s.left <= 0) { s.phase = "dawn"; s.left = 0; s.ev.push({ k: "phase", phase: "dawn" }); }
    return s;
  }

  // Brings a saved game from an older version up to date. Nothing the player paid for is lost.
  function upgradeSave(s) {
    if (s && s.v === 1) fromV1(s);
    if (s && s.v === 2) fromV2(s);
    return s && s.v === 3 ? s : null;
  }
  function fromV2(s) { // whole numbers, ten times the monster health, teams and full statistics
    s.opts.mode = "versus"; s.v = 3;
    for (const p of s.players) {
      p.team = p.id; p.sub = false;
      p.stats = Object.assign(newStats(), p.stats);
      for (const k of ["gold", "water", "hp", "hpNight", "tribute"]) p[k] = Math.round(p[k]);
      if (p.report) for (const k of ["gold", "water"]) p.report[k] = Math.round(p.report[k]);
      p.stats.spent.towers = p.towers.reduce((a, t) => a + t.spent, 0);
      p.stats.spent.city = p.buildings.reduce((a, b) => a + b.spent, 0);
      for (const id in p.skills) p.stats.spent.skills += D.NODES[id].cost;
      for (let i = 0; i < p.wonder.stage; i++) p.stats.spent.wonder += D.WONDER[i].gold;
      p.stats.earned.city = p.gold - R.START.gold + value(p);
      for (const m of p.monsters) { for (const k of ["hp", "max", "pd"]) m[k] = Math.round(m[k] * 10); m.bd = Math.round(m.bd * 10 * R.PULSE); }
    }
  }
  function fromV1(s) {
    for (const p of s.players) {
      p.gold += p.essence * R.SKILL_GOLD; delete p.essence;
      for (const id of ["city.3a", "city.3b"]) if (p.skills[id]) { p.gold += D.NODES[id].cost; delete p.skills[id]; }
      for (const b of p.buildings) if (!D.BUILDINGS[b.type]) p.gold += b.spent;
      p.buildings = p.buildings.filter((b) => D.BUILDINGS[b.type]);
      for (const t of p.towers) t.wall = false;
    }
    s.opts.guided = false; s.v = 2;
  }

  function hash(s) {
    const text = JSON.stringify(Object.assign({}, s, { ev: 0 }));
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
    return (h >>> 0).toString(16);
  }

  DTD.sim = {
    create, step, check, apply, hash, forecast, realm, towerStats, monsterStats, nightHp, freePack, pack, grind, enemies, allies, survival, value, newStats, levelOf, buildCost, upgradeCost,
    tierCost, skillPrice, upgradeSave, repairCost, sellValue, wonderCost, lure, tributeOf, queued, isCity
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
