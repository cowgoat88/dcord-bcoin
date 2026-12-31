// Panels, menus and input. Talks to the game only through the `game` object made in main.js:
// game.state, game.me, game.send(type, args), game.start(opts), game.resume(), game.speed, game.paused.
(function (root) {
  "use strict";
  const DTD = root.DTD;
  const D = DTD.data, S = DTD.sim, V = DTD.render, R = D.RULES;
  const $ = (id) => document.getElementById(id);
  const n0 = (v) => Math.floor(v + 1e-6).toLocaleString("en-US");
  const plus = (v) => (v >= 0 ? "+" : "-") + n0(Math.abs(Math.round(v)));
  const TABS = [["defend", "Defend"], ["city", "City"], ["army", "Monsters"], ["skills", "Skills"], ["rivals", "Rivals"]];
  const STRONG = { light: "Light", armored: "Armored", spirit: "Spirit" };
  const DMG = { pierce: "Pierce, best against light", blast: "Blast, best against armored", magic: "Magic, best against spirit" };

  let game, view, news = [], skillTree = "t.ballista", held = false, toastEnd = 0, setup = { rivals: 2, difficulty: "normal", all: false };
  const htmlOf = new Map();

  // Replaces a panel only when it really changed, and never under a pressed finger.
  function put(id, html) {
    if (held || htmlOf.get(id) === html) return;
    const e = $(id), f = document.activeElement, key = f && e.contains(f) ? f.dataset.act + "|" + (f.dataset.k || "") + "|" + (f.dataset.v || "") : null;
    e.innerHTML = html; htmlOf.set(id, html);
    if (key) for (const b of e.querySelectorAll("[data-act]")) if (b.dataset.act + "|" + (b.dataset.k || "") + "|" + (b.dataset.v || "") === key) { b.focus(); break; }
  }
  function toast(text) { const t = $("toast"); t.textContent = text; t.classList.add("on"); toastEnd = performance.now() + 1900; }
  const why = (type, args) => S.check(game.state, { player: game.me, type, args });
  const btn = (act, label, o) => { o = o || {}; return `<button data-act="${act}"${o.k ? ` data-k="${o.k}"` : ""}${o.v !== undefined ? ` data-v="${o.v}"` : ""} class="${o.cls || ""}"${o.off ? " disabled" : ""}>${label}</button>`; };

  // ---- what a guided game shows so far ------------------------------------
  const shown = (s, what) => !s.opts.guided || s.night >= D.UNLOCK[what];
  const towersNow = (s) => Object.keys(D.TOWERS).filter((k) => !D.TOWERS[k].ws || shown(s, "workshop"));
  const buildingsNow = (s) => Object.keys(D.BUILDINGS).filter((k) => !D.UNLOCK[k] || shown(s, k));
  const treesNow = (s) => Object.keys(D.TREES).filter((k) => k[0] === "m" ? shown(s, "lair") : k[0] !== "t" || towersNow(s).includes(k.slice(2)));
  const tabsNow = (s) => TABS.filter(([k]) => k === "skills" ? shown(s, "skills") : k === "army" || k === "rivals" ? shown(s, "lair") : true);
  const NEW = {
    2: "New: skills. Tap a tower to see what it can learn. Each skill improves every tower of that kind.",
    3: "New in the city: a workshop, for tower upgrades and stronger towers, and bazaars, for gold.",
    4: "New: the monster lair. Send monsters at a rival, and every attack raises your daily tribute for good.",
    6: "New in the city: the Wonder. Finish all three stages and you win without conquering anyone."
  };

  // ---- panels -------------------------------------------------------------
  function tip(s, p) {
    if (s.night === 1 && s.phase === "day") {
      if (!p.towers.length) return "Monsters follow the red dashes. Drag a line of sand dunes to make them walk further.";
      if (p.towers.every((t) => t.wall)) return "Now add towers next to the route, or on top of a dune.";
      if (!p.buildings.length) return "Open City and build houses and a well. Citizens pay tax every morning.";
      return "Ready? Press Start night. Monsters come from the other cities.";
    }
    if (s.opts.guided && s.phase === "day" && NEW[s.night]) return NEW[s.night];
    if (s.night === 4 && s.phase === "day" && !p.buildings.some((b) => b.type === "workshop")) return "Vultures arrive on night 5 and fly over the maze. Only ballistas and storm spires hit them.";
    if (s.night === 5 && s.phase === "day") return "Vultures come tonight and fly over the maze. Only ballistas and storm spires hit them.";
    return "";
  }
  const tool = (kind, key, name, cost, no, lock) => `<button class="tool ${view.tool && view.tool.kind === kind && view.tool.key === key ? "on" : ""} ${no ? "off" : ""}" data-act="tool" data-k="${kind}:${key}"><img alt="" src="${V.icon(kind, key)}"><span>${name}</span><b>${lock || n0(cost) + " gold"}</b></button>`;

  function towerCard(s, p) {
    const t = p.towers.find((o) => o.id === view.sel.id);
    if (!t) return "";
    if (t.wall) {
      const no = why("sell", { id: t.id });
      return `<div class="row"><img alt="" width="48" height="48" src="${V.icon("tower", "dune")}"><div class="grow"><h2>Sand dune</h2><span class="soft">Blocks the way.</span></div>${btn("close", "Close")}</div><p>Build a tower on it: pick the tower, then tap this dune. The ${t.spent} gold it cost counts toward the price.</p><div class="row">${btn("sell", `Sell for ${n0(S.sellValue(p, t))}`, { cls: "grow", off: !!no })}</div>${no ? `<p class="soft">${no}</p>` : ""}`;
    }
    const a = S.towerStats(p, t.type, t.tier), b = t.tier < 3 ? S.towerStats(p, t.type, t.tier + 1) : null;
    const f = (label, x, y) => `<div><span>${label}</span><b>${x}${b && y !== undefined && y !== x ? " → " + y : ""}</b></div>`;
    const r1 = (v) => Math.round(v * 10) / 10;
    let h = `<div class="row"><img alt="" width="48" height="48" src="${V.icon("tower", t.type)}"><div class="grow"><h2>${D.TOWERS[t.type].name}</h2><span class="soft">Tier ${t.tier} of 3. ${DMG[a.type]}</span></div>${btn("close", "Close")}</div>`;
    let facts = f("Damage", r1(a.dmg), b && r1(b.dmg)) + f("Range", r1(a.range), b && r1(b.range)) + f("Shots each second", r1(20 / a.cd), b && r1(20 / b.cd));
    if (a.poison) facts += f("Poison each second", r1(a.poison), b && r1(b.poison)) + f("Poison stacks", a.stacks);
    if (a.slow) facts += f("Slow", Math.round(a.slow * 100) + "%", b && Math.round(b.slow * 100) + "%");
    if (a.splash) facts += f("Blast radius", r1(a.splash));
    if (a.chain) facts += f("Targets", a.chain);
    const no = t.tier < 3 ? why("tier", { id: t.id }) : null, sno = why("sell", { id: t.id });
    h += `<div class="row">${t.tier < 3 ? btn("tier", `Upgrade for ${n0(S.tierCost(t))}`, { cls: "go grow", off: !!no }) : ""}${btn("sell", `Sell for ${n0(S.sellValue(p, t))}`, { off: !!sno })}</div>`;
    if (no) h += `<p class="soft">${no}</p>`;
    if (shown(s, "skills")) h += skillList(p, t.type);
    h += `<div class="facts">${facts}</div>`;
    return h;
  }

  // The skills this kind of tower can learn next, for sale right on its card.
  function skillList(p, type) {
    const tree = "t." + type, all = D.TREES[tree].nodes, have = all.filter((n) => p.skills[n.id]).length;
    const next = all.filter((n) => !p.skills[n.id] && !(n.excl && p.skills[n.excl]) && n.req.every((r) => p.skills[r]));
    let h = `<div class="row"><h2 class="grow">${D.TOWERS[type].name} skills</h2>${btn("tree", "Full tree", { k: tree })}</div>`;
    if (!next.length) return h + `<p class="soft">Everything is learned.</p>`;
    h += `<p class="soft">${have} learned. They improve all your towers of this kind.</p>`;
    for (const n of next) h += `<button class="buy" data-act="skill" data-k="${n.id}"${why("skill", { id: n.id }) ? " disabled" : ""}><b>${n.name}</b><strong>${n0(S.skillPrice(p, n))} gold</strong><small>${n.desc}${n.excl ? `. Rules out ${D.NODES[n.excl].name}` : ""}</small></button>`;
    return h;
  }

  function buildingCard(s, p) {
    const b = p.buildings.find((o) => o.id === view.sel.id);
    if (!b) return "";
    const d = D.BUILDINGS[b.type], i = b.level - 1, last = b.level >= d.cost.length;
    const f = (label, a, pc) => a ? `<div><span>${label}</span><b>${pc ? Math.round(a[i] * 100) + "%" : a[i]}${last ? "" : " → " + (pc ? Math.round(a[i + 1] * 100) + "%" : a[i + 1])}</b></div>` : "";
    let h = `<div class="row"><img alt="" width="48" height="48" src="${V.icon("building", b.type)}"><div class="grow"><h2>${d.name}</h2><span class="${b.broken ? "bad" : "soft"}">${b.broken ? "Wrecked last night. It does nothing until repaired." : `Level ${b.level} of ${d.cost.length}. ${d.desc}`}</span></div>${btn("close", "Close")}</div>`;
    h += `<div class="facts">${f("Citizens", d.housing)}${f("Water a day", d.water)}${f("Storage", d.store)}${f("Gold a day", d.gold)}${f("Tax bonus", d.tax, true)}</div>`;
    h += `<div class="row">`;
    if (b.broken) h += btn("repair", `Repair for ${n0(S.repairCost(b))}`, { cls: "go grow", off: !!why("repair", { id: b.id }) });
    else if (!last) h += btn("level", `Upgrade for ${n0(S.upgradeCost(p, b))}`, { cls: "go grow", off: !!why("level", { id: b.id }) });
    h += btn("raze", `Remove${b.broken ? "" : ` for ${n0(b.spent * R.RAZE)}`}`, { off: s.phase !== "day" }) + "</div>";
    const no = b.broken ? why("repair", { id: b.id }) : last ? null : why("level", { id: b.id });
    if (no) h += `<p class="soft">${no}</p>`;
    return h;
  }

  function wonderCard(s, p) {
    const w = p.wonder, c = S.wonderCost(p);
    let h = `<div class="city"><h2>The Wonder</h2><div class="steps">${[0, 1, 2].map((i) => `<i class="${i < w.stage ? "done" : i === w.stage && w.pending ? "now" : ""}"></i>`).join("")}</div>`;
    if (w.pending) h += `<p>${c.name} is going up. Lose less than ${R.WONDER_CRACK} city health tonight or it is ruined.</p>`;
    else if (c) h += `<p class="soft">Three stages win the game. Each must survive a night, and rivals will turn on you.</p>${btn("wonder", `${c.name}: ${n0(c.gold)} gold, ${c.water} water`, { cls: "go", off: !!why("wonder", {}) })}`;
    return h + "</div>";
  }

  const PANEL = {
    defend(s, p) {
      if (view.sel && view.sel.kind === "tower") { const h = towerCard(s, p); if (h) return h; }
      const ws = S.levelOf(p, "workshop"), t = tip(s, p), key = view.tool && view.tool.kind === "tower" ? view.tool.key : null;
      let h = t ? `<p class="tip">${t}</p>` : "";
      h += `<div class="tools">${towersNow(s).map((k) => { const d = D.TOWERS[k], lock = ws < d.ws ? "Workshop " + d.ws : ""; return tool("tower", k, d.name, d.cost, lock || p.gold < d.cost || s.phase !== "day", lock); }).join("")}</div>`;
      if (key) h += `<p><b>${D.TOWERS[key].name}.</b> ${D.TOWERS[key].desc}${D.TOWERS[key].wall ? "" : ` ${DMG[D.TOWERS[key].type]}.`}</p>`;
      else h += `<p class="soft">${s.phase === "day" ? "Pick something, then tap the desert. Tap a tower to improve or sell it." : "Placing is closed at night. Tap a tower to upgrade it."}</p>`;
      if (s.phase === "day") {
        const w = S.freePack(s.night).filter((o) => o[1]);
        h += `<h2>Coming tonight</h2><div class="wave">${w.map(([k, c]) => `<span><img alt="" src="${V.icon("monster", k)}"><b>${c}</b> ${D.MONSTERS[k].name}<small>${D.MONSTERS[k].fly ? "Light, flies" : STRONG[D.MONSTERS[k].armor]}</small></span>`).join("")}</div><p class="soft">Plus whatever rivals choose to send.</p>`;
      }
      return h;
    },
    city(s, p) {
      if (view.sel && view.sel.kind === "building") { const h = buildingCard(s, p); if (h) return h; }
      const f = S.forecast(s, p), t = s.night === 1 || (s.opts.guided && (s.night === 3 || s.night === 6)) ? tip(s, p) : "", key = view.tool && view.tool.kind === "building" ? view.tool.key : null;
      const broken = p.buildings.filter((b) => b.broken), fix = broken.reduce((a, b) => a + S.repairCost(b), 0);
      let h = t ? `<p class="tip">${t}</p>` : "";
      if (broken.length) h += btn("repairAll", `Repair ${broken.length} wrecked for ${n0(fix)}`, { cls: "go", off: s.phase !== "day" || p.gold < fix });
      h += `<div class="tools">${buildingsNow(s).map((k) => { const d = D.BUILDINGS[k], c = S.buildCost(p, k), one = d.max && p.buildings.some((b) => b.type === k); return tool("building", k, d.name, c, one || p.gold < c || s.phase !== "day", one ? "Built" : ""); }).join("")}</div>`;
      if (key) h += `<p><b>${D.BUILDINGS[key].name}.</b> ${D.BUILDINGS[key].desc}</p>`;
      h += `<div class="facts"><div><span>Citizens</span><b>${p.pop} of ${f.housing}</b></div><div><span>Tax</span><b>${plus(f.taxes)}</b></div><div><span>Water</span><b class="${f.waterIn < f.drink ? "bad" : ""}">${plus(f.waterIn - f.drink)}</b></div>${shown(s, "bazaar") ? `<div><span>Bazaars</span><b>${plus(f.trade)}</b></div>` : ""}${shown(s, "lair") ? `<div><span>Tribute</span><b>${plus(f.tribute)}</b></div>` : ""}</div>`;
      h += `<p><b>Next morning: ${plus(f.gold)} gold.</b>${f.dry ? ` <span class="bad">Too little water: half the tax is lost. Build wells.</span>` : ""}</p>`;
      return shown(s, "wonder") ? h + wonderCard(s, p) : h;
    },
    army(s, p) {
      const lair = S.levelOf(p, "lair"), q = S.queued(p);
      if (!lair) return `<h2>Attack your rivals</h2><p>Build a monster lair in the city first. By day you breed monsters; at night they march on the rival you choose.</p><p class="soft">Each attack raises your daily tribute for good. Kills pay the defender gold, so send enough to break through.</p>${btn("pickLair", "Place a monster lair", { cls: "go" })}`;
      const spent = Object.keys(p.queue).reduce((a, k) => a + p.queue[k] * D.MONSTERS[k].cost, 0), up = S.tributeOf(p, p.tribute + spent * R.TRIBUTE_RATE) - S.tributeOf(p, p.tribute);
      let h = `<div class="row"><b>Target</b>${s.players.filter((o) => o.id !== p.id && o.alive).map((o) => btn("target", o.name, { v: o.id, cls: "grow " + (p.target === o.id ? "go" : "") })).join("")}</div>`;
      h += `<p><b>${q} of ${R.QUEUE_CAP[lair]}</b> monsters tonight, tribute ${plus(up)} a day.</p>`;
      for (const k in D.MONSTERS) {
        const d = D.MONSTERS[k], lock = lair < d.lair, many = k === "sandworm" ? 1 : 5;
        h += `<div class="card ${lock ? "off" : ""}"><img alt="" src="${V.icon("monster", k)}"><div><b>${d.name}${p.queue[k] ? " × " + p.queue[k] : ""}</b><p>${lock ? "Needs lair level " + d.lair : `${d.cost} gold, ${d.water} water. ${STRONG[d.armor]}. ${d.desc}`}</p></div><div class="row">${lock ? "" : btn("queue", "−", { k, v: -1, off: !!why("queue", { m: k, n: -1 }) }) + btn("queue", "+1", { k, v: 1, off: !!why("queue", { m: k, n: 1 }) }) + (many > 1 ? btn("queue", "+5", { k, v: 5, off: !!why("queue", { m: k, n: 5 }) }) : "")}</div></div>`;
      }
      return h;
    },
    rivals(s, p) {
      let h = "";
      for (const o of s.players) {
        if (o.id === p.id) continue;
        const sum = { pierce: 0, blast: 0, magic: 0 }; let all = 0, air = 0, count = 0;
        for (const t of o.towers) { if (t.wall) continue; count++; const d = D.TOWERS[t.type]; sum[d.type] += t.spent; all += t.spent; if (d.air) air += t.spent; }
        const pc = (v) => Math.round(100 * v / (all || 1)) + "%";
        h += `<div class="city ${o.alive ? "" : "dead"} ${p.target === o.id && o.alive ? "aim" : ""}"><div class="row"><h2 class="grow">${o.name}</h2><b>${o.alive ? DTD.ai.STYLES[o.ai].label : "Fell on night " + o.diedOn}</b></div>`;
        if (o.alive) {
          const max = S.realm(o).cityHp;
          h += `<div class="bar"><u style="width:${100 * o.hp / max}%"></u></div><div class="facts"><div><span>Health</span><b>${n0(o.hp)} of ${max}</b></div><div><span>Citizens</span><b>${o.pop}</b></div><div><span>Towers</span><b>${count}</b></div><div><span>Hit air</span><b>${pc(air)}</b></div></div><p class="soft">Damage: pierce ${pc(sum.pierce)}, blast ${pc(sum.blast)}, magic ${pc(sum.magic)}</p>`;
          h += `<div class="row"><span>Wonder</span><div class="steps grow">${[0, 1, 2].map((i) => `<i class="${i < o.wonder.stage ? "done" : i === o.wonder.stage && o.wonder.pending ? "now" : ""}"></i>`).join("")}</div></div>`;
          if (p.target !== o.id) h += btn("target", "Make this the target", { v: o.id });
        }
        h += "</div>";
      }
      return h + `<h2>News</h2><ul id="news">${news.length ? news.map((t) => `<li>${t}</li>`).join("") : "<li>Nothing yet.</li>"}</ul>`;
    }
  };

  // ---- skills ------------------------------------------------------------------
  function drawSkills() {
    const s = game.state, p = s.players[game.me], T = D.TREES[skillTree];
    put("skGold", `<b>${n0(p.gold)}</b> gold`);
    put("trees", treesNow(s).map((k) => { const t = D.TREES[k], kind = t.shape === "chain" ? "realm" : t.shape; return `<button data-act="tree" data-k="${k}" class="${k === skillTree ? "on" : ""}"><img alt="" src="${V.icon(kind, t.icon)}">${t.name}</button>`; }).join(""));
    const node = (n, i) => {
      const own = p.skills[n.id], no = own ? null : why("skill", { id: n.id }), shut = no && no !== "Not enough gold";
      const foot = own ? "Learned" : no === "Locked by your other choice" ? "Locked by your other choice" : `${n0(S.skillPrice(p, n))} gold`;
      return `<button class="node ${T.shape !== "chain" && i === 0 ? "root" : ""} ${own ? "own" : !no ? "can" : shut ? "shut" : ""}" data-act="skill" data-k="${n.id}"><b>${n.name}</b><small>${n.desc}</small>${n.excl && !own ? `<small>Rules out ${D.NODES[n.excl].name}</small>` : ""}<strong>${foot}</strong></button>`;
    };
    const el = $("tree"); el.className = T.shape === "chain" ? "c" : "t";
    const before = htmlOf.get("tree");
    put("tree", T.nodes.map(node).join(""));
    if (before !== htmlOf.get("tree")) links(T, p);
  }
  function links(T, p) {
    const el = $("tree"), box = el.getBoundingClientRect(), at = {};
    el.querySelectorAll(".node").forEach((b) => at[b.dataset.k] = b.getBoundingClientRect());
    let d = "";
    for (const n of T.nodes) for (const r of n.req) {
      const a = at[r], b = at[n.id]; if (!a || !b) continue;
      const side = T.shape === "chain", x1 = (side ? a.right : a.left + a.width / 2) - box.left, y1 = (side ? a.top + a.height / 2 : a.bottom) - box.top, x2 = (side ? b.left : b.left + b.width / 2) - box.left, y2 = (side ? b.top + b.height / 2 : b.top) - box.top;
      d += `<path d="M${x1} ${y1}C${side ? (x1 + x2) / 2 : x1} ${side ? y1 : (y1 + y2) / 2} ${side ? (x1 + x2) / 2 : x2} ${side ? y2 : (y1 + y2) / 2} ${x2} ${y2}" fill="none" stroke="${p.skills[r] ? "#0b7a7c" : "#d3a16b"}" stroke-width="5"/>`;
    }
    el.insertAdjacentHTML("beforeend", `<svg aria-hidden="true">${d}</svg>`);
  }
  function openSkills(k) { if (k) skillTree = k; $("skills").hidden = false; htmlOf.delete("tree"); drawSkills(); const on = $("trees").querySelector(".on"); if (on) on.scrollIntoView({ block: "nearest", inline: "center" }); }

  // ---- title and end screens ---------------------------------------------------------
  function drawMenu() {
    const seg = (key, list) => `<div class="seg">${list.map(([v, l]) => btn("setup", l, { k: key, v, cls: +setup[key] === v || setup[key] === v ? "on" : "" })).join("")}</div>`;
    const running = game.state && !game.state.over && game.state.players[game.me].alive;
    htmlOf.delete("menu");
    put("menu", `<p>Build a maze and a city by day. Hold the gate by night. Win by outlasting every rival, or by raising the Wonder.</p>
      ${running ? btn("resume", `Back to night ${game.state.night}`, { cls: "go" }) : game.saved() ? btn("resume", "Continue saved game", { cls: "go" }) : ""}
      <div class="pick"><span>Rivals</span>${seg("rivals", [[1, "1"], [2, "2"], [3, "3"]])}<span>Difficulty</span>${seg("difficulty", [["easy", "Easy"], ["normal", "Normal"], ["hard", "Hard"]])}<span>Start with</span>${seg("all", [[0, "The basics"], [1, "Everything"]])}</div>
      <p class="soft">${{ easy: "Rival cities earn 20% less gold than you.", normal: "Rival cities earn the same as you.", hard: "Rival cities earn 25% more gold than you." }[setup.difficulty]} ${setup.all ? "Everything is available from day 1." : "New pieces arrive over the first six days."}</p>
      ${btn("new", running || game.saved() ? "New game (replaces the saved one)" : "New game", { cls: running || game.saved() ? "" : "go" })}`);
  }
  function openMenu() { $("title").hidden = false; $("end").hidden = true; drawMenu(); vista(); }
  function vista() { // dusk skyline behind the menu
    const e = $("vista"), w = e.clientWidth, h = e.clientHeight, k = Math.min(2, root.devicePixelRatio || 1);
    if (!w) return;
    e.width = w * k; e.height = h * k; const c = e.getContext("2d"); c.scale(k, k);
    const base = h * 0.6, u = Math.min(1.5, Math.max(0.75, w / 900));
    c.fillStyle = "#ffe9b0"; c.beginPath(); c.arc(w * 0.72, base - 80 * u, 62 * u, 0, 7); c.fill();
    const dune = (y, a, col, sh) => { c.fillStyle = col; c.beginPath(); c.moveTo(0, h); c.lineTo(0, y + a); c.bezierCurveTo(w * 0.25, y - a, w * 0.4, y - a * 0.6, w * 0.55, y + a * 0.5); c.bezierCurveTo(w * 0.7, y + a, w * 0.85, y - a * 0.8, w, y - a * 0.2); c.lineTo(w, h); c.fill(); if (sh) { c.fillStyle = sh; c.beginPath(); c.moveTo(w * 0.3, y - a * 0.62); c.bezierCurveTo(w * 0.42, y - a * 0.4, w * 0.5, y + a * 0.2, w * 0.55, y + a * 0.5); c.bezierCurveTo(w * 0.42, y + a * 1.5, w * 0.3, y + a * 2.4, w * 0.12, h); c.lineTo(w * 0.5, h); c.lineTo(w * 0.66, y + a * 0.8); c.lineTo(w * 0.3, y - a * 0.62); c.fill(); } };
    dune(base - 24 * u, 34 * u, "#dd8a58");
    c.save(); c.translate(w * 0.5, base + 16 * u); c.scale(u, u);
    const tower = (x, ww, hh, dm) => { c.fillStyle = "#a34b3c"; c.fillRect(x, -hh, ww, hh + 30); c.fillStyle = "#7a2f38"; c.fillRect(x + ww * 0.6, -hh, ww * 0.4, hh + 30); if (dm) { c.fillStyle = "#147f80"; c.beginPath(); c.moveTo(x - 1, -hh); c.bezierCurveTo(x - 5, -hh - ww * 0.6, x + ww * 0.3, -hh - ww * 0.6, x + ww / 2, -hh - ww * 0.95); c.bezierCurveTo(x + ww * 0.7, -hh - ww * 0.6, x + ww + 5, -hh - ww * 0.6, x + ww + 1, -hh); c.fill(); } c.fillStyle = "#ffd98a"; for (let i = 0; i < hh / 26 - 1; i++) c.fillRect(x + ww * 0.28, -hh + 14 + i * 24, 5, 9); };
    [[-250, 34, 70, 1], [-205, 60, 46], [-140, 30, 112, 1], [-104, 70, 64], [-46, 92, 92, 1], [52, 60, 58], [116, 28, 124, 1], [150, 64, 48], [220, 36, 78, 1]].forEach((a) => tower(...a));
    c.fillStyle = "#8d3b38"; c.fillRect(-290, -26, 590, 60); for (let x = -290; x < 300; x += 20) c.fillRect(x, -36, 12, 12);
    c.restore();
    dune(base + 46 * u, 30 * u, "#c9663f", "rgba(110,35,45,.35)"); dune(base + 130 * u, 40 * u, "#a8462f", "rgba(80,20,40,.35)");
  }
  function drawEnd() {
    const s = game.state, p = s.players[game.me], won = s.over && s.over.winner === p.id;
    const head = won ? (s.over.how === "wonder" ? "The Wonder stands" : "The desert is yours") : p.alive ? "Out-built" : "Your city has fallen";
    const by = won ? (s.over.how === "wonder" ? "All three stages survived the night." : "Every rival city has fallen.") : p.alive ? `${s.players[s.over.winner].name} finished its Wonder first.` : `The gate broke on night ${p.diedOn}.`;
    $("end").innerHTML = `<div><h2>${head}</h2><p>${by}</p><div class="facts"><div><span>Nights</span><b>${s.night}</b></div><div><span>Monsters killed</span><b>${n0(p.stats.kills)}</b></div><div><span>Monsters sent</span><b>${n0(p.stats.sent)}</b></div><div><span>Damage to rivals</span><b>${n0(p.stats.dealt)}</b></div></div>${btn("menu", "New game", { cls: "go" })}</div>`;
    $("end").hidden = false; $("skills").hidden = true;
  }

  // ---- header and refresh ------------------------------------------------------------
  function refresh() {
    const s = game.state;
    if (toastEnd && performance.now() > toastEnd) { $("toast").classList.remove("on"); toastEnd = 0; }
    if (!s) return;
    const p = s.players[game.me], f = S.forecast(s, p), day = s.phase === "day";
    put("res", `<span><b>${n0(p.gold)}</b><small>gold</small></span><span><b>${n0(p.water)}</b><small>/ ${n0(f.store)} water</small></span><span><b>${n0(Math.max(0, p.hp))}</b><small>health</small></span>`);
    $("phName").textContent = day ? "Day " + s.night : s.phase === "dawn" ? "Dawn" : "Night " + s.night;
    const left = p.monsters.length + p.spawn.length;
    $("phTime").textContent = day ? Math.ceil(s.left / D.TPS) + " s" : left ? left + " left" : "Rivals still fighting";
    $("phBar").style.width = 100 * s.left / (day ? R.DAY : R.NIGHT) + "%";
    $("bReady").disabled = !day || p.ready; $("bReady").textContent = day ? "Start night" : "Night";
    $("bPause").textContent = game.paused ? "Play" : "Pause"; $("bPause").classList.toggle("on", game.paused);
    document.querySelectorAll("#ctl [data-act=speed]").forEach((b) => { b.classList.toggle("on", !game.paused && +b.dataset.v === game.speed); b.classList.toggle("cur", +b.dataset.v === game.speed); });
    if (view.sel && !(view.sel.kind === "tower" ? p.towers : p.buildings).some((o) => o.id === view.sel.id)) view.sel = null;
    if (!tabsNow(s).some(([k]) => k === view.tab)) view.tab = "defend";
    put("tabs", tabsNow(s).map(([k, l]) => `<button data-act="tab" data-k="${k}" class="${view.tab === k ? "on" : ""}">${l}</button>`).join(""));
    put("body", PANEL[view.tab](s, p));
    if (!$("skills").hidden) drawSkills();
  }

  function onEvents(s) {
    for (const e of s.ev) {
      if (e.k === "no" && e.p === game.me) toast(e.text);
      else if (e.k === "news") { news.unshift(`Night ${s.night}: ${e.text}`); news.length = Math.min(news.length, 12); toast(e.text); }
      else if (e.k === "phase" && e.phase === "night") { view.tool = null; if (view.tab === "city") { view.tab = "defend"; view.sel = null; } toast("Night falls"); }
      else if (e.k === "phase" && e.phase === "dawn") toast("Dawn: the last monsters rush the gate");
      else if (e.k === "phase" && e.phase === "day") { const r = s.players[game.me].report; if (r) toast(`Morning: ${plus(r.gold)} gold${r.lost ? `, ${r.lost} health lost` : ", no losses"}`); }
      if (e.k === "over" || (e.k === "fall" && e.p === game.me)) { drawEnd(); game.stop(); }
    }
  }

  // ---- input -------------------------------------------------------------------------
  const ACT = {
    ready() { game.send("ready"); },
    pause() { game.paused = !game.paused; },
    speed(b) { // a phone shows only the current speed, and tapping it moves to the next
      game.speed = root.innerWidth <= 760 && !game.paused ? game.speed % 3 + 1 : +b.dataset.v;
      game.paused = false;
    },
    menu() { openMenu(); },
    tab(b) { if (b.dataset.k === "skills") return openSkills(); view.tab = b.dataset.k; view.tool = null; view.sel = null; $("body").scrollTop = 0; },
    tool(b) {
      const [kind, key] = b.dataset.k.split(":"), same = view.tool && view.tool.key === key, d = (kind === "tower" ? D.TOWERS : D.BUILDINGS)[key];
      if (kind === "tower" && S.levelOf(game.state.players[game.me], "workshop") < d.ws) toast("Needs Workshop level " + d.ws);
      view.tool = same ? null : { kind, key }; view.sel = null;
    },
    close() { view.sel = null; },
    tier() { game.send("tier", { id: view.sel.id }); },
    sell() { game.send("sell", { id: view.sel.id }); view.sel = null; },
    level() { game.send("level", { id: view.sel.id }); },
    raze() { game.send("raze", { id: view.sel.id }); view.sel = null; },
    repair() { game.send("repair", { id: view.sel.id }); },
    repairAll() { for (const b of game.state.players[game.me].buildings) if (b.broken) game.send("repair", { id: b.id }); },
    wonder() { game.send("wonder"); },
    pickLair() { view.tab = "city"; view.tool = { kind: "building", key: "lair" }; toast("Tap a free tile inside the city"); },
    target(b) { game.send("target", { p: +b.dataset.v }); },
    queue(b) { game.send("queue", { m: b.dataset.k, n: +b.dataset.v }); },
    tree(b) { openSkills(b.dataset.k); },
    skill(b) { const no = why("skill", { id: b.dataset.k }); if (no) { if (no !== "Already learned") skillNote(no); } else game.send("skill", { id: b.dataset.k }); },
    closeSkills() { $("skills").hidden = true; },
    setup(b) { setup[b.dataset.k] = b.dataset.k === "rivals" ? +b.dataset.v : b.dataset.k === "all" ? b.dataset.v === "1" : b.dataset.v; game.prefs(setup); drawMenu(); },
    resume() { if (game.resume()) begin(); else { toast("The saved game could not be read"); drawMenu(); } },
    new() { news = []; game.start(setup); begin(); }
  };
  function skillNote(text) { if ($("skills").hidden) return toast(text); const e = $("skGold"); e.textContent = text; htmlOf.set("skGold", ""); held = true; setTimeout(() => { held = false; htmlOf.delete("skGold"); }, 900); }
  function begin() {
    $("title").hidden = true; $("end").hidden = true; $("skills").hidden = true;
    view.tab = "defend"; view.sel = null; view.tool = null; htmlOf.clear(); V.reset(); layout(); refresh();
  }

  function tap(x, y) {
    const s = game.state, p = s.players[game.me];
    if (y < 0 || y >= R.H || x < 0 || x >= R.W) return;
    const t = p.towers.find((o) => o.x === x && o.y === y), b = p.buildings.find((o) => o.x === x && o.y === y);
    if (t && t.wall && view.tool && view.tool.kind === "tower" && view.tool.key !== "dune") { game.send("place", { t: view.tool.key, x, y }); return; }
    if (t) { view.sel = { kind: "tower", id: t.id }; view.tool = null; view.tab = "defend"; return; }
    if (b) { view.sel = { kind: "building", id: b.id }; view.tool = null; view.tab = "city"; return; }
    if (view.tool) {
      if (view.tool.kind === "tower") game.send("place", { t: view.tool.key, x, y });
      else game.send("build", { b: view.tool.key, x, y });
      return;
    }
    if (view.sel) { view.sel = null; return; }
    if (y >= R.FIELD) view.tab = "city"; else view.tab = "defend";
  }

  // Dragging with the dune tool lays a line. Tiles that are taken or out of bounds are passed over.
  function paint(from, to, done) {
    const n = Math.max(Math.abs(to[0] - from[0]), Math.abs(to[1] - from[1]), 1);
    for (let i = 0; i <= n; i++) {
      const x = Math.round(from[0] + (to[0] - from[0]) * i / n), y = Math.round(from[1] + (to[1] - from[1]) * i / n), k = x + "," + y;
      if (done.has(k)) continue;
      done.add(k);
      if (x < 0 || x >= R.W || y < 0 || y >= R.FIELD) continue;
      const no = why("place", { t: "dune", x, y });
      if (!no) game.send("place", { t: "dune", x, y });
      else if (no !== "Tile is taken") toast(no);
    }
  }

  function layout() {
    const narrow = root.innerWidth <= 760, st = $("stage");
    const r = st.getBoundingClientRect();
    if (r.width < 50) return;
    V.resize(r.width, r.height, narrow);
  }

  function init(g, v) {
    game = g; view = v; Object.assign(setup, game.prefs());
    const board = $("board");
    V.init(board);
    document.addEventListener("click", (e) => { const b = e.target.closest("[data-act]"); if (b && !b.disabled) { held = false; ACT[b.dataset.act](b); refresh(); } });
    // Hold panel updates while a button is pressed, so a tap is never lost to a redraw.
    document.addEventListener("pointerdown", (e) => { if (e.target.closest("[data-act]")) held = true; }, true);
    for (const k of ["pointerup", "pointercancel"]) document.addEventListener(k, () => setTimeout(() => { held = false; }, 60), true);
    let down = false, last = null, stroke = null; // stroke: tiles already visited while dragging dunes
    board.addEventListener("pointerdown", (e) => { e.preventDefault(); if (e.button > 0) { view.tool = null; view.sel = null; return; } board.setPointerCapture(e.pointerId); down = true; stroke = null; last = view.hover = V.toTile(e.clientX, e.clientY); });
    board.addEventListener("pointermove", (e) => {
      const at = view.hover = V.toTile(e.clientX, e.clientY);
      if (!down || !view.tool || view.tool.key !== "dune" || (at[0] === last[0] && at[1] === last[1])) return;
      stroke = stroke || new Set();
      paint(last, at, stroke); last = at;
    });
    board.addEventListener("pointerup", (e) => { if (!down) return; down = false; const [x, y] = V.toTile(e.clientX, e.clientY); if (!stroke) tap(x, y); stroke = null; if (e.pointerType !== "mouse") view.hover = null; refresh(); });
    board.addEventListener("pointercancel", () => { down = false; stroke = null; view.hover = null; });
    board.addEventListener("pointerleave", () => { if (!down) view.hover = null; });
    board.addEventListener("contextmenu", (e) => e.preventDefault());
    addEventListener("keydown", (e) => {
      if (!game.state || !$("title").hidden || e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase(), list = view.tab === "city" ? buildingsNow(game.state) : towersNow(game.state);
      if (k === " " && !(e.target.closest && e.target.closest("button"))) { e.preventDefault(); ACT.pause(); }
      else if (k === "escape") { if (!$("skills").hidden) ACT.closeSkills(); else { view.tool = null; view.sel = null; } }
      else if (+k >= 1 && +k <= list.length && $("skills").hidden) { if (view.tab !== "city") view.tab = "defend"; view.sel = null; view.tool = { kind: view.tab === "city" ? "building" : "tower", key: list[k - 1] }; }
      else if (k === "u" && view.sel) ACT[view.sel.kind === "tower" ? "tier" : "level"]();
      else if (k === "x" && view.sel && view.sel.kind === "tower") ACT.sell();
      else return;
      refresh();
    });
    new ResizeObserver(layout).observe($("stage"));
    addEventListener("resize", () => { if (!$("title").hidden) vista(); htmlOf.delete("tree"); });
    openMenu();
  }

  DTD.ui = { init, refresh, onEvents, layout };
})(typeof globalThis !== "undefined" ? globalThis : this);
