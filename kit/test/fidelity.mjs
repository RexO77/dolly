import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import { extname, resolve, sep } from 'node:path';
import { launchHeadless } from '../../engine/browser.mjs';
import { proxyMiddleware } from '../src/capture/proxy.mjs';

const root = new URL('../../', import.meta.url);
const demoPort = process.env.DOLLY_KIT_DEMO_PORT ?? '5190';
const demoUrl = `http://localhost:${demoPort}`;
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };
const colors = { cors: '#3469ae', proxy: '#127a63', background: '#4f327e', svg: '#bd4e39', low: '#7c3c5d', high: '#2e6090', fallback: '#444444' };
const proxy = proxyMiddleware();

async function fixtureServer() {
  const rootPath = resolve(decodeURIComponent(root.pathname));
  const server = createServer((req, res) => proxy(req, res, async () => {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    const name = /^\/asset\/(\w+)\.svg$/.exec(pathname)?.[1];
    if (name && colors[name]) {
      const vector = `<svg xmlns="http://www.w3.org/2000/svg" width="56" height="56"><rect width="56" height="56" rx="9" fill="${colors[name]}"/><path d="M9 39 26 12 47 43Z" fill="#fff6da"/></svg>`;
      res.setHeader('content-type', 'image/svg+xml');
      if (name === 'cors') res.setHeader('access-control-allow-origin', '*');
      res.end(vector);
      return;
    }
    const file = resolve(rootPath, '.' + pathname);
    if (!file.startsWith(rootPath + sep) || !mime[extname(file)]) return res.writeHead(404).end();
    try {
      res.writeHead(200, { 'content-type': mime[extname(file)] }).end(await readFile(file));
    } catch {
      if (!res.headersSent) res.writeHead(404);
      res.end();
    }
  }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}

async function startDemo() {
  const running = await fetch(demoUrl, { signal: AbortSignal.timeout(1500) }).catch(() => null);
  if (running) {
    for (const file of ['index.html', 'styles.css', 'app.js', 'icon.svg']) {
      const local = await readFile(new URL(`examples/demo/app/${file}`, root));
      const response = file === 'index.html' ? running : await fetch(`${demoUrl}/${file}`, { signal: AbortSignal.timeout(1500) });
      const remote = Buffer.from(await response.arrayBuffer());
      if (!response.ok || !remote.equals(local)) {
        throw new Error(`Port ${demoPort} serves a different app. Set DOLLY_KIT_DEMO_PORT to a free port.`);
      }
    }
    return;
  }
  const child = spawn(process.execPath, ['examples/demo/app/serve.mjs'], {
    cwd: root, env: { ...process.env, PORT: demoPort }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error(`Wrenly did not start on port ${demoPort}.`)), 5000);
      child.once('error', reject);
      child.once('exit', code => reject(new Error(`Wrenly exited with code ${code} on port ${demoPort}.`)));
      child.stderr.on('data', data => process.stderr.write(data));
      child.stdout.once('data', () => {
        clearTimeout(timeout);
        resolve();
      });
      child.once('exit', () => clearTimeout(timeout));
      child.once('error', () => clearTimeout(timeout));
    });
    return child;
  } catch (error) {
    child.kill();
    throw error;
  }
}

async function measure(page, selector, { scale = 1, area = false, reference, expectedPage = page, origin = fixture.url } = {}) {
  const locator = page.locator(selector);
  const box = await locator.boundingBox();
  const rect = area ? { x: box.x + 12, y: box.y + 5, width: box.width - 28, height: box.height - 16 } : null;
  const result = await page.evaluate(async ({ selector, rect, scale, moduleUrl }) => {
    const { capture } = await import(moduleUrl);
    const { canvas, issues } = await capture(rect ?? document.querySelector(selector), { scale });
    return { png: canvas.toDataURL(), issues, width: canvas.width, height: canvas.height };
  }, { selector, rect, scale, moduleUrl: `${origin}/kit/src/capture/index.js` });
  const screenshot = rect
    ? await expectedPage.screenshot({ clip: rect, style: '[data-dolly-kit] { visibility: hidden; }' })
    : await expectedPage.locator(selector).screenshot();
  const { mad, edgeCapture, edgeChrome, edgeUpscaled, dimensions } = await page.evaluate(async ({ actual, expected, reference }) => {
    async function decode(src) {
      const img = new Image();
      img.src = src;
      await img.decode();
      return img;
    }
    const [a, b] = await Promise.all([decode(actual), decode(expected)]);
    const dims = [a.width, a.height, b.width, b.height];
    const width = Math.min(a.width, b.width);
    const height = Math.min(a.height, b.height);
    function rgb(image, resize = false) {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, width, height);
      if (resize) ctx.drawImage(image, 0, 0, width, height);
      else ctx.drawImage(image, 0, 0);
      return ctx.getImageData(0, 0, width, height).data;
    }
    const pa = rgb(a);
    const pb = rgb(b);
    let error = 0;
    for (let i = 0; i < pa.length; i += 4) {
      error += Math.abs(pa[i] - pb[i]) + Math.abs(pa[i + 1] - pb[i + 1]) + Math.abs(pa[i + 2] - pb[i + 2]);
    }
    function edge(pixels) {
      const luma = i => .2126 * pixels[i] + .7152 * pixels[i + 1] + .0722 * pixels[i + 2];
      let energy = 0;
      for (let y = 1; y < height; y += 1) {
        for (let x = 1; x < width; x += 1) {
          const i = 4 * (y * width + x);
          energy += (luma(i) - luma(i - 4)) ** 2 + (luma(i) - luma(i - 4 * width)) ** 2;
        }
      }
      return Math.sqrt(energy / (2 * (width - 1) * (height - 1)));
    }
    return {
      mad: error / (width * height * 3), dimensions: dims,
      edgeCapture: edge(pa), edgeChrome: edge(pb), edgeUpscaled: reference ? edge(rgb(await decode(reference), true)) : null,
    };
  }, { actual: result.png, expected: `data:image/png;base64,${screenshot.toString('base64')}`, reference });
  return {
    mad: Number(mad.toFixed(2)), edgeCapture, edgeChrome, edgeUpscaled,
    png: result.png, issues: result.issues, dimensions,
  };
}

