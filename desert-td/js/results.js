// The end of a match: podium, awards, charts and the full table, drawn into #end.
(function (root) {
  "use strict";
  const DTD = root.DTD, D = DTD.data, S = DTD.sim;
  const $ = (id) => document.getElementById(id);
  const num = (v) => Math.round(v).toLocaleString("en-US");
  const esc = (t) => String(t).replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
  const dot = (p) => `<i class="dot" style="background:${D.COLORS[p.id % D.COLORS.length]}"></i>`;
  const still = root.matchMedia && root.matchMedia("(prefers-reduced-motion:reduce)").matches;
  let shown = null; // { s, me, pick }

  function heading(s, me) {
    const p = s.players[me], o = s.over, best = s.players[o.winner], ours = o.winner >= 0 && best.team === p.team, mates = S.allies(s, p).length;
    if (o.how === "survival") return ["The desert takes all", `The last gate broke on night ${o.night}.`];
    if (ours) return o.how === "wonder" ? ["The Wonder stands", best === p ? "All three stages survived the night." : `${best.name} finished it for your team.`]
      : ["The desert is yours", mates ? "Every enemy city has fallen." : "Every rival city has fallen."];
    if (o.how === "wonder") return ["Out-built", `${best.name} finished the Wonder on night ${o.night}.`];
    return ["Your city has fallen", mates ? `Your team lost its last gate on night ${o.night}.` : `The gate broke on night ${p.diedOn}. ${best.name} outlasted everyone.`];
  }

  function podium(s, me) {
    const sides = DTD.score.standings(s), ord = ["1st", "2nd", "3rd", "4th", "5th", "6th"];
    if (S.survival(s) && s.players.length === 1) {
      const best = shown.best;
      return `<div class="hero"><b data-to="${s.over.night}">0</b><span>nights held${best ? (s.over.night >= best ? ", your best so far" : `. Your best is ${best}`) : ""}</span></div>`;
    }
    const top = sides.slice(0, 3), look = top.length === 3 ? [top[1], top[0], top[2]] : top;
    let h = `<ol class="podium">${look.map((o) => `<li class="p${o.place}" style="--d:${still ? 0 : (top.length - o.place) * 0.55}s">
      <div class="who">${o.cities.map((p) => `<span class="${p.id === me ? "me" : ""}">${dot(p)}${esc(p.name)}</span>`).join("")}</div>
      <div class="step"><strong>${ord[o.place - 1]}</strong><b data-to="${o.cities.reduce((a, p) => a + S.value(p), 0)}">0</b><small>gold built</small></div></li>`).join("")}</ol>`;
    if (sides.length > 3) h += `<p class="rest">${sides.slice(3).map((o) => `${ord[o.place - 1]} ${o.cities.map((p) => esc(p.name)).join(", ")}`).join(" · ")}</p>`;
    return h;
  }

  function awards(s) {
    return `<h3>Awards</h3><ul class="awards">${DTD.score.awards(s).map((a) => `<li><b>${a.name}</b><span>${dot(s.players[a.player])}${esc(s.players[a.player].name)}</span><small>${num(a.value)} ${a.value === 1 ? a.what.replace("stages", "stage").replace("tiles", "tile") : a.what}</small></li>`).join("")}</ul>`;
  }

  // ---- charts --------------------------------------------------------------
  const nice = (v) => { let k = 1; while (k * 10 <= v) k *= 10; for (const m of [1, 1.5, 2, 3, 4, 5, 6, 8, 10]) if (m * k >= v) return m * k; };
  const short = (v) => v >= 10000 ? num(v / 1000) + "K" : num(v);
  const CHARTS = { value: [0, "City value", "Gold standing in towers, buildings, skills and Wonder, each morning"], hp: [1, "City health", "Each morning"] };

  function lines(el) {
    const s = shown.s, [col] = CHARTS[el.dataset.chart], w = el.clientWidth, h = 210, L = 44, T = 10, B = 24, RIGHT = 108;
    const rows = s.players.map((p) => ({ p, v: [col === 1 ? D.RULES.CITY_HP : 0].concat(p.stats.hist.map((q) => q[col])) }));
    const n = Math.max(2, ...rows.map((r) => r.v.length)), top = nice(Math.max(1, ...rows.flatMap((r) => r.v)));
    const X = (i) => L + (w - L - RIGHT) * i / (n - 1), Y = (v) => T + (h - T - B) * (1 - v / top);
    let g = "";
    for (const q of [0, 0.5, 1]) g += `<line class="grid" x1="${L}" x2="${w - RIGHT}" y1="${Y(top * q)}" y2="${Y(top * q)}"/><text x="${L - 6}" y="${Y(top * q) + 4}" text-anchor="end">${short(top * q)}</text>`;
    const every = Math.ceil(n / 7);
    for (let i = 0; i < n; i += every) g += `<text x="${X(i)}" y="${h - 6}" text-anchor="middle">${i ? i + 1 : "Night 1"}</text>`;
    // Names at the line ends, pushed apart so that they never overlap.
    const ends = rows.map((r) => ({ r, x: X(r.v.length - 1), y: Y(r.v[r.v.length - 1]) })).sort((a, b) => a.y - b.y);
    let last = -99; for (const e of ends) { e.ty = Math.max(e.y + 4, last + 15); last = e.ty; }
    let over = last - (h - B + 4); if (over > 0) for (const e of ends.slice().reverse()) { e.ty -= Math.max(0, over); const up = ends[ends.indexOf(e) - 1]; over = up ? up.ty + 15 - e.ty : 0; if (over <= 0) break; }
    for (const { p, v } of rows) g += `<polyline fill="none" stroke="${D.COLORS[p.id]}" stroke-width="${p.id === shown.me ? 3 : 2}" stroke-linejoin="round" stroke-linecap="round" points="${v.map((q, i) => X(i).toFixed(1) + "," + Y(q).toFixed(1)).join(" ")}"/>`;
    for (const e of ends) { const name = e.r.p.name; g += `<circle cx="${e.x}" cy="${e.y}" r="4" fill="${D.COLORS[e.r.p.id]}" stroke="var(--sand)" stroke-width="2"/>${e.x < w - RIGHT - 1 ? `<rect x="${w - RIGHT + 9}" y="${e.ty - 9}" width="10" height="10" rx="2" fill="${D.COLORS[e.r.p.id]}"/>` : ""}<text class="${e.r.p.id === shown.me ? "me" : ""}" x="${w - RIGHT + (e.x < w - RIGHT - 1 ? 23 : 9)}" y="${e.ty}">${esc(name.length > 12 ? name.slice(0, 11) + "…" : name)}</text>`; }
    el.innerHTML = `<svg width="${w}" height="${h}" role="img" aria-label="${CHARTS[el.dataset.chart][1]} by night. The numbers are in the table below.">${g}<line class="cross" y1="${T}" y2="${h - B}" hidden/></svg><div class="hint" hidden></div>`;
    const cross = el.querySelector(".cross"), hint = el.querySelector(".hint");
    el.onpointermove = (e) => {
      const i = Math.max(0, Math.min(n - 1, Math.round((e.clientX - el.getBoundingClientRect().left - L) / (w - L - RIGHT) * (n - 1))));
      cross.removeAttribute("hidden"); cross.setAttribute("x1", X(i)); cross.setAttribute("x2", X(i)); hint.hidden = false;
      hint.innerHTML = `<b>Night ${i + 1}</b>` + rows.filter((r) => r.v.length > i).sort((a, b) => b.v[i] - a.v[i]).map((r) => `<span>${dot(r.p)}${esc(r.p.name)}<b>${num(r.v[i])}</b></span>`).join("");
      hint.style.left = Math.max(0, Math.min(w - hint.offsetWidth, X(i) > w / 2 ? X(i) - hint.offsetWidth - 12 : X(i) + 12)) + "px";
    };
    el.onpointerleave = () => { cross.setAttribute("hidden", ""); hint.hidden = true; };
  }

  function damage() {
    const s = shown.s, p = s.players[shown.pick], all = Object.keys(D.TOWERS).filter((k) => !D.TOWERS[k].wall).map((k) => [D.TOWERS[k].name, p.stats.dmg[k] || 0]).sort((a, b) => b[1] - a[1]), top = Math.max(1, all[0][1]);
    const tabs = s.players.length > 1 ? `<div class="seg">${s.players.map((o) => `<button data-act="dmgOf" data-v="${o.id}" class="${o.id === p.id ? "on" : ""}">${esc(o.name)}</button>`).join("")}</div>` : "";
    return `<h3>Damage by tower</h3>${tabs}<div class="bars">${all.map(([k, v]) => `<span>${k}</span><div title="${k}: ${num(v)}"><u style="width:${(78 * v / top).toFixed(1)}%"></u><b>${num(v)}</b></div>`).join("")}</div>`;
  }

  function table(s, me) {
    const sum = DTD.score.sum, war = !S.survival(s), team = s.players.some((p) => S.allies(s, p).length) && war;
    const cols = [["Nights", (p) => p.alive ? s.over.night : p.diedOn], ["Kills", (p) => p.stats.kills], ["Health lost", (p) => p.stats.lost]]
      .concat(war ? [["Monsters sent", (p) => p.stats.sent], ["Damage to rivals", (p) => p.stats.dealt], ["Wonder", (p) => p.wonder.stage + " of 3"]] : [])
      .concat([["Gold earned", (p) => sum(p.stats.earned)], ["On towers", (p) => p.stats.spent.towers], ["On city", (p) => p.stats.spent.city], ["On skills", (p) => p.stats.spent.skills]])
      .concat(war ? [["On monsters", (p) => p.stats.spent.monsters]] : []).concat([["Longest route", (p) => p.stats.maze]]);
    const body = DTD.score.standings(s).flatMap((o) => o.cities.map((p) => `<tr class="${p.id === me ? "me" : ""}"><td>${o.place}</td><th scope="row">${dot(p)}${esc(p.name)}${team ? ` <small>team ${p.team + 1}</small>` : ""}</th>${cols.map(([, f]) => { const v = f(p); return `<td>${typeof v === "number" ? num(v) : v}</td>`; }).join("")}</tr>`));
    return `<h3>Every number</h3><div class="scroll"><table><thead><tr><th scope="col">#</th><th scope="col">City</th>${cols.map(([k]) => `<th scope="col">${k}</th>`).join("")}</tr></thead><tbody>${body.join("")}</tbody></table></div>`;
  }

  // Numbers run up from zero once their step has arrived.
  function countUp(el, wait) {
    const to = +el.dataset.to;
    if (still) { el.textContent = num(to); return; }
    const t0 = performance.now() + wait * 1000, f = (t) => {
      const q = Math.max(0, Math.min(1, (t - t0) / 900));
      el.textContent = num(to * (1 - (1 - q) * (1 - q) * (1 - q)));
      if (q < 1 && el.isConnected) requestAnimationFrame(f);
    };
    requestAnimationFrame(f);
  }

  // opts: { buttons: html, note: html, best: longest survival so far }
  function show(s, me, opts) {
    shown = { s, me, pick: me, best: opts.best || 0 };
    const [head, by] = heading(s, me), e = $("end");
    e.innerHTML = `<div class="sheet"><h2>${head}</h2><p>${esc(by)}</p>${podium(s, me)}<div id="endNote">${opts.note || ""}</div>${awards(s)}
      ${Object.keys(CHARTS).map((k) => `<h3>${CHARTS[k][1]}</h3><p class="soft">${CHARTS[k][2]}</p><div class="chart" data-chart="${k}"></div>`).join("")}
      <div id="dmg">${damage()}</div>${table(s, me)}</div><div class="foot">${opts.buttons}</div>`;
    e.hidden = false; e.scrollTop = 0;
    e.querySelectorAll(".chart").forEach(lines);
    e.querySelectorAll("[data-to]").forEach((b) => { const li = b.closest("li"); countUp(b, li ? parseFloat(li.style.getPropertyValue("--d")) + 0.3 : 0.3); });
  }
  root.addEventListener("resize", () => { if (shown && !$("end").hidden) $("end").querySelectorAll(".chart").forEach(lines); });

  DTD.results = { show, esc, dot, damageOf(id) { shown.pick = id; $("dmg").innerHTML = damage(); } };
})(typeof globalThis !== "undefined" ? globalThis : this);
