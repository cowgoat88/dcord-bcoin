// Drives the real page. Usage: node test/browser.js desktop|phone [screenshot folder]
"use strict";
const { chromium, devices } = require("playwright");
const path = require("path"), assert = require("assert");
const kind = process.argv[2] || "desktop", out = process.argv[3];
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext(kind === "phone" ? { ...devices["iPhone 13"], defaultBrowserType: undefined } : { viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage(), errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error" && !/ERR_|Failed to load resource/.test(m.text())) errors.push(m.text()); });
  const url = "file://" + path.resolve(__dirname, "../index.html");
  const shot = async (n) => out && page.screenshot({ path: `${out}/${kind}-${n}.png` });
  const G = (f, a) => page.evaluate(f, a), wait = (ms) => page.waitForTimeout(ms);
  const tile = async (x, y) => {
    const p = await G(([x, y]) => { const c = document.getElementById("board"), r = c.getBoundingClientRect(), t = r.width / 14; const top = DTD.render.toTile(r.left + 2, r.top + 2)[1]; return [r.left + (x + 0.5) * t, r.top, t, r.height]; }, [x, y]);
    for (let py = p[1] + 3; py < p[1] + p[3]; py += p[2] / 3) { // find the row even while the view is scrolled
      const [tx, ty] = await G(([a, b]) => DTD.render.toTile(a, b), [p[0], py + p[2] / 6]);
      if (tx === x && ty === y) return page.mouse.click(p[0], py + p[2] / 6);
    }
    throw new Error("tile not on screen " + x + "," + y);
  };
  const spot = (x, y) => G(([x, y]) => { const r = document.getElementById("board").getBoundingClientRect(), t = r.width / 14; return [r.left + (x + 0.5) * t, r.top + (y + 0.5) * t]; }, [x, y]);
  const drag = async (x1, y1, x2, y2) => { const a = await spot(x1, y1), b = await spot(x2, y2); await page.mouse.move(...a); await page.mouse.down(); await page.mouse.move((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, { steps: 3 }); await page.mouse.move(...b, { steps: 3 }); await page.mouse.up(); await wait(200); };
  const seen = (q) => page.locator(q).count();
  const day = async (n) => { await G((n) => { const s = DTD.game.state; s.night = n; }, n); await wait(300); };
  const me = () => G(() => { const p = DTD.game.state.players[0]; return { towers: p.towers.filter((t) => !t.wall).length, dunes: p.towers.filter((t) => t.wall).length, buildings: p.buildings.length, gold: p.gold, night: DTD.game.state.night, phase: DTD.game.state.phase, skills: Object.keys(p.skills).length, queue: DTD.sim.queued(p), sent: p.stats.sent, tribute: p.tribute }; });

  await page.goto(url); await wait(400); await shot("1-title");
  await page.click("[data-act=new]"); await wait(300); await shot("2-start");
  assert.equal(await seen("[data-act=tab]"), 2, "day 1 shows two tabs");
  assert.equal(await seen(".tool"), 4, "day 1 shows the dune and three towers");
  await page.click('[data-k="tower:dune"]'); await drag(1, 4, 11, 4);
  assert.equal((await me()).dunes, 11, "one drag lays a line of dunes"); await shot("2b-dunes");
  await G(() => { DTD.game.state.players[0].gold = 900; });
  await page.click('[data-k="tower:ballista"]'); await tile(5, 4); await wait(150);
  { const m = await me(); assert.deepEqual([m.towers, m.dunes, m.gold], [1, 10, 900 - 65 + 10], "a tower built on a dune"); }
  await tile(3, 4); await wait(150); assert.equal((await me()).towers, 2, "another one"); 
  await page.keyboard.press("Escape"); await tile(8, 4); await wait(250); assert.ok(await page.locator("#body h2", { hasText: "Sand dune" }).count(), "dune card");
  await page.click("[data-act=sell]"); await wait(200); assert.equal((await me()).dunes, 8, "a dune can be sold");
  await page.click('[data-k="tower:ballista"]');
  for (const [x, y] of [[5, 6], [6, 6], [7, 6]]) { await tile(x, y); await wait(120); }
  await page.click('[data-k="tower:mortar"]'); await tile(8, 6); await wait(150);
  assert.equal((await me()).towers, 6, "four towers placed by tapping");
  await page.click('[data-act=tab][data-k=city]'); await wait(700);
  await page.click('[data-k="building:house"]'); await tile(5, 16); await wait(150); await tile(8, 16); await wait(150);
  await shot("3-city");
  assert.equal((await me()).buildings, 2, "two houses built by tapping");
  assert.equal(await seen(".tool"), 2, "day 1 shows houses and wells");
  await day(2); assert.equal(await seen("[data-act=tab]"), 3, "day 2 adds skills"); await G(() => { DTD.game.state.players[0].gold = 900; });
  await page.click("[data-act=tab][data-k=defend]"); await wait(700); await shot("3b-day2"); await tile(5, 6); await wait(300); await shot("3c-card");
  await page.click('.buy[data-k="t.ballista.r"]'); await wait(300);
  assert.equal((await me()).skills, 1, "skill bought on the tower card");
  await page.click("[data-act=tab][data-k=skills]"); await wait(200); await page.click('.node[data-k="t.ballista.a1"]'); await wait(300);
  assert.equal((await me()).skills, 2, "skill bought in the tree"); assert.equal(await seen("#trees button"), 5, "only trees in play are listed");
  await shot("4-skills"); await page.click('#trees [data-k="city"]'); await wait(200); await shot("5-skills-city");
  await page.click("[data-act=closeSkills]");
  await day(3); await page.click("[data-act=tab][data-k=city]"); await wait(300); assert.equal(await seen(".tool"), 4, "day 3 adds workshop and bazaar"); await shot("5b-day3");
  await day(4); assert.equal(await seen("[data-act=tab]"), 5, "day 4 adds monsters and rivals"); assert.equal(await seen("[data-act=wonder]"), 0, "no Wonder yet");
  await day(6); assert.equal(await seen("[data-act=wonder]"), 1, "day 6 adds the Wonder"); await shot("5c-day6");
  await day(1); await page.click("[data-act=tab][data-k=defend]"); await wait(600);
  await page.click("[data-act=ready]"); await G(() => { DTD.game.speed = 3; }); await wait(2500); await shot("6-night");
  await page.waitForFunction(() => DTD.game.state.night === 2, null, { timeout: 60000 });
  // Skip ahead: give the city means, then use the real controls for the rest.
  await G(() => { const p = DTD.game.state.players[0]; p.gold = 3000; DTD.game.state.opts.guided = false; });
  await page.click('[data-act=tab][data-k=army]'); await wait(200); await page.click("[data-act=pickLair]"); await wait(700); await tile(9, 16); await wait(250);
  await page.click('[data-act=tab][data-k=army]'); await wait(200); await page.click('[data-act=queue][data-k=jackal][data-v="5"]'); await wait(200);
  assert.equal((await me()).queue, 5, "five jackals queued"); await shot("7-army");
  await page.click('[data-act=tab][data-k=rivals]'); await wait(200); await shot("8-rivals");
  await page.click('[data-act=tab][data-k=defend]'); await wait(700); await tile(5, 6); await wait(250); await shot("9-tower");
  { const m = await me(); assert.ok(await page.locator("#body .buy").count() >= 2, "upgrade and skills are on the card"); assert.equal(await page.locator("#body .facts").count(), 0); assert.equal(m.phase, "day"); }
  await page.click("[data-act=ready]"); await wait(400);
  assert.ok((await me()).sent >= 5 && (await me()).tribute > 0, "army marched and tribute rose");
  await page.waitForFunction(() => DTD.game.state.night === 3, null, { timeout: 60000 });
  const before = await me();
  await page.reload(); await wait(300); await page.click("[data-act=resume]"); await wait(300);
  const after = await me();
  assert.equal(after.night, 3); assert.equal(after.towers, before.towers); assert.equal(after.skills, before.skills); assert.equal(after.dunes, before.dunes);
  // A crowded late night, drawn at 3x, for the frame rate.
  await G(() => {
    const s = DTD.game.state, p = s.players[0]; p.gold = 1e6; s.night = 14;
    const go = (type, args) => DTD.sim.apply(s, { player: 0, type, args });
    p.buildings.filter((b) => b.broken).forEach((b) => b.broken = false);
    ["workshop", "bazaar", "bazaar", "well", "well", "house", "house", "bazaar", "well"].forEach((b, i) => go("build", { b, x: [4, 3, 10, 2, 11, 4, 9, 3, 10][i], y: i < 5 ? 16 : 17 }));
    for (let k = 0; k < 2; k++) p.buildings.forEach((b) => go("level", { id: b.id }));
    const T = ["ballista", "mortar", "spire", "mirror", "nest", "obelisk"];
    for (const y of [2, 4, 6, 8, 10, 12]) for (let x = 0; x < 14; x++) if (x !== ((y / 2) % 2 ? 0 : 13) && p.towers.length < 76) go("place", { t: x % 3 ? "dune" : T[(x + y) % 6], x, y });
    p.towers.forEach((t, i) => { if (i % 2) go("tier", { id: t.id }); if (i % 4 === 1) go("tier", { id: t.id }); });
    p.wonder.stage = 2;
  });
  await wait(300); await shot("10-late-day");
  await page.click("[data-act=ready]"); await G(() => { DTD.game.speed = 3; }); await wait(700);
  await G(() => { const p = DTD.game.state.players[0]; for (let i = 0; i < 120; i++) p.spawn.push([["scarab", "mummy", "vulture", "djinn", "jackal", "sandworm"][i % 40 ? i % 5 : 5], 1]); p.spawnGap = 2; });
  await wait(3500);
  const fps = await G(() => new Promise((r) => { let n = 0; const t = performance.now(); const f = () => { n++; performance.now() - t > 2000 ? r(n / 2) : requestAnimationFrame(f); }; f(); }));
  await shot("11-late-night");
  const wide = await G(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(wide <= 0, "no sideways scroll");
  // The start screen remembers "Everything", and then nothing is hidden on day 1.
  await page.click("[data-act=menu]"); await wait(200); await page.click('[data-act=setup][data-k=all][data-v="1"]'); await shot("12-menu");
  await page.reload(); await wait(300); assert.ok(await page.locator('[data-act=setup][data-k=all][data-v="1"].on').count(), "choice remembered");
  await page.click("[data-act=new]"); await wait(300); assert.equal(await seen("[data-act=tab]"), 5, "everything from day 1"); assert.equal(await seen(".tool"), 7);
  // A save from version 1 opens.
  await G(() => { const s = JSON.parse(JSON.stringify(DTD.game.state)); s.v = 1; s.ev = []; s.players.forEach((p) => { p.essence = 10; }); DTD.game.stop(); DTD.game.state = null; localStorage.setItem("duneBastion.save.v1", JSON.stringify(s)); });
  await page.reload(); await wait(300); await page.click("[data-act=resume]"); await wait(300); assert.equal(await G(() => DTD.game.state.v), 3, "old save converted");
  // Watching: by hand by day, and on its own once the own gate is quiet at night.
  await G(() => { const g = DTD.game; g.start({ rivals: 2, difficulty: "normal", all: true }); DTD.ui.begin(); const s = g.state; while (s.night < 9) { s.players[0].ai = "turtle"; DTD.sim.step(s, DTD.ai.commands(s)); } s.players[0].ai = null; });
  await wait(300); assert.equal(await seen("#cities button"), 3, "a chip for each city");
  await page.click('#cities [data-v="1"]'); await wait(400);
  assert.equal(await G(() => DTD.view.me), 1); assert.ok(await page.locator("#watch").isVisible());
  { const t = await G(() => { const t = DTD.game.state.players[1].towers.find((t) => !t.wall && t.y < 13); return [t.x, t.y]; }); await tile(...t); await wait(250); }
  assert.ok(await page.locator("#body", { hasText: "of 3." }).count(), "a rival tower shows its tier"); assert.equal(await seen("#body .buy"), 0, "nothing to buy there");
  await shot("13-watch"); await page.click("[data-act=home]"); await wait(200); assert.equal(await G(() => DTD.view.me), 0);
  await page.click("[data-act=tab][data-k=rivals]"); await wait(200); await shot("14-rivals");
  await page.click("[data-act=ready]"); await wait(300);
  await G(() => { const p = DTD.game.state.players[0]; p.monsters = []; p.spawn = []; }); await wait(700);
  assert.notEqual(await G(() => DTD.view.me), 0, "the view follows the fight"); await shot("15-follow");
  // The own city falls: keep watching, then skip to the result.
  await G(() => { const s = DTD.game.state, p = s.players[0]; p.hp = 1; p.spawn = [["jackal", 1]]; p.towers = []; p.flow = DTD.path.field([]); DTD.game.speed = 3; });
  await page.waitForFunction(() => !DTD.game.state.players[0].alive, null, { timeout: 30000 }); await wait(300); await shot("16-fallen");
  await page.click("[data-act=skip]"); await wait(2600); assert.ok(await page.locator("#end .podium li").count() >= 2); await shot("17-end");
  await page.hover('.chart[data-chart="value"]'); await wait(100); assert.ok(await page.locator(".hint").first().isVisible(), "hover shows the night's numbers");
  if (out) { await G(() => { const e = document.getElementById("end"); e.scrollTop = e.querySelector(".chart").offsetTop - 80; }); await wait(200); await shot("18-charts"); await G(() => { const e = document.getElementById("end"); e.scrollTop = 1e5; }); await wait(200); await shot("19-table"); }
  assert.ok(await G(() => document.documentElement.scrollWidth - innerWidth) <= 0, "no sideways scroll at the end");
  // Survival, alone.
  await page.click("#end [data-act=menu]"); await wait(200); await page.click('[data-act=setup][data-v=survival]'); await wait(150); await shot("20-survival-menu");
  await page.click("[data-act=new]"); await wait(300); assert.equal(await seen("[data-act=tab]"), 3, "no monsters and no rivals tab"); assert.equal(await seen("#cities button"), 0);
  await G(() => { DTD.game.state.players[0].hp = 1; DTD.game.speed = 3; }); await wait(900); await page.click("[data-act=ready]");
  await page.waitForFunction(() => DTD.game.state.over, null, { timeout: 40000 }); await wait(1500); assert.ok(await page.locator("#end .hero").count()); await shot("21-survival-end");
  assert.deepEqual(errors, [], "no console errors");
  console.log(`${kind}: ok, ${fps.toFixed(0)} frames per second in a late night (software rendering)`);
  await b.close();
})().catch((e) => { console.error(kind + ": FAILED", e.message); process.exit(1); });
