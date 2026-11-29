// QA harness: screenshots, frame times, console/network errors, fallback runs.
// Usage: node run.mjs [--url http://localhost:3300] [--out <dir>] [--only shots|perf|fallbacks] [--headed]
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const args = process.argv.slice(2);
const getArg = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index === -1 ? fallback : args[index + 1];
};
const URL_UNDER_TEST = getArg('url', 'http://localhost:3300');
const OUT_DIR = getArg(
  'out',
  '/tmp/claude-1000/-home-berke-Desktop-Projects/6a49888a-62e2-4ff7-b1fe-b7d8f2a9f352/scratchpad/shots3',
);
const ONLY = getArg('only', 'all');
const HEADED = args.includes('--headed');
// Shifts the page clock so the real-sun lighting can be checked at other hours.
const AT = getArg('at', '');
const TAG = getArg('tag', '');
const BRAVE = getArg('brave', '/usr/bin/brave-browser');
const PLAYWRIGHT_FALLBACK =
  '/tmp/claude-1000/-home-berke-Desktop-Projects/6a49888a-62e2-4ff7-b1fe-b7d8f2a9f352/scratchpad/shooter/node_modules/playwright-core';

const require = createRequire(import.meta.url);
const loadPlaywright = () => {
  try {
    return require('playwright-core');
  } catch {
    return require(process.env.PW_CORE ?? PLAYWRIGHT_FALLBACK);
  }
};
const { chromium } = loadPlaywright();

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900, deviceScaleFactor: 1, isMobile: false },
  { name: 'mobile', width: 390, height: 844, deviceScaleFactor: 2, isMobile: true },
];
const SCROLL_STOPS = 16;
const GPU_FLAGS = [
  '--ignore-gpu-blocklist',
  '--enable-gpu',
  '--use-angle=gl',
  '--enable-gpu-rasterization',
  '--disable-brave-update',
  '--no-first-run',
  '--no-default-browser-check',
];
const NO_WEBGL_FLAGS = ['--disable-3d-apis', '--no-first-run', '--no-default-browser-check'];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const launch = ({ flags }) =>
  chromium.launch({ executablePath: BRAVE, headless: !HEADED, args: flags });

const openPage = async ({ browser, viewport, reducedMotion = false }) => {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: viewport.deviceScaleFactor,
    isMobile: viewport.isMobile,
    hasTouch: viewport.isMobile,
    reducedMotion: reducedMotion ? 'reduce' : 'no-preference',
  });
  if (AT !== '') {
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
      new Date(AT).getTime() - Date.now(),
    );
  }
  const page = await context.newPage();
  const problems = [];
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') {
      problems.push({ kind: `console.${message.type()}`, text: message.text() });
    }
  });
  page.on('pageerror', (error) => problems.push({ kind: 'pageerror', text: error.message }));
  page.on('requestfailed', (request) =>
    problems.push({
      kind: 'requestfailed',
      text: `${request.url()} ${request.failure()?.errorText}`,
    }),
  );
  page.on('response', (response) => {
    if (response.status() >= 400) {
      problems.push({ kind: 'http', text: `${response.status()} ${response.url()}` });
    }
  });
  await page.goto(URL_UNDER_TEST, { waitUntil: 'networkidle' });
  await sleep(2500);
  return { context, page, problems };
};

