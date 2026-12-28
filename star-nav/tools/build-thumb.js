// Makes thumb.png, the 1200x630 link preview, from the game itself. Needs Playwright.
//   node star-nav/tools/build-thumb.js
"use strict";
const path = require("path"), { chromium } = require("playwright");
(async () => {
  const b = await chromium.launch(), page = await b.newPage({ viewport: { width: 1200, height: 630 } });
  await page.addInitScript(() => localStorage.setItem("starNavProgress", JSON.stringify({ best: {}, misses: {}, welcomed: true })));
  await page.goto("file://" + path.join(__dirname, "../index.html") + "#explore");
  await page.evaluate(() => { const t = document.querySelector("#turn"); t.value = 20; t.dispatchEvent(new Event("input")); }); // late January
  await page.selectOption("#find", "Ori");
  await page.waitForTimeout(1500); // turn to Orion, load and fade in its picture
  await page.evaluate(() => { starNav.view.az -= 24; starNav.view.alt -= 5; dispatchEvent(new Event("resize")); });
  await page.addStyleTag({ content: `body > :not(#sky):not(#cover) { display: none !important; }
    #cover { position: fixed; left: 64px; bottom: 60px; width: 470px; text-shadow: 0 2px 20px #031013; }
    #cover h1 { font-size: 104px; line-height: 1; margin: 0 0 18px; } #cover p { font-size: 31px; line-height: 1.3; margin: 0; }` });
  await page.evaluate(() => {
    const d = document.createElement("div"); d.id = "cover";
    d.innerHTML = "<h1>Star Nav</h1><p>Learn the stars, then find your way by them</p>"; document.body.append(d);
  });
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(__dirname, "../thumb.png") });
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
