// Sensitivity check for the frame recorder: larger buffers must cost measurably more.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const PLAYWRIGHT_FALLBACK =
  '/tmp/claude-1000/-home-berke-Desktop-Projects/6a49888a-62e2-4ff7-b1fe-b7d8f2a9f352/scratchpad/shooter/node_modules/playwright-core';
const { chromium } = require(process.env.PW_CORE ?? PLAYWRIGHT_FALLBACK);
const HEADED = process.argv.includes('--headed');
const SIZES = [
  { width: 1440, height: 900, deviceScaleFactor: 1 },
  { width: 1920, height: 1080, deviceScaleFactor: 1 },
  { width: 1920, height: 1200, deviceScaleFactor: 2 },
];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const browser = await chromium.launch({
  executablePath: '/usr/bin/brave-browser',
  headless: !HEADED,
  args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=gl', '--no-first-run'],
});
// Sequential on purpose: one GPU, one measurement at a time.
for (const size of SIZES) {
  const context = await browser.newContext({
    viewport: { width: size.width, height: size.height },
    deviceScaleFactor: size.deviceScaleFactor,
  });
  const page = await context.newPage();
  await page.goto(process.argv[2] ?? 'http://localhost:3300', { waitUntil: 'networkidle' });
  await sleep(4000);
  const scrollHeight = await page.evaluate(() => document.documentElement.scrollHeight);
  await page.evaluate(() => {
    const state = { deltas: [], gpu: [], last: 0, running: true };
    const canvas = document.querySelector('canvas');
    const gl = canvas?.getContext('webgl2') ?? null;
    const tick = (now) => {
      if (gl) {
        // finish() blocks until the GPU has drained the frame just issued: a direct cost reading.
        const before = performance.now();
        gl.finish();
        state.gpu.push(performance.now() - before);
      }
      if (state.last !== 0) {
        state.deltas.push(now - state.last);
      }
      state.last = now;
      if (state.running) {
        requestAnimationFrame(tick);
      }
    };
    requestAnimationFrame(tick);
    window.__stress = state;
  });
  await page.mouse.move(size.width / 2, size.height / 2);
  for (let i = 0; i < 250; i += 1) {
    await page.mouse.wheel(0, scrollHeight / 250);
    await page.mouse.move(
      size.width / 2 + Math.sin(i / 8) * 300,
      size.height / 2 + Math.cos(i / 8) * 200,
    );
    await sleep(16);
  }
  const result = await page.evaluate(() => {
    const state = window.__stress;
    state.running = false;
    const sorted = [...state.deltas].sort((a, b) => a - b);
    const at = (fraction) => sorted[Math.floor((sorted.length - 1) * fraction)];
    const canvas = document.querySelector('canvas');
    return {
      gpuMedian: state.gpu.length
        ? [...state.gpu].sort((a, b) => a - b)[Math.floor(state.gpu.length / 2)].toFixed(1)
        : null,
      gpuP95: state.gpu.length
        ? [...state.gpu].sort((a, b) => a - b)[Math.floor(state.gpu.length * 0.95)].toFixed(1)
        : null,
      gpuWorst: state.gpu.length ? Math.max(...state.gpu).toFixed(1) : null,
      buffer: canvas ? `${canvas.width}x${canvas.height}` : 'none',
      frames: sorted.length,
      median: at(0.5).toFixed(1),
      p95: at(0.95).toFixed(1),
      worst: at(1).toFixed(1),
      over17: ((sorted.filter((d) => d > 17.7).length / sorted.length) * 100).toFixed(1),
      over33: ((sorted.filter((d) => d > 33.4).length / sorted.length) * 100).toFixed(1),
    };
  });
  console.log(JSON.stringify({ ...size, ...result }));
  await context.close();
}
await browser.close();
