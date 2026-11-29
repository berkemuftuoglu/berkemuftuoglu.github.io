// Shoots each place pane and each entry pane at the centre of its span, at 390 and 1440, and reports overlaps.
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

const browser = await chromium.launch({
  executablePath: '/usr/bin/brave-browser',
  headless: true,
  args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=gl', '--no-first-run'],
});
// Sequential on purpose: each pane must settle before it is shot.
for (const viewport of VIEWPORTS) {
  const page = await browser.newPage({
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: viewport.deviceScaleFactor,
  });
  await page.goto('http://localhost:3300', { waitUntil: 'networkidle' });
  await sleep(2500);
  const panes = await page.evaluate(() =>
    [...document.querySelectorAll('[data-span-start]')].map((pane) => {
      const rect = pane.getBoundingClientRect();
      return { top: rect.top + window.scrollY, height: rect.height };
    }),
  );
  for (const [index, pane] of panes.entries()) {
    const top = pane.top + pane.height / 2 - viewport.height / 2;
    await page.evaluate((y) => window.scrollTo({ top: y, behavior: 'instant' }), top);
    await sleep(1500);
    const overlaps = await page.evaluate((paneIndex) => {
      const pane = document.querySelectorAll('[data-span-start]')[paneIndex];
      const blocks = [...pane.querySelectorAll('h1,h2,h3,p,li,img,ul>li>span')].filter(
        (element) => {
          const rect = element.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0 && !element.closest('.sr-only');
        },
      );
      const found = [];
      blocks.forEach((a, i) => {
        blocks.slice(i + 1).forEach((b) => {
          if (a.contains(b) || b.contains(a)) {
            return;
          }
          const ra = a.getBoundingClientRect();
          const rb = b.getBoundingClientRect();
          const x = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
          const y = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
          if (x > 4 && y > 4) {
            found.push(
              `${a.tagName}:${(a.textContent || a.alt || '').trim().slice(0, 18)} x ${b.tagName}:${(b.textContent || b.alt || '').trim().slice(0, 18)} (${Math.round(x)}x${Math.round(y)})`,
            );
          }
        });
      });
      const reveal = getComputedStyle(pane).getPropertyValue('--reveal');
      return { reveal, found };
    }, index);
    await page.screenshot({
      path: `${OUT_DIR}/pane-${viewport.name}-${String(index).padStart(2, '0')}.png`,
    });
    console.log(JSON.stringify({ viewport: viewport.name, pane: index, ...overlaps }));
  }
  await page.close();
}
await browser.close();
