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
  const me = () => G(() => { const p = DTD.game.state.players[0]; return { towers: p.towers.length, buildings: p.buildings.length, gold: p.gold, night: DTD.game.state.night, phase: DTD.game.state.phase, skills: Object.keys(p.skills).length, queue: DTD.sim.queued(p), sent: p.stats.sent, tribute: p.tribute }; });

  await page.goto(url); await wait(400); await shot("1-title");
  await page.click("[data-act=new]"); await wait(300); await shot("2-start");
  await page.click('[data-k="tower:ballista"]');
  for (const [x, y] of [[5, 6], [6, 6], [7, 6]]) { await tile(x, y); await wait(120); }
  await page.click('[data-k="tower:mortar"]'); await tile(8, 6); await wait(150);
  assert.equal((await me()).towers, 4, "four towers placed by tapping");
  await page.click('[data-act=tab][data-k=city]'); await wait(700);
  await page.click('[data-k="building:house"]'); await tile(5, 16); await wait(150); await tile(8, 16); await wait(150);
  await shot("3-city");
  assert.equal((await me()).buildings, 2, "two houses built by tapping");
  await page.click("[data-act=tab][data-k=skills]"); await page.click('[data-k="t.ballista.r"]'); await wait(300);
  assert.equal((await me()).skills, 1, "skill bought");
  await shot("4-skills"); await page.click('#trees [data-k="city"]'); await wait(200); await shot("5-skills-city");
  await page.click("[data-act=closeSkills]");
  await page.click("[data-act=ready]"); await G(() => { DTD.game.speed = 3; }); await wait(2500); await shot("6-night");
  await page.waitForFunction(() => DTD.game.state.night === 2, null, { timeout: 60000 });
  // Skip ahead: give the city means, then use the real controls for the rest.
  await G(() => { const p = DTD.game.state.players[0]; p.gold = 3000; p.essence = 300; });
  await page.click('[data-act=tab][data-k=army]'); await wait(200); await page.click("[data-act=pickLair]"); await wait(700); await tile(9, 16); await wait(250);
  await page.click('[data-act=tab][data-k=army]'); await wait(200); await page.click('[data-act=queue][data-k=jackal][data-v="5"]'); await wait(200);
  assert.equal((await me()).queue, 5, "five jackals queued"); await shot("7-army");
  await page.click('[data-act=tab][data-k=rivals]'); await wait(200); await shot("8-rivals");
  await page.click('[data-act=tab][data-k=defend]'); await wait(700); await tile(5, 6); await wait(250); await shot("9-tower");
  await page.click("[data-act=ready]"); await wait(400);
  assert.ok((await me()).sent >= 5 && (await me()).tribute > 0, "army marched and tribute rose");
  await page.waitForFunction(() => DTD.game.state.night === 3, null, { timeout: 60000 });
  const before = await me();
  await page.reload(); await wait(300); await page.click("[data-act=resume]"); await wait(300);
  const after = await me();
  assert.equal(after.night, 3); assert.equal(after.towers, before.towers); assert.equal(after.skills, before.skills);
  // A crowded late night, drawn at 3x, for the frame rate.
  await G(() => {
    const s = DTD.game.state, p = s.players[0]; p.gold = 1e6; p.essence = 1e4; s.night = 14;
    const go = (type, args) => DTD.sim.apply(s, { player: 0, type, args });
    p.buildings.filter((b) => b.broken).forEach((b) => b.broken = false);
    ["workshop", "observatory", "bazaar", "well", "cistern", "house", "house", "bazaar", "well"].forEach((b, i) => go("build", { b, x: [4, 3, 10, 2, 11, 4, 9, 3, 10][i], y: i < 5 ? 16 : 17 }));
    for (let k = 0; k < 2; k++) p.buildings.forEach((b) => go("level", { id: b.id }));
    const T = ["ballista", "mortar", "spire", "mirror", "nest", "obelisk"];
    for (const y of [2, 4, 6, 8, 10, 12]) for (let x = 0; x < 14; x++) if (x !== ((y / 2) % 2 ? 0 : 13) && p.towers.length < 52) go("place", { t: T[(x + y) % 6], x, y });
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
  assert.deepEqual(errors, [], "no console errors");
  console.log(`${kind}: ok, ${fps.toFixed(0)} frames per second in a late night (software rendering)`);
  await b.close();
})().catch((e) => { console.error(kind + ": FAILED", e.message); process.exit(1); });