const readGpu = (page) =>
  page.evaluate(() => {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
    if (!gl) {
      return { webgl: false, renderer: null, vendor: null };
    }
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    return {
      webgl: true,
      renderer: info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
      vendor: info ? gl.getParameter(info.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
    };
  });

const readPageFacts = (page) =>
  page.evaluate(() => {
    const canvases = [...document.querySelectorAll('canvas')].map((canvas) => ({
      cssWidth: canvas.clientWidth,
      cssHeight: canvas.clientHeight,
      width: canvas.width,
      height: canvas.height,
    }));
    const text = document.body.innerText;
    const fonts = new Set();
    for (const element of document.querySelectorAll('h1,h2,h3,p,a,li,span,button')) {
      fonts.add(getComputedStyle(element).fontFamily.split(',')[0].trim());
    }
    const images = [...document.images].map((image) => ({
      src: image.currentSrc || image.src,
      alt: image.alt,
      loaded: image.complete && image.naturalWidth > 0,
      height: Math.round(image.getBoundingClientRect().height),
    }));
    return {
      title: document.title,
      h1: [...document.querySelectorAll('h1')].map((heading) => heading.innerText),
      scrollHeight: document.documentElement.scrollHeight,
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      wordCount: text.split(/\s+/).filter(Boolean).length,
      text,
      fonts: [...fonts],
      canvases,
      images,
      inlineSvgCount: document.querySelectorAll('svg').length,
      devicePixelRatio: window.devicePixelRatio,
    };
  });

const scrollStops = async (page) => {
  const { scrollHeight, innerHeight } = await page.evaluate(() => ({
    scrollHeight: document.documentElement.scrollHeight,
    innerHeight: window.innerHeight,
  }));
  const maxScroll = Math.max(0, scrollHeight - innerHeight);
  return Array.from({ length: SCROLL_STOPS }, (_, index) =>
    Math.round((maxScroll * index) / (SCROLL_STOPS - 1)),
  );
};

const takeShots = async ({ page, prefix }) => {
  const stops = await scrollStops(page);
  const files = [];
  // Sequential on purpose: each stop needs the page settled at that scroll offset.
  for (const [index, top] of stops.entries()) {
    await page.evaluate((y) => window.scrollTo({ top: y, behavior: 'instant' }), top);
    await sleep(1400);
    const file = path.join(OUT_DIR, `${TAG}${prefix}-${String(index).padStart(2, '0')}.png`);
    await page.screenshot({ path: file });
    files.push(file);
  }
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  return files;
};

const startRecorder = (page) =>
  page.evaluate(() => {
    const state = { deltas: [], longTasks: [], running: true, last: performance.now() };
    const tick = (now) => {
      state.deltas.push(now - state.last);
      state.last = now;
      if (state.running) {
        requestAnimationFrame(tick);
      }
    };
    requestAnimationFrame((now) => {
      state.last = now;
      requestAnimationFrame(tick);
    });
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          state.longTasks.push(Math.round(entry.duration));
        }
      }).observe({ entryTypes: ['longtask'] });
    } catch {
      state.longTasks = null;
    }
    window.__qaRecorder = state;
  });

const stopRecorder = (page) =>
  page.evaluate(() => {
    const state = window.__qaRecorder;
    state.running = false;
    const sorted = [...state.deltas].sort((a, b) => a - b);
    const at = (fraction) =>
      sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))] ?? 0;
    const total = state.deltas.reduce((sum, delta) => sum + delta, 0);
    const round = (value) => Math.round(value * 10) / 10;
    return {
      frames: sorted.length,
      seconds: round(total / 1000),
      averageFps: round((sorted.length / total) * 1000),
      medianMs: round(at(0.5)),
      p95Ms: round(at(0.95)),
      p99Ms: round(at(0.99)),
      worstMs: round(sorted.at(-1) ?? 0),
      percentOver16_7: round((sorted.filter((delta) => delta > 17.7).length / sorted.length) * 100),
      percentOver33: round((sorted.filter((delta) => delta > 33.4).length / sorted.length) * 100),
      longTasks: state.longTasks,
    };
  });

