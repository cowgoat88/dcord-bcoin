// Hold-and-drag session in the sandbox. Usage: node tools/sandbox.mjs <desktop|phone> <outDir>
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
const [mode, out] = process.argv.slice(2), phone = mode === 'phone';
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const ctx = await browser.newContext(phone ? { ...devices['Pixel 7'] } : { viewport: { width: 1360, height: 820 } });
const page = await ctx.newPage(), errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text())); page.on('pageerror', (e) => errors.push(String(e)));
await page.goto('file://' + resolve('dist/index.html'));
const shot = (n) => page.screenshot({ path: `${out}/${mode}-${n}.png` });
await shot('0-start'); await page.click('#goSand');
await page.waitForFunction(() => window.__sand.scene.frame && window.__sand.state, null, { timeout: 60000 }); await page.waitForTimeout(1500); await shot('1-open');
const at = (p) => page.evaluate((p) => window.__sand.scene.project(p), p);
const cell = (p) => page.evaluate(([x, y]) => { const f = window.__sand.scene.frame, k = Math.floor(y / 2.5) * 256 + Math.floor(x / 2.5); return { z: f.z[k], h: f.h[k] }; }, p);
const cdp = await ctx.newCDPSession(page);
const ptr = async (type, p) => {
  if (phone) return cdp.send('Input.dispatchTouchEvent', { type: { down: 'touchStart', move: 'touchMove', up: 'touchEnd' }[type], touchPoints: type === 'up' ? [] : [{ x: p[0], y: p[1] }] });
  if (type === 'down') { await page.mouse.move(...p); return page.mouse.down(); }
  return type === 'move' ? page.mouse.move(...p) : page.mouse.up();
};
const drag = async (a, b, ms) => { // plan coordinates
  await ptr('down', await at(a)); const n = Math.ceil(ms / 80);
  for (let i = 1; i <= n; i++) { await ptr('move', await at([a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n])); await page.waitForTimeout(60); }
  await ptr('up');
};
// delay from press to visible ground movement, measured inside the page
const spot = [300, 100];
await page.evaluate(([x, y]) => {
  const s = window.__sand.scene, k = Math.floor(y / 2.5) * 256 + Math.floor(x / 2.5), z = s.frame.z[k], u = s.update.bind(s);
  let t0 = 0; addEventListener('pointerdown', () => { t0 = performance.now(); }, { once: true, capture: true });
  s.update = (f) => { u(f); if (t0 && !window.__delay && Math.abs(f.z[k] - z) > 0.01) window.__delay = performance.now() - t0; };
}, spot);
await ptr('down', await at(spot)); await page.waitForTimeout(900); await ptr('up');
console.log(mode, 'brush delay ms', Math.round(await page.evaluate(() => window.__delay ?? NaN)), 'hole', await cell(spot));
await page.getByRole('button', { name: 'Undo' }).click(); await page.waitForTimeout(400); console.log('after undo', await cell(spot));
if (phone) { // a pinch must move the camera and leave the ground alone
  const [x, y] = await at(spot), z = (await cell(spot)).z, cam = () => page.evaluate(() => window.__sand.scene.camera.position.toArray()), c0 = await cam();
  const t = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  await t('touchStart', [{ x, y, id: 0 }]); await page.waitForTimeout(80); await t('touchStart', [{ x, y, id: 0 }, { x: x + 60, y, id: 1 }]);
  for (let i = 1; i < 6; i++) { await t('touchMove', [{ x: x - 6 * i, y, id: 0 }, { x: x + 60 + 6 * i, y, id: 1 }]); await page.waitForTimeout(60); }
  await t('touchEnd', []); await page.waitForTimeout(500); const c1 = await cam();
  console.log('pinch: ground moved', Math.abs((await cell(spot)).z - z).toFixed(3), 'camera moved', Math.hypot(...c1.map((v, i) => v - c0[i])).toFixed(1));
}
// side channel off the river, then watch it take water
const river = await page.evaluate(() => { const f = window.__sand.scene.frame; let b = 0, y = 0; for (let j = 0; j < 128; j++) if (f.h[j * 256 + 60] > b) { b = f.h[j * 256 + 60]; y = (j + 0.5) * 2.5; } return [150, y]; });
const probe = [240, 95]; console.log('probe before', await cell(probe));
await drag(river, probe, 3500); await drag(probe, [330, 130], 3500); await page.waitForTimeout(9000);
console.log('probe after', await cell(probe)); await shot('2-channel');
await page.getByRole('button', { name: 'Raise' }).click();
await drag([river[0] + 25, river[1] - 28], [river[0] + 45, river[1] - 28], 2500); await shot('3-raise');
if (phone) await page.getByRole('button', { name: 'River', exact: true }).click();
await page.getByRole('button', { name: 'Send a surge' }).click(); await page.waitForTimeout(14000); await shot('4-surge');
console.log(await page.evaluate(() => { const f = window.__sand.scene.frame; let w = 0; f.h.forEach((h) => { if (h > 0.02) w++; }); return { wet: w / f.h.length, rate: window.__sand.state.rate }; }), 'errors', errors.length, errors.slice(0, 4));
await browser.close();
