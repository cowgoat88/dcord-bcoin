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
  })) for (const part of (process.env.PART || "easy stars position welcome").split(" ")) jobs[`${size}-${part}`] = [opt, part];
  await Promise.all(Object.entries(jobs).map(async ([name, [opt, part]]) => {
    const page = await (await b.newContext(opt)).newPage(), errors = [];
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    page.on("pageerror", (e) => errors.push(e.message));
    const shot = (s) => out && page.screenshot({ path: path.join(out, `${name}-${s}.png`) });
    const tap = (x, y) => (opt.hasTouch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
    await page.goto(url); await page.waitForTimeout(300); await shot("welcome");
    assert.match(await page.textContent("#sheetMeta"), /Drag to look/); await page.click("#sheetNo"); await shot("home");
    assert.equal(await page.locator('#levelList [data-open="1"]').count(), 1);

    // Taps a sky direction as a player would, dragging it into the clear area first.
    async function tapSky(kind, id) {
      for (let i = 0; i < 12; i++) {
        const p = await page.evaluate(([k, x]) => starNav.screenOf(k, x), [kind, id]);
        const { width: w, height: h } = opt.viewport, cx = w / 2, cy = h * 0.48;
        if (p && Math.abs(p[0] - cx) < w * 0.33 && Math.abs(p[1] - cy) < h * 0.17) {
          assert.equal(await page.evaluate(([x, y]) => document.elementFromPoint(x, y).id, p), "sky", id + " is covered");
          return tap(p[0], p[1]);
        }
        const dx = p ? Math.max(-w * 0.35, Math.min(w * 0.35, cx - p[0])) : w * 0.3;
        const dy = p ? Math.max(-h * 0.15, Math.min(h * 0.15, cy - p[1])) : 0;
        await page.mouse.move(cx - dx / 2, cy - dy / 2); await page.mouse.down();
        await page.mouse.move(cx + dx / 2, cy + dy / 2, { steps: 4 }); await page.mouse.up();
      }
      throw new Error("could not bring into view: " + id);
    }
    async function play(level, wrongAt = []) {
      const seen = {}; let first;
      for (let i = 0; i < 10; i++) {
        const q = await page.evaluate(() => { const r = starNav.round; return r.qs[r.i]; });
        const tag = `L${level + 1}-${q.mode}-${q.stage}`;
        if (i && !["north", "polaris", "south"].includes(q.kind)) { // the view turns to the next target
          for (let k = 0; k < 7; k++) {
            await page.waitForTimeout(100);
            if (q.kind === "con") assert.match(await page.textContent("#facing"), /^Azimuth \d{3}° [NESW]{1,2}, zenith angle \d+°$/);
          }
        }
        assert.equal(await page.isVisible("#facing"), ["con", "south"].includes(q.kind), "readout only where it belongs");
        if (!seen[tag]) { seen[tag] = 1; await page.waitForTimeout(60); await shot(tag); }
        if (i === 1 && q.mode !== "hop") { await page.click("#hint"); await page.waitForTimeout(750); await shot(`L${level + 1}-hint-${q.mode}`); }
        const wrong = wrongAt.includes(i);
        const now = await page.evaluate(() => ({ where: document.querySelector("#where").textContent, lst: starNav.lst }));
        if (!i) first = now;
        if (!["polaris", "south"].includes(q.kind)) assert.deepEqual(now, first, "same place, date and sky all round");
        else assert.ok(!now.where.includes(q.place), "the port stays secret");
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
          const c = Q.con[wrong ? (q.id === "UMi" ? "Dra" : "UMi") : q.id];
          await tapSky("vec", c.pts.reduce((a, v) => (v[2] > a[2] ? v : a)));
        }
        const r = await page.evaluate(() => starNav.round.results);
        assert.equal(r.length, i + 1, `${name} ${tag} ${q.id} not answered`);
        assert.equal(await page.isVisible("#hearNote"), q.kind !== "north");
        assert.equal(await page.textContent("#saidNote"), "", "spelling waits for the icon");
        if (i === 0 && q.kind !== "north") {
          await page.click("#hearNote"); assert.ok(await page.textContent("#saidNote")); await shot(`L${level + 1}-said`);
          if (q.kind === "hop") { await page.waitForFunction(() => !document.querySelector(".hear.on"), null, { timeout: 8000 }); assert.doesNotMatch(await page.textContent("#saidNote"), /no sound/); }
        }
        assert.equal(r[i], !wrong, `${name} ${tag} ${q.id}`);
        if (i < 2 || wrong) { await page.waitForTimeout(750); await shot(`L${level + 1}-answer${i}`); }
        await page.click("#next");
      }
      await shot(`L${level + 1}-done`);
    }

    async function navigation() {
      const top = () => page.evaluate(() => document.querySelector("#home").scrollTop);
      await page.click('[data-go="levels"]');
      if (opt.hasTouch) { // real finger swipes, starting on the title, a level and a locked level
        const cdp = await page.context().newCDPSession(page);
        for (const y of [150, 420, 700]) {
          await page.evaluate(() => document.querySelector("#home").scrollTo(0, 0));
          const touch = (type, dy) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: 150, y: y - dy }] });
          await touch("touchStart", 0);
          for (let k = 1; k <= 10; k++) { await touch("touchMove", 14 * k); await page.waitForTimeout(16); }
          await touch("touchEnd"); await page.waitForTimeout(150);
          assert.ok((await top()) > 80, "swipe from y=" + y + " must scroll the page");
        }
      } else { await page.mouse.move(200, 500); await page.mouse.wheel(0, 300); await page.waitForTimeout(200); assert.ok((await top()) > 80, "wheel scrolls"); }
      await page.evaluate(() => document.querySelector("#home").scrollTo(0, 9999)); await page.waitForTimeout(80); await shot("nav-levels-end");
      const last = await page.locator("#levelList li").last().boundingBox(), bar = await page.locator("#tabs").boundingBox();
      assert.ok(last.y + last.height <= bar.y, "last level clears the tab bar");
      const was = await top();
      await page.click('[data-go="progress"]'); await shot("nav-progress");
      await page.goBack(); assert.ok(await page.isVisible("#levelList")); assert.equal(await top(), was, "scroll position is kept");

      await page.click('#levelList [data-open="0"]'); await shot("nav-locked");
      assert.match(await page.textContent("#sheetText"), /Locked/); await page.click("#sheetNo");
      await page.click('#levelList [data-level="7"]'); await shot("nav-sheet"); await page.click("#sheetYes");
      await page.click("#mark"); await page.click("#next");
      const before = await page.evaluate(() => JSON.stringify([starNav.round.qs, starNav.round.i, starNav.round.score]));
      await page.goBack(); assert.ok(await page.isVisible("#resume"), "back leaves the round"); await page.waitForTimeout(80);
      await page.evaluate(() => document.querySelector("#home").scrollTo(0, 0)); await shot("nav-resume");
      await page.reload(); assert.match(await page.textContent("#resume"), /Resume Find north.*Question 2 of 10/s);
      await page.click("#resume");
      assert.equal(await page.evaluate(() => JSON.stringify([starNav.round.qs, starNav.round.i, starNav.round.score])), before, "same round after reload");
      const az = await page.evaluate(() => starNav.view.az); await page.click("#right");
      assert.ok(Math.abs(await page.evaluate((a) => Sky.turnTo(a, starNav.view.az), az) - 1) < 1e-6, "nudge turns 1 degree");
      const f = await page.evaluate(() => starNav.view.fov); await page.click("#zoomIn"); assert.ok(await page.evaluate(() => starNav.view.fov) < f);
      await shot("nav-round"); await page.click("#quit");

      await page.click('[data-go="explore"]'); await shot("nav-explore");
      assert.equal(await page.textContent("#where"), "", "no city left over from a round");
      const clips = []; page.on("request", (r) => { if (/audio/.test(r.url())) clips.push(r.url().split("/").pop()); });
      await page.evaluate(() => { window.played = []; document.addEventListener("x", () => 0); const p = Audio.prototype.play; HTMLMediaElement.prototype.play = function () { const r = p.call(this); r.then(() => played.push(this.duration)); return r; }; });
      for (const id of ["Ori", "Sco", "Vega"]) {
        await page.selectOption("#find", id); await page.waitForTimeout(800); await shot("nav-find-" + id);
        assert.ok(await page.evaluate((k) => { const v = k === "Vega" ? Quiz.star.Vega.v : Quiz.con[k].mid; return Sky.altAzOf(Sky.toLocal(Sky.skyMatrix(40, starNav.lst), v)).alt; }, id) > 14, id + " is up");
      }
      assert.deepEqual(clips, [], "nothing plays or loads by itself");
      assert.equal(await page.textContent("#saidInfo"), ""); await page.click("#hearInfo"); await page.waitForTimeout(500);
      assert.deepEqual([...new Set(clips)], ["vega.mp3"]); assert.ok(await page.evaluate(() => played.length === 1 && played[0] > 0.3 && played[0] < 3), "the clip plays");
      await page.waitForTimeout(1200); assert.equal(await page.locator(".hear .on").count(), 0, "button resets when it ends");
      await page.click('[data-go="progress"]'); await page.click("#reset"); await page.click("#sheetNo");
      assert.match(await page.textContent("#totals"), /8 of 10/, "keeping progress keeps it");
      await page.click("#reset"); await page.click("#sheetYes"); assert.match(await page.textContent("#totals"), /^0 of 10/);
    }
    const enabled = () => page.locator('#levelList [data-open="1"]').count();
    const start = async (i) => { await page.click(`#levelList button[data-level="${i}"]`); await page.click("#sheetYes"); };
    if (part === "welcome") {
      const isOpen = () => page.evaluate(() => document.querySelector("#sheet").open);
      const visit = async (data) => { await page.evaluate((d) => (d ? localStorage.setItem("starNavProgress", JSON.stringify(d)) : localStorage.clear()), data); await page.goto("about:blank"); await page.goto(url); };
      await page.reload(); assert.equal(await isOpen(), false, "shown once");
      for (const close of [() => page.keyboard.press("Escape"), () => tap(opt.viewport.width / 2, 12)]) {
        await visit(null); assert.equal(await isOpen(), true); await close(); await page.waitForTimeout(60);
        assert.equal(await isOpen(), false); await page.reload(); assert.equal(await isOpen(), false, "closing counts as seen");
      }
      await visit({ best: { signposts: 8 }, misses: {} }); assert.equal(await isOpen(), false, "not for existing players");
      await page.click('[data-go="progress"]'); await page.click("#reset"); await page.click("#sheetYes");
      await page.reload(); assert.equal(await isOpen(), false, "not after a reset");
      await visit(null); await page.click("#sheetYes");
      assert.equal(await page.evaluate(() => starNav.round.id), "signposts");
      await page.click("#quit"); const kept = await page.evaluate(() => JSON.stringify(JSON.parse(localStorage.starNavProgress).round.qs));
      await visit({ best: {}, misses: {}, round: await page.evaluate(() => JSON.parse(localStorage.starNavProgress).round) });
      assert.equal(await isOpen(), false, "not with a paused round");
      await page.click('[data-go="progress"]'); await page.click("#how"); await shot("how");
      assert.equal(await page.isVisible("#sheetNo"), false); await page.click("#sheetYes"); assert.ok(await page.isVisible("#totals"));
      assert.equal(await page.evaluate(() => JSON.stringify(JSON.parse(localStorage.starNavProgress).round.qs)), kept, "paused round is kept");
      if (opt.hasTouch) { await page.setViewportSize({ width: 360, height: 640 }); await visit(null); await shot("small");
        assert.ok(await page.evaluate(() => document.querySelector("#sheet").scrollHeight <= document.querySelector("#sheet").clientHeight), "fits a small phone"); }
      // Browsers that block storage must still play.
      await page.addInitScript(() => Object.defineProperty(window, "localStorage", { get() { throw new Error("blocked"); } }));
      await page.goto("about:blank"); await page.goto(url); await page.click("#sheetYes"); await play(0);
      assert.match(await page.textContent("#doneTitle"), /complete/); await page.click("#home2"); assert.equal(await enabled(), 2);
      assert.deepEqual(errors, []); console.log("ok " + name); return;
    }
    if (part === "position") {
      await page.evaluate(() => localStorage.setItem("starNavProgress", JSON.stringify({ best: { signposts: 8, pole: 8, winter: 8, summer: 8, keystars: 8 }, misses: {} })));
      await page.reload();
      assert.equal(await enabled(), 7, "Key stars opens Star-hopping and Find north");
      for (let i = 7; i < 10; i++) { await start(i); await play(i, [4]); await page.click("#home2"); }
      await page.reload(); assert.equal(await enabled(), 9);
      await navigation();
      assert.deepEqual(errors, []); console.log("ok " + name); return;
    }
    if (part === "easy") {
    await page.click("#resume"); await play(0, [2, 5, 8]);
    assert.match(await page.textContent("#doneTitle"), /7 of 10/);
    await page.click("#home2");
    assert.equal(await enabled(), 1, "7 of 10 must not unlock");
    } else {
      await page.evaluate(() => localStorage.setItem("starNavProgress", JSON.stringify({ best: { signposts: 8, pole: 8, winter: 8 }, misses: {} })));
      await page.reload();
    }
    for (let i = part === "easy" ? 0 : 3; i < (part === "easy" ? 3 : 7); i++) {
      await start(i); await play(i, i === 5 ? [3] : []);
      await page.click("#home2");
    }
    await page.reload();
    assert.equal(await enabled(), part === "easy" ? 4 : 8, "progress survives reload");
    if (part === "easy") { assert.deepEqual(errors, []); console.log("ok " + name); return; }
    await page.waitForTimeout(200); await shot("home-complete");

    await page.click('[data-go="explore"]'); await page.waitForTimeout(150);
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
