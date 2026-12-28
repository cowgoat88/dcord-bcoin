// Plays the built page from disk in Chromium. Usage: node tools/browser.mjs <win|breach|phone> <outDir>
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
const [mode, out] = process.argv.slice(2);
const phone = mode === 'phone';
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const ctx = await browser.newContext(phone ? { ...devices['Pixel 7'] } : { viewport: { width: 1360, height: 820 } });
const page = await ctx.newPage(), errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto('file://' + resolve('dist/index.html'));
await page.click('#goDam');
await page.waitForFunction(() => window.__dam.scene.frame, null, { timeout: 60000 });
const shot = (n) => page.screenshot({ path: `${out}/${mode}-${n}.png` });
const tab = (n) => page.getByRole('tab', { name: n }).click();
const drag = async (a, b) => {
  const [p, q] = await page.evaluate(([a, b]) => [window.__dam.scene.project(a), window.__dam.scene.project(b)], [a, b]);
  if (phone) { // real touch events
    const cdp = await ctx.newCDPSession(page), pt = ([x, y]) => [{ x, y }];
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pt(p) });
    for (const f of [0.3, 0.6, 1]) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pt([p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f]) });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForTimeout(400); return;
  }
  await page.mouse.move(...p); await page.mouse.down(); await page.mouse.move((p[0] + q[0]) / 2, (p[1] + q[1]) / 2); await page.mouse.move(...q); await page.mouse.up();
  await page.waitForTimeout(400);
};
const slide = async (label, v) => { await page.getByLabel(label, { exact: true }).evaluate((e, v) => { e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); }, String(v)); await page.waitForTimeout(350); };
const state = () => page.evaluate(() => { const { phase, spent, rate, message, report } = window.__dam.state; return { phase, spent, rate, message, report }; });
await page.waitForTimeout(600); await shot('1-survey');
if (phone) {
  await tab('Dam'); await shot('2-dam');
}
// overhead view makes the drags land where intended
await page.evaluate(() => { const s = window.__dam.scene; s.camera.position.set(100, 420, 60); s.controls.enableDamping = false; s.controls.target.set(100, 0, 0); s.controls.update(); });
await page.waitForTimeout(300);
await tab('Dam'); await page.getByRole('button', { name: 'Draw axis' }).click(); await drag([440, 130], [440, 190]);
await tab('Divert'); await page.getByRole('button', { name: 'Conduit' }).click(); await slide('Diameter', 1.8); await shot('3-conduit');
await drag([378, 142], [486, 162]);
await page.getByRole('button', { name: 'Cofferdam' }).click(); await drag([390, 125], [390, 195]); await shot('4-diverted');
await tab('Dam');
await slide('Height', 10.4); await slide('Upstream slope', 3.8);
await page.getByLabel('Core', { exact: true }).selectOption({ index: 1 }); await page.waitForTimeout(300);
await page.getByLabel('Drain', { exact: true }).selectOption({ index: 2 }); await page.waitForTimeout(300);
await slide('Width', mode === 'breach' ? 5 : 20); await slide('Below dam crest', mode === 'breach' ? 1.5 : 2.6);
await page.waitForTimeout(1500);
await page.evaluate(() => { const s = window.__dam.scene; s.camera.position.set(300, 130, 170); s.controls.target.set(110, 0, 0); s.controls.update(); });
await page.waitForTimeout(400); await shot('5-design');
await page.getByRole('button', { name: 'Start construction' }).click();
await page.getByRole('button', { name: 'Max' }).click();
const t0 = Date.now(), f0 = await page.evaluate(() => window.__dam.scene.frames);
let last = '', mid = false;
while (Date.now() - t0 < (Number(process.env.LIMIT) || 170) * 1000) {
  const s = await state();
  if (s.phase !== last) { console.log(((Date.now() - t0) / 1000).toFixed(0) + 's', s.phase, '$' + Math.round(s.spent), s.message); await page.waitForTimeout(300); await shot('6-' + s.phase); last = s.phase; }
  if (s.phase === 'built') await page.getByRole('button', { name: 'Close the diversion' }).click();
  if (s.phase === 'full') await page.getByRole('button', { name: 'Send the design flood' }).click();
  if (!mid && s.phase === 'flood' && await page.evaluate(() => window.__dam.state.clock > 1500)) { mid = true; await shot('7-flood-peak'); }
  if (s.report) { console.log(s.report.title, '|', s.report.number, '|', s.report.stars, 'stars'); await page.waitForTimeout(6000); await shot('8-result'); break; }
  await page.waitForTimeout(500);
}
const sec = (Date.now() - t0) / 1000;
console.log(`fps ${((await page.evaluate(() => window.__dam.scene.frames)) - f0) / sec | 0} (software rendering), errors: ${errors.length}`, errors.slice(0, 5));
await browser.close();
