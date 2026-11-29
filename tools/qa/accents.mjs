// Clicks through the accent demo at an entry and during a flight: reload, errors, frame hitch, contrast.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const PLAYWRIGHT_FALLBACK =
  '/tmp/claude-1000/-home-berke-Desktop-Projects/6a49888a-62e2-4ff7-b1fe-b7d8f2a9f352/scratchpad/shooter/node_modules/playwright-core';
const { chromium } = require(process.env.PW_CORE ?? PLAYWRIGHT_FALLBACK);
const OUT_DIR =
  '/tmp/claude-1000/-home-berke-Desktop-Projects/6a49888a-62e2-4ff7-b1fe-b7d8f2a9f352/scratchpad/shots3';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// Viewport heights from the top: a London entry and the London flight.
const STOPS = { entry: 7.95, flight: 2.6 };

const browser = await chromium.launch({
  executablePath: '/usr/bin/brave-browser',
  headless: true,
  args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=gl', '--no-first-run'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
let navigations = 0;
page.on('pageerror', (error) => errors.push(error.message));
page.on('console', (message) => {
  if (message.type() === 'error') {
    errors.push(message.text());
  }
});
page.on('framenavigated', () => {
  navigations += 1;
});
await page.goto('http://localhost:3300', { waitUntil: 'networkidle' });
await sleep(2500);
const baseline = navigations;

// Sequential on purpose: each click must be observed on its own.
for (const [label, heights] of Object.entries(STOPS)) {
  await page.evaluate((y) => window.scrollTo({ top: y, behavior: 'instant' }), heights * 900);
  await sleep(1500);
  const buttons = await page.$$(
    '[class*="accent"] button, [data-accent-choice], [class*="accent"] [role="radio"]',
  );
  for (const [index, button] of buttons.entries()) {
    await page.evaluate(() => {
      window.__deltas = [];
      let last = performance.now();
      const tick = (now) => {
        window.__deltas.push(now - last);
        last = now;
        window.__raf = requestAnimationFrame(tick);
      };
      window.__raf = requestAnimationFrame(tick);
    });
    await sleep(200);
    await button.click();
    await sleep(900);
    const result = await page.evaluate(() => {
      cancelAnimationFrame(window.__raf);
      const luminance = (colour) => {
        const [r, g, b] = colour
          .match(/[\d.]+/g)
          .slice(0, 3)
          .map((value) => {
            const channel = Number(value) / 255;
            return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
          });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const probe = document.createElement('span');
      probe.style.color = 'var(--color-beacon, var(--beacon))';
      document.body.append(probe);
      const accent = getComputedStyle(probe).color;
      probe.style.color = 'var(--color-ink, var(--ink))';
      const ink = getComputedStyle(probe).color;
      probe.remove();
      const [light, dark] = [luminance(accent), luminance(ink)].sort((a, b) => b - a);
      return {
        accent: document.documentElement.dataset.accent ?? null,
        colour: accent,
        contrastOnInk: ((light + 0.05) / (dark + 0.05)).toFixed(1),
        worstFrame: Math.max(...window.__deltas).toFixed(1),
        over17: window.__deltas.filter((delta) => delta > 17.7).length,
        frames: window.__deltas.length,
      };
    });
    await page.screenshot({ path: `${OUT_DIR}/accent-${label}-${index}.png` });
    console.log(JSON.stringify({ at: label, button: index, ...result }));
  }
}
console.log(JSON.stringify({ reloads: navigations - baseline, errors }));
await browser.close();
