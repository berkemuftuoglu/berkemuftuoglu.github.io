// Checks the throwable globe: grab state attribute, rotation while dragging, and return to course.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const PLAYWRIGHT_FALLBACK =
  '/tmp/claude-1000/-home-berke-Desktop-Projects/6a49888a-62e2-4ff7-b1fe-b7d8f2a9f352/scratchpad/shooter/node_modules/playwright-core';
const { chromium } = require(process.env.PW_CORE ?? PLAYWRIGHT_FALLBACK);
const OUT_DIR =
  '/tmp/claude-1000/-home-berke-Desktop-Projects/6a49888a-62e2-4ff7-b1fe-b7d8f2a9f352/scratchpad/shots3';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const readGlobe = (page) => page.evaluate(() => document.documentElement.dataset.globe ?? 'idle');

const browser = await chromium.launch({
  executablePath: '/usr/bin/brave-browser',
  headless: true,
  args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=gl', '--no-first-run'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto('http://localhost:3300', { waitUntil: 'networkidle' });
await page.screenshot({ path: `${OUT_DIR}/intro-0.3s.png` });
await sleep(700);
await page.screenshot({ path: `${OUT_DIR}/intro-1s.png` });
await sleep(3000);
await page.mouse.move(1000, 400);
await sleep(200);
const hover = await readGlobe(page);
await page.mouse.down();
const frameTimes = await page.evaluate(() => {
  window.__deltas = [];
  let last = performance.now();
  const tick = (now) => {
    window.__deltas.push(now - last);
    last = now;
    window.__raf = requestAnimationFrame(tick);
  };
  window.__raf = requestAnimationFrame(tick);
});
for (let i = 0; i < 30; i += 1) {
  await page.mouse.move(1000 - i * 14, 400 + i * 3);
  await sleep(10);
}
const grabbing = await readGlobe(page);
await page.screenshot({ path: `${OUT_DIR}/throw-dragging.png` });
await page.mouse.up();
await sleep(600);
await page.screenshot({ path: `${OUT_DIR}/throw-spinning.png` });
await sleep(6000);
await page.screenshot({ path: `${OUT_DIR}/throw-returned.png` });
const stats = await page.evaluate(() => {
  cancelAnimationFrame(window.__raf);
  const sorted = [...window.__deltas].sort((a, b) => a - b);
  return {
    frames: sorted.length,
    p95: sorted[Math.floor(sorted.length * 0.95)].toFixed(1),
    worst: sorted.at(-1).toFixed(1),
    over17: sorted.filter((delta) => delta > 17.7).length,
  };
});
console.log(
  JSON.stringify({ hover, grabbing, afterRelease: await readGlobe(page), frameTimes, stats }),
);
await browser.close();
