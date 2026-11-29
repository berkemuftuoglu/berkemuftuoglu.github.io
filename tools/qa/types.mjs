// Checks each type-demo variant for clipped or overflowing text, flown and static, and shoots key panes.
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const PLAYWRIGHT_FALLBACK =
  '/tmp/claude-1000/-home-berke-Desktop-Projects/6a49888a-62e2-4ff7-b1fe-b7d8f2a9f352/scratchpad/shooter/node_modules/playwright-core';
const { chromium } = require(process.env.PW_CORE ?? PLAYWRIGHT_FALLBACK);
const OUT_DIR =
  '/tmp/claude-1000/-home-berke-Desktop-Projects/6a49888a-62e2-4ff7-b1fe-b7d8f2a9f352/scratchpad/shots3';
const BASE = 'http://localhost:3300';
const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900, deviceScaleFactor: 1 },
  { name: 'mobile', width: 390, height: 844, deviceScaleFactor: 2 },
];
const MODES = [
  { name: 'flown', flags: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=gl'] },
  { name: 'static', flags: ['--disable-3d-apis'] },
];
// Viewport heights from the top: hero, London name, Nossa entry, skills.
const KEY_STOPS = { hero: 0, place: 2.6, nossa: 7.95, skills: 11.45 };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const findClipped = () => {
  const offenders = [];
  const isShown = (element) => {
    let node = element;
    while (node && node !== document.body) {
      const style = getComputedStyle(node);
      if (
        style.visibility === 'hidden' ||
        style.display === 'none' ||
        Number(style.opacity) < 0.3
      ) {
        return false;
      }
      node = node.parentElement;
    }
    return true;
  };
  for (const element of document.querySelectorAll('h1,h2,h3,p,li,a,span,time')) {
    if (element.closest('.sr-only') || element.children.length > 0 || !element.textContent.trim()) {
      continue;
    }
    const rect = element.getBoundingClientRect();
    const onScreen = rect.bottom > 0 && rect.top < window.innerHeight && rect.width > 0;
    if (!onScreen || !isShown(element)) {
      continue;
    }
    if (rect.right > window.innerWidth + 1 || rect.left < -1) {
      offenders.push(
        `${element.textContent.trim().slice(0, 30)} [${Math.round(rect.left)}..${Math.round(rect.right)}]`,
      );
    }
  }
  return {
    offenders,
    pageOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    motion: document.documentElement.dataset.motion ?? 'off',
  };
};

// Sequential on purpose: one browser and one page at a time keeps the GPU run honest.
for (const mode of MODES) {
  const browser = await chromium.launch({
    executablePath: '/usr/bin/brave-browser',
    headless: true,
    args: [...mode.flags, '--no-first-run'],
  });
  for (const viewport of VIEWPORTS) {
    for (let type = 1; type <= 5; type += 1) {
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        deviceScaleFactor: viewport.deviceScaleFactor,
        isMobile: viewport.name === 'mobile',
      });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('console', (message) => {
        if (message.type() === 'error') {
          errors.push(message.text());
        }
      });
      await page.goto(`${BASE}/?type=${type}`, { waitUntil: 'networkidle' });
      await sleep(2500);
      const total = await page.evaluate(() => document.documentElement.scrollHeight);
      const found = new Set();
      let state = { pageOverflow: false, motion: 'off' };
      const steps = Math.ceil(total / (viewport.height * 0.5));
      for (let i = 0; i <= steps; i += 1) {
        await page.evaluate(
          (y) => window.scrollTo({ top: y, behavior: 'instant' }),
          i * viewport.height * 0.5,
        );
        await sleep(350);
        state = await page.evaluate(findClipped);
        state.offenders.forEach((offender) => found.add(offender));
      }
      if (mode.name === 'flown') {
        for (const [label, heights] of Object.entries(KEY_STOPS)) {
          await page.evaluate(
            (y) => window.scrollTo({ top: y, behavior: 'instant' }),
            heights * viewport.height,
          );
          await sleep(1500);
          await page.screenshot({
            path: path.join(OUT_DIR, `type${type}-${viewport.name}-${label}.png`),
          });
        }
      }
      const fonts = await page.evaluate(() => [
        ...new Set(
          [...document.querySelectorAll('h1,h3,p')].map((element) =>
            getComputedStyle(element).fontFamily.split(',')[0].trim(),
          ),
        ),
      ]);
      console.log(
        JSON.stringify({
          mode: mode.name,
          viewport: viewport.name,
          type,
          motion: state.motion,
          pageOverflow: state.pageOverflow,
          fonts,
          clipped: [...found],
          errors,
        }),
      );
      await context.close();
    }
  }
  await browser.close();
}