const fixture = await fixtureServer();
const remote = await fixtureServer();
let demo;
let browser;
try {
  demo = await startDemo();
  browser = await launchHeadless({ args: ['--enable-webgl', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const context = await browser.newContext({ viewport: { width: 900, height: 820 }, deviceScaleFactor: 1, colorScheme: 'light' });
  const page = await context.newPage();
  page.on('pageerror', error => console.error(error.message));
  const url = `${fixture.url}/kit/test/fixtures/index.html?remote=${encodeURIComponent(remote.url)}`;
  await page.goto(url);
  await page.waitForSelector('html[data-ready]');
  await page.locator('#live-text').focus();
  await page.locator('#controls').hover({ position: { x: 20, y: 5 } });
  const rows = [];
  const results = new Map();
  for (const selector of ['#font', '#images', '#media', '#frames', '#frames iframe:first-child', '#effects', '#scroll', '#controls', '#shadow', '#theme', '#transformed', '#area']) {
    const result = await measure(page, selector, { area: selector === '#area' });
    results.set(selector, result);
    rows.push({ fixture: selector, 'scale': 1, 'MAD (0-255)': result.mad, 'pixels (capture / Chrome)': result.dimensions.join(' × '), issues: result.issues.join(' ') });
  }

  const wrenly = await context.newPage();
  await wrenly.goto(demoUrl);
  // Serve the browser modules on the demo origin with this test-only route.
  await wrenly.route(`${demoUrl}/kit/src/capture/**`, async route => {
    await route.fulfill({ contentType: 'text/javascript', body: await readFile(new URL(route.request().url().slice(demoUrl.length + 1), root)) });
  });
  for (const selector of ['.topbar', '.project']) {
    const result = await measure(wrenly, selector, { origin: demoUrl });
    rows.push({ fixture: `Wrenly ${selector}`, 'scale': 1, 'MAD (0-255)': result.mad, 'pixels (capture / Chrome)': result.dimensions.join(' × '), issues: result.issues.join(' ') });
  }
  const dense = await browser.newPage({ viewport: { width: 900, height: 820 }, deviceScaleFactor: 4, colorScheme: 'light' });
  await dense.goto(url);
  await dense.waitForSelector('html[data-ready]');
  const sharp = await measure(page, '#font', { scale: 4, reference: results.get('#font').png, expectedPage: dense });
  const responsive = await measure(page, '#images', { scale: 4, expectedPage: dense });
  rows.push({ fixture: '#images', scale: 4, 'MAD (0-255)': responsive.mad, 'pixels (capture / Chrome)': responsive.dimensions.join(' × '), issues: responsive.issues.join(' ') });
  rows.push({ fixture: '#font', scale: 4, 'MAD (0-255)': sharp.mad, 'pixels (capture / Chrome)': sharp.dimensions.join(' × '), issues: sharp.issues.join(' ') });
  console.table(rows);
  console.table([{
    '4x capture edge RMS': sharp.edgeCapture.toFixed(2), '4x Chrome edge RMS': sharp.edgeChrome.toFixed(2),
    '1x capture enlarged to 4x': sharp.edgeUpscaled.toFixed(2),
    'capture / Chrome': (sharp.edgeCapture / sharp.edgeChrome).toFixed(3),
  }]);
  assert.equal(sharp.dimensions[0], sharp.dimensions[2]);
  assert.equal(sharp.dimensions[1], sharp.dimensions[3]);
  assert.ok(Math.abs(sharp.edgeCapture / sharp.edgeChrome - 1) < .15, '4x text edge contrast must match Chrome within 15%.');
  assert.ok(sharp.edgeCapture > sharp.edgeUpscaled * 1.2, '4x text must be sharper than the enlarged 1x capture.');
  assert.ok(results.get('#frames').issues.some(issue => /cross-origin iframe/.test(issue)));
  assert.ok(!results.get('#images').issues.length, 'CORS and proxy assets should all embed.');
  assert.ok(!results.get('#media').issues.length, 'The running WebGL buffer and video frame should be readable.');
  assert.ok(responsive.mad < 1, 'High-density images must match Chrome at 4x.');
  for (const [fixture, { mad }] of results) {
    if (fixture !== '#frames') assert.ok(mad < 5, `${fixture} differs from Chrome by ${mad} RGB levels.`);
  }
  assert.deepEqual(results.get('#area').issues, []);
  assert.equal(await page.evaluate(() => document.querySelector('.scroller').scrollLeft), 26);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'live-text');
  await page.evaluate(async () => {
    const { capture } = await import('/kit/src/capture/index.js');
    const signal = AbortSignal.abort();
    try {
      await capture(document.querySelector('#font'), { signal });
      throw new Error('Capture ignored an aborted signal.');
    } catch (error) {
      if (error.name !== 'AbortError') throw error;
    }
    const { canvas, width, height } = await capture(document.querySelector('#font'), { scale: 8 });
    if (canvas.width !== width * 8 || canvas.height !== height * 8) throw new Error('Capture dimensions are incorrect at 8x.');
  });
} finally {
  await browser?.close();
  demo?.kill();
  fixture.server.close();
  remote.server.close();
}
