// Real browser windows play through a real server. Usage: node test/online.js [screenshot folder]
"use strict";
const { chromium, devices } = require("playwright"), assert = require("assert");
const { createServer } = require("../server/server.js"), out = process.argv[2];
(async () => {
  const srv = createServer({ away: 2500 }), base = `http://127.0.0.1:${await srv.listen(0, "127.0.0.1")}`, b = await chromium.launch(), errors = [];
  const person = async (name, phone) => {
    const ctx = await b.newContext(phone ? { ...devices["iPhone 13"], defaultBrowserType: undefined } : { viewport: { width: 1280, height: 800 } }), page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(name + ": " + e)); page.on("console", (m) => { if (m.type() === "error" && !/ERR_|Failed to load|WebSocket/.test(m.text())) errors.push(name + ": " + m.text()); });
    page.on("dialog", (d) => d.accept());
    return Object.assign(page, { who: name, shot: (n) => out && page.screenshot({ path: `${out}/online-${n}-${name}.png` }), g: (f, a) => page.evaluate(f, a) });
  };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (f, what, ms = 20000) => { const t = Date.now(); while (!(await f())) { if (Date.now() - t > ms) throw new Error("timed out: " + what); await wait(50); } };
  const place = async (p, key, x, y) => {
    await p.click(`[data-k="tower:${key}"]`); const [px, py] = await p.g(([x, y]) => { const r = document.getElementById("board").getBoundingClientRect(), t = r.width / 14; return [r.left + (x + 0.5) * t, r.top + (y + 0.5) * t]; }, [x, y]);
    await p.mouse.click(px, py);
  };
  const same = async (people, what) => { // same tick, same hash
    await until(async () => { room.flush(); const s = await Promise.all(people.map((p) => p.g(() => [DTD.game.state.tick, DTD.sim.hash(DTD.game.state)]))); return s.every((q) => q[0] === s[0][0] ? q[1] === s[0][1] : false); }, what);
  };

  const [ann, bo] = await Promise.all([person("Ann"), person("Bo", true)]);
  // Lobby: create, copy the code, join through the link, choose, start.
  await ann.goto(base); await ann.click("[data-act=online]"); await ann.click("[data-act=create]"); assert.ok(await ann.locator("#netNote", { hasText: "name" }).count());
  await ann.fill("#nick", "Ann"); await ann.click("[data-act=create]"); await ann.waitForSelector(".seats");
  assert.ok(await ann.locator("[data-act=startRoom]").isDisabled(), "nobody to play against yet");
  const link = ann.url(); assert.match(link, /#[A-Z]{5}$/);
  await bo.goto(link); await bo.fill("#nick", "Bo"); await bo.click("[data-act=join]"); await bo.waitForSelector(".seats"); await ann.locator(".seats b", { hasText: "Bo" }).waitFor();
  assert.ok(await bo.locator('[data-act=room][data-k=mode][data-v=ffa]').isDisabled(), "only the host chooses"); await ann.shot("1-lobby"); await bo.shot("1-lobby");
  await ann.click('[data-act=room][data-k=guided][data-v="false"]'); await ann.click('[data-act=room][data-k=speed][data-v="5"]'); await wait(200);
  await ann.click("[data-act=startRoom]"); await Promise.all([ann, bo].map((p) => p.waitForSelector("#title", { state: "hidden" })));
  const room = [...srv.rooms.values()][0], st = () => room.state;
  assert.ok(!(await ann.locator("#bPause").isVisible()), "no pause online"); assert.equal(await ann.locator("#ctl [data-act=speed]:visible").count(), 0);

  // Orders travel, and the rival's board is live.
  await place(ann, "ballista", 5, 5); await until(() => st().players[0].towers.length === 1, "order reached the server");
  await place(bo, "mortar", 7, 5); await until(() => ann.g(() => DTD.game.state.players[1].towers.length === 1), "Ann sees Bo's tower");
  await ann.click('#cities [data-v="1"]'); await wait(400); await ann.shot("2-watch"); await ann.click("[data-act=home]");
  // Ready can be taken back; the night starts when both are ready.
  await ann.click("#bReady"); await until(() => st().players[0].ready, "ready"); await wait(300); assert.equal(await ann.locator("#bReady").textContent(), "Not ready"); assert.ok(await bo.locator("#cities small", { hasText: "Ready" }).count(), "Bo sees who is ready"); await bo.shot("3-ready");
  await ann.click("#bReady"); await until(() => !st().players[0].ready, "taken back"); await ann.click("#bReady"); await bo.click("#bReady"); await until(() => st().phase === "night", "night");
  const t0 = Date.now(), k0 = st().tick; await wait(1500); const rate = (st().tick - k0) / (Date.now() - t0) * 1000; assert.ok(rate > 85 && rate < 115, "5x night, got " + rate.toFixed(0));
  await ann.shot("4-night"); await until(() => st().night === 2, "day 2", 40000);

  // A secret attack: invisible to the rival by day, marching at night.
  Object.assign(st().players[0], { gold: 4000, water: 100 }); st().players[0].buildings.push({ id: 9999, type: "lair", x: 1, y: 18, level: 2, broken: false, spent: 100 });
  for (const c of room.clients.values()) room.sync(c); await wait(500);
  await ann.click("[data-act=tab][data-k=army]"); await ann.click('[data-act=queue][data-k=jackal][data-v="5"]'); await until(() => st().players[0].queue.jackal === 5, "queued");
  await wait(300); assert.deepEqual(await bo.g(() => DTD.game.state.players[0].queue), {}, "Bo's page does not hold the plan");
  // Bo's page reloads in the middle of the day and comes back to the same city.
  await bo.reload(); await bo.click("[data-act=join]"); await bo.waitForSelector("#title", { state: "hidden" }); assert.equal(await bo.g(() => DTD.game.me), 1); assert.deepEqual(await bo.g(() => DTD.game.state.players[0].queue), {});
  await ann.click("#bReady"); await bo.click("#bReady"); await until(() => st().phase === "night", "second night"); await until(async () => (await bo.g(() => DTD.game.state.players[0].stats.sent)) === 5, "attack revealed");
  assert.equal(room.mismatches || 0, 0, "every hash matched");
  // Bo disappears: an AI takes over; Bo returns.
  await bo.goto("about:blank"); await until(() => st().players[1].ai === "turtle", "AI stands in"); await wait(300); await ann.shot("5-away");
  await bo.goto(link); await bo.click("[data-act=join]"); await bo.waitForSelector("#title", { state: "hidden" }); await until(() => !st().players[1].ai, "city handed back");
  // A broken connection reconnects by itself.
  [...srv.clients].forEach((c) => c.ws.terminate()); await until(() => room.clients.size === 2, "both reconnect"); await until(() => st().night === 3, "day 3", 40000);
  st().players[1].hp = 1; st().players[1].spawn = []; st().players[1].towers = []; st().players[1].flow = globalThis.DTD.path.field([]); for (const c of room.clients.values()) room.sync(c); await wait(300);
  await ann.click("#bReady"); await bo.click("#bReady"); await until(() => st() && st().over, "match over", 40000);
  await Promise.all([ann, bo].map((p) => p.waitForSelector("#end .podium"))); await wait(2000); await ann.shot("6-end"); await bo.shot("6-end");
  assert.ok(await ann.locator("#end h2", { hasText: "yours" }).count()); assert.ok(await bo.locator("#end h2", { hasText: "fallen" }).count());
  assert.equal(srv.scores.board().players[0].name, "Ann");
  // Rematch, then 2v2 with AI seats, and the board.
  await ann.click("[data-act=again]"); await ann.waitForSelector(".seats"); await bo.click("[data-act=again]"); await bo.waitForSelector(".seats");
  await ann.click('[data-act=room][data-k=mode][data-v=teams]'); await wait(200); await ann.locator("[data-act=fill]").first().click(); await wait(200); await ann.locator("[data-act=fill]").last().click(); await wait(300); await ann.shot("7-teams");
  await ann.click("[data-act=startRoom]"); await Promise.all([ann, bo].map((p) => p.waitForSelector("#title", { state: "hidden" }))); await wait(600);
  await ann.click("[data-act=tab][data-k=rivals]"); await wait(200); await ann.shot("8-team"); await ann.click('[data-act=gift][data-k="100"]'); await until(() => st().players[1].gold === 700, "gold arrived"); await until(() => bo.locator("#toast", { hasText: "Ann sent you 100 gold" }).count(), "Bo is told");
  await bo.shot("8-team");
  await ann.click('[data-act=menu]'); await ann.waitForSelector("#nick"); await until(() => st().players[0].ai === "turtle", "AI after leaving"); await ann.click("[data-act=back]"); await ann.click("[data-act=board]"); await ann.waitForSelector("#menu table"); await ann.shot("9-board");
  for (const p of [ann, bo]) assert.ok(await p.g(() => document.documentElement.scrollWidth - innerWidth) <= 0, "no sideways scroll");
  assert.deepEqual(errors, []); console.log("online: ok, night rate " + rate.toFixed(0) + " ticks a second"); await b.close(); await srv.close(); process.exit(0);
})().catch((e) => { console.error("online: FAILED", e.stack); process.exit(1); });
