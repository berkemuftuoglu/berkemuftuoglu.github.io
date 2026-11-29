// Shoots named page positions (in viewport heights) at both sizes, optionally with a shifted clock.
// Usage: node stops.mjs <tag> <comma-separated heights> [ISO time]
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const PLAYWRIGHT_FALLBACK =
  '/tmp/claude-1000/-home-berke-Desktop-Projects/6a49888a-62e2-4ff7-b1fe-b7d8f2a9f352/scratchpad/shooter/node_modules/playwright-core';
const { chromium } = require(process.env.PW_CORE ?? PLAYWRIGHT_FALLBACK);
const OUT_DIR =
  '/tmp/claude-1000/-home-berke-Desktop-Projects/6a49888a-62e2-4ff7-b1fe-b7d8f2a9f352/scratchpad/shots3';
const [tag, heightList, at] = process.argv.slice(2);
const heights = heightList.split(',').map(Number);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900, deviceScaleFactor: 1 },
  { name: 'mobile', width: 390, height: 844, deviceScaleFactor: 2 },
];

const browser = await chromium.launch({
  executablePath: '/usr/bin/brave-browser',
  headless: true,
  args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=gl', '--no-first-run'],
});
// Sequential on purpose: each position must settle before it is shot.
for (const viewport of VIEWPORTS) {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: viewport.deviceScaleFactor,
  });
  if (at !== undefined) {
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
      new Date(at).getTime() - Date.now(),
    );
  }
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(message.text());
    }
  });
  await page.goto('http://localhost:3300', { waitUntil: 'networkidle' });
  await sleep(2500);
  for (const position of heights) {
    await page.evaluate(
      (y) => window.scrollTo({ top: y, behavior: 'instant' }),
      position * viewport.height,
    );
    await sleep(1800);
    await page.screenshot({ path: `${OUT_DIR}/${tag}-${viewport.name}-${position}.png` });
  }
  const recap = await page.evaluate(() =>
    [...document.querySelectorAll('.pane-recap li')].map((item) => {
      const rect = item.getBoundingClientRect();
      return [
        Math.round(rect.left),
        Math.round(rect.top),
        Math.round(rect.right),
        Math.round(rect.bottom),
      ];
    }),
  );
  console.log(JSON.stringify({ viewport: viewport.name, errors, recapBoxesAtLastStop: recap }));
  await context.close();
}
await browser.close();