const measure = async ({ page, viewport, phase }) => {
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await sleep(800);
  await startRecorder(page);
  const { scrollHeight, innerHeight } = await page.evaluate(() => ({
    scrollHeight: document.documentElement.scrollHeight,
    innerHeight: window.innerHeight,
  }));
  const distance = Math.max(0, scrollHeight - innerHeight);
  const centre = { x: viewport.width / 2, y: viewport.height / 2 };
  await page.mouse.move(centre.x, centre.y);

  if (phase === 'idle') {
    await sleep(4000);
  }
  if (phase === 'scroll') {
    const steps = 360;
    const perStep = distance / steps;
    for (let i = 0; i < steps; i += 1) {
      await page.mouse.wheel(0, perStep);
      await sleep(16);
    }
    await sleep(600);
    for (let i = 0; i < steps / 2; i += 1) {
      await page.mouse.wheel(0, -perStep * 2);
      await sleep(16);
    }
  }
  if (phase === 'pointer') {
    for (let i = 0; i < 300; i += 1) {
      const angle = (i / 300) * Math.PI * 6;
      await page.mouse.move(
        centre.x + Math.cos(angle) * viewport.width * 0.4,
        centre.y + Math.sin(angle) * viewport.height * 0.4,
      );
      await sleep(12);
    }
  }
  if (phase === 'scroll+pointer') {
    const steps = 300;
    const perStep = distance / steps;
    for (let i = 0; i < steps; i += 1) {
      const angle = (i / steps) * Math.PI * 8;
      await page.mouse.move(
        centre.x + Math.cos(angle) * viewport.width * 0.35,
        centre.y + Math.sin(angle) * viewport.height * 0.35,
      );
      await page.mouse.wheel(0, perStep);
      await sleep(14);
    }
  }
  await sleep(500);
  return stopRecorder(page);
};

const runGpuPass = async () => {
  const browser = await launch({ flags: GPU_FLAGS });
  const report = { mode: HEADED ? 'headed' : 'headless', viewports: {} };
  for (const viewport of VIEWPORTS) {
    const { context, page, problems } = await openPage({ browser, viewport });
    const entry = { gpu: await readGpu(page), facts: await readPageFacts(page) };
    if (ONLY === 'all' || ONLY === 'shots') {
      entry.shots = await takeShots({ page, prefix: viewport.name });
    }
    if (ONLY === 'all' || ONLY === 'perf') {
      entry.perf = {};
      for (const phase of ['idle', 'scroll', 'pointer', 'scroll+pointer']) {
        entry.perf[phase] = await measure({ page, viewport, phase });
      }
    }
    entry.problems = problems;
    await writeFile(path.join(OUT_DIR, `${viewport.name}-text.txt`), entry.facts.text);
    delete entry.facts.text;
    report.viewports[viewport.name] = entry;
    await context.close();
  }
  await browser.close();
  return report;
};

const runFallbackPass = async ({ name, flags, reducedMotion }) => {
  const browser = await launch({ flags });
  const report = {};
  for (const viewport of VIEWPORTS) {
    const { context, page, problems } = await openPage({ browser, viewport, reducedMotion });
    const facts = await readPageFacts(page);
    await writeFile(path.join(OUT_DIR, `${name}-${viewport.name}-text.txt`), facts.text);
    delete facts.text;
    report[viewport.name] = {
      gpu: await readGpu(page),
      facts,
      shots: await takeShots({ page, prefix: `${name}-${viewport.name}` }),
      problems,
    };
    await context.close();
  }
  await browser.close();
  return report;
};

await mkdir(OUT_DIR, { recursive: true });
const result = { url: URL_UNDER_TEST, at: new Date().toISOString() };
if (ONLY !== 'fallbacks') {
  result.gpu = await runGpuPass();
}
if (ONLY === 'all' || ONLY === 'fallbacks') {
  result.reducedMotion = await runFallbackPass({
    name: 'reduced',
    flags: GPU_FLAGS,
    reducedMotion: true,
  });
  result.noWebgl = await runFallbackPass({
    name: 'nowebgl',
    flags: NO_WEBGL_FLAGS,
    reducedMotion: false,
  });
}
const reportFile = path.join(OUT_DIR, `report-${ONLY}${HEADED ? '-headed' : ''}.json`);
await writeFile(reportFile, JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
console.log(`report: ${reportFile}`);
