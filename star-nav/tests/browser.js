// Plays the game in Chromium. Usage: node tests/browser.js [screenshot folder]   (needs Playwright)
"use strict";
const { chromium } = require("playwright"), path = require("path"), assert = require("assert/strict");
const out = process.argv[2], url = "file://" + path.join(__dirname, "..", "index.html");
const L = require("../levels.js"), Q = require("../quiz.js");

// Star levels and position levels run side by side, on both screen sizes.
(async () => {
  const b = await chromium.launch(), jobs = {};
  for (const [size, opt] of Object.entries({
    phone: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
    desktop: { viewport: { width: 1280, height: 800 } },
  })) for (const part of ["stars", "position"]) jobs[`${size}-${part}`] = [opt, part];
  await Promise.all(Object.entries(jobs).map(async ([name, [opt, part]]) => {
    const page = await (await b.newContext(opt)).newPage(), errors = [];
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    page.on("pageerror", (e) => errors.push(e.message));
    const shot = (s) => out && page.screenshot({ path: path.join(out, `${name}-${s}.png`) });
    const tap = (x, y) => (opt.hasTouch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
    await page.goto(url); await page.waitForTimeout(300); await shot("home");
    assert.equal(await page.locator("#levelList button:enabled").count(), 1);

    // Taps a sky direction as a player would, dragging it into the clear area first.
    async function tapSky(kind, id) {
      for (let i = 0; i < 12; i++) {
        const p = await page.evaluate(([k, x]) => starNav.screenOf(k, x), [kind, id]);
        const { width: w, height: h } = opt.viewport, cx = w / 2, cy = h * 0.5;
        if (p && Math.abs(p[0] - cx) < w * 0.4 && Math.abs(p[1] - cy) < h * 0.2) return tap(p[0], p[1]);
        const dx = p ? Math.max(-w * 0.35, Math.min(w * 0.35, cx - p[0])) : w * 0.3;
        const dy = p ? Math.max(-h * 0.15, Math.min(h * 0.15, cy - p[1])) : 0;
        await page.mouse.move(cx - dx / 2, cy - dy / 2); await page.mouse.down();
        await page.mouse.move(cx + dx / 2, cy + dy / 2, { steps: 4 }); await page.mouse.up();
      }
      throw new Error("could not bring into view: " + id);
    }
    async function play(level, wrongAt = []) {
      const seen = {};
      for (let i = 0; i < 10; i++) {
        const q = await page.evaluate(() => { const r = starNav.round; return r.qs[r.i]; });
        const tag = `L${level + 1}-${q.mode}-${q.stage}`;
        assert.equal(await page.isVisible("#facing"), ["con", "south"].includes(q.kind), "readout only where it belongs");
        if (!seen[tag]) { seen[tag] = 1; await page.waitForTimeout(60); await shot(tag); }
        if (i === 1 && q.mode !== "hop") { await page.click("#hint"); await page.waitForTimeout(750); await shot(`L${level + 1}-hint-${q.mode}`); }
        const wrong = wrongAt.includes(i);
        if (q.mode === "north") {
          const az = (q.target + (wrong ? 40 : 1)) % 360;
          for (let k = 0; k < 60; k++) { // turn with the arrow keys, as a player without touch would
            const d = await page.evaluate((a) => Sky.turnTo(starNav.view.az, a), az);
            if (Math.abs(d) < 3) break;
            if (Math.abs(d) < 9) await page.keyboard.press("+");
            await page.keyboard.press(d > 0 ? "ArrowRight" : "ArrowLeft");
          }
          await page.click("#mark");
        } else if (q.mode === "polaris" || q.mode === "south") {
          const s = q.mode === "south" ? q.id : "Polaris";
          await tapSky("star", s);
          const za = parseFloat((await page.textContent("#facing")).match(/[\d.]+/)[0]);
          const lat = Math.round(q.mode === "south" ? za + Q.star[s].dec : 90 - za) + (wrong ? 9 : 0);
          await page.locator("#lat").fill(String(lat - 1)); await page.click("#more");
          assert.equal(await page.textContent("#latOut"), lat + "° N");
          await shot(`${tag}-ready`);
          await page.click("#submit");
        } else if (q.mode === "name") {
          const c = wrong ? await page.evaluate((id) => [...document.querySelectorAll("#choices button")].find((x) => x.dataset.id !== id && !x.disabled).dataset.id, q.id) : q.id;
          await page.click(`#choices button[data-id="${c}"]`);
        } else if (q.mode === "hop") {
          for (const n of wrong ? ["Polaris"] : Q.hop[q.id].path) await tapSky("star", n);
        } else if (q.kind === "star") {
          await tapSky("star", wrong ? (q.id === "Polaris" ? "Kochab" : "Polaris") : q.id);
        } else {
          const c = Q.con[wrong ? (q.id === "UMi" ? "Cas" : "UMi") : q.id];
          await tapSky("vec", c.pts.reduce((a, v) => (v[2] > a[2] ? v : a)));
        }
        const r = await page.evaluate(() => starNav.round.results);
        assert.equal(r.length, i + 1, `${name} ${tag} ${q.id} not answered`);
        assert.equal(r[i], !wrong, `${name} ${tag} ${q.id}`);
        if (i < 2 || wrong) { await page.waitForTimeout(750); await shot(`L${level + 1}-answer${i}`); }
        await page.click("#next");
      }
      await shot(`L${level + 1}-done`);
    }

    const enabled = () => page.locator("#levelList button:enabled").count();
    if (part === "position") {
      await page.evaluate(() => localStorage.setItem("starNavProgress", JSON.stringify({ best: { signposts: 8, pole: 8, winter: 8, summer: 8, keystars: 8 }, misses: {} })));
      await page.reload();
      assert.equal(await enabled(), 7, "Key stars opens Star-hopping and Find north");
      for (let i = 7; i < 10; i++) { await page.click(`#levelList button[data-level="${i}"]`); await play(i, [4]); await page.click("#home2"); }
      await page.reload(); assert.equal(await enabled(), 9);
      await page.evaluate(() => document.querySelector("#home").scrollTo(0, 9999)); await shot("home-position");
      assert.deepEqual(errors, []); console.log("ok " + name); return;
    }
    await page.click("#levelList button >> nth=0"); await play(0, [2, 5, 8]);
    assert.match(await page.textContent("#doneTitle"), /7 of 10/);
    await page.click("#home2");
    assert.equal(await page.locator("#levelList button:enabled").count(), 1, "7 of 10 must not unlock");
    for (let i = 0; i < 7; i++) {
      await page.click(`#levelList button[data-level="${i}"]`); await play(i, i === 5 ? [3] : []);
      await page.click("#home2");
    }
    await page.reload();
    assert.equal(await page.locator("#levelList button:enabled").count(), 8, "progress survives reload");
    await page.waitForTimeout(200); await shot("home-complete");

    await page.click("#explore"); await page.waitForTimeout(150);
    await tapSky("star", "Polaris");
    assert.equal(await page.textContent("#infoName"), "Polaris"); await shot("explore");
    const fov = await page.evaluate(() => starNav.view.fov);
    if (opt.hasTouch) {
      const cdp = await page.context().newCDPSession(page);
      const send = (type, d) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: d ? [{ x: 195 - d, y: 400, id: 1 }, { x: 195 + d, y: 400, id: 2 }] : [] });
      await send("touchStart", 40); await send("touchMove", 70); await send("touchMove", 100); await send("touchEnd");
    } else { await page.mouse.move(640, 400); await page.mouse.wheel(0, -300); await page.waitForTimeout(100); }
    assert.ok((await page.evaluate(() => starNav.view.fov)) < fov, "zoom");
    assert.deepEqual(errors, []);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    console.log("ok " + name);
  }));
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
