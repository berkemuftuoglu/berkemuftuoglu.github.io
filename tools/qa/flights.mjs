// Frame times and shots through both travel spans, by day and by night, at both sizes.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const PLAYWRIGHT_FALLBACK =
  '/tmp/claude-1000/-home-berke-Desktop-Projects/6a49888a-62e2-4ff7-b1fe-b7d8f2a9f352/scratchpad/shooter/node_modules/playwright-core';
const { chromium } = require(process.env.PW_CORE ?? PLAYWRIGHT_FALLBACK);
const OUT_DIR =
  '/tmp/claude-1000/-home-berke-Desktop-Projects/6a49888a-62e2-4ff7-b1fe-b7d8f2a9f352/scratchpad/shots3';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900, deviceScaleFactor: 1 },
  { name: 'mobile', width: 390, height: 844, deviceScaleFactor: 2 },
];
const CLOCKS = { day: '2026-11-29T08:30:00Z', night: '2026-11-29T20:30:00Z' };
// Page positions in viewport heights, a little wider than each travel span.
const FLIGHTS = { london: [2.0, 3.2], dubai: [8.2, 9.4] };
const SHOTS_PER_FLIGHT = 9;
const SCROLL_STEPS = 240;

const browser = await chromium.launch({
  executablePath: '/usr/bin/brave-browser',
  headless: true,
  args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=gl', '--no-first-run'],
});
// Sequential on purpose: one GPU, one measurement at a time.
for (const viewport of VIEWPORTS) {
  for (const [clock, iso] of Object.entries(CLOCKS)) {
    const context = await browser.newContext({
      viewport: { width: viewport.width, height: viewport.height },
      deviceScaleFactor: viewport.deviceScaleFactor,
    });
    await context.addInitScript(
      (offset) => {
        const RealDate = Date;
        class ShiftedDate extends RealDate {
          constructor(...values) {
            if (values.length === 0) {
              super(RealDate.now() + offset);
            } else {
              super(...values);
            }
          }
          static now() {
            return RealDate.now() + offset;
          }
        }
        window.Date = ShiftedDate;
      },
      new Date(iso).getTime() - Date.now(),
    );
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') {
        errors.push(message.text());
      }
    });
    await page.goto('http://localhost:3300', { waitUntil: 'networkidle' });
    await sleep(3000);
    await page.mouse.move(viewport.width / 2, viewport.height / 2);

    for (const [flight, [from, to]] of Object.entries(FLIGHTS)) {
      await page.evaluate(
        (y) => window.scrollTo({ top: y, behavior: 'instant' }),
        from * viewport.height,
      );
      await sleep(1500);
      await page.evaluate(() => {
        const state = { deltas: [], last: 0, running: true };
        const tick = (now) => {
          if (state.last !== 0) {
            state.deltas.push(now - state.last);
          }
          state.last = now;
          if (state.running) {
            requestAnimationFrame(tick);
          }
        };
        requestAnimationFrame(tick);
        window.__flight = state;
      });
      const perStep = ((to - from) * viewport.height) / SCROLL_STEPS;
      for (let i = 0; i < SCROLL_STEPS; i += 1) {
        await page.mouse.wheel(0, perStep);
        await sleep(16);
      }
      for (let i = 0; i < SCROLL_STEPS / 2; i += 1) {
        await page.mouse.wheel(0, -perStep * 2);
        await sleep(16);
      }
      const stats = await page.evaluate(() => {
        const state = window.__flight;
        state.running = false;
        const sorted = [...state.deltas].sort((a, b) => a - b);
        const at = (fraction) => sorted[Math.floor((sorted.length - 1) * fraction)];
        const canvas = document.querySelector('canvas');
        return {
          buffer: canvas ? `${canvas.width}x${canvas.height}` : 'none',
          frames: sorted.length,
          median: at(0.5).toFixed(1),
          p95: at(0.95).toFixed(1),
          p99: at(0.99).toFixed(1),
          worst: at(1).toFixed(1),
          over17: `${((sorted.filter((delta) => delta > 17.7).length / sorted.length) * 100).toFixed(1)}%`,
          over33: `${((sorted.filter((delta) => delta > 33.4).length / sorted.length) * 100).toFixed(1)}%`,
        };
      });
      console.log(JSON.stringify({ viewport: viewport.name, clock, flight, ...stats }));

      for (let i = 0; i < SHOTS_PER_FLIGHT; i += 1) {
        const position = from + ((to - from) * i) / (SHOTS_PER_FLIGHT - 1);
        await page.evaluate(
          (y) => window.scrollTo({ top: y, behavior: 'instant' }),
          position * viewport.height,
        );
        await sleep(1500);
        await page.screenshot({
          path: `${OUT_DIR}/fl-${clock}-${viewport.name}-${flight}-${i}.png`,
        });
      }
    }
    if (errors.length > 0) {
      console.log(JSON.stringify({ viewport: viewport.name, clock, errors }));
    }
    await context.close();
  }
}
await browser.close();
