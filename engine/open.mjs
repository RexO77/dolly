import { createHash } from 'node:crypto';
import { constants, existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, posix, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fitWindow, launchPersistentChrome } from './browser.mjs';
import { CLOSEUP, slug } from './closeup.mjs';
import { readPicks, updatePicks } from './picks-file.mjs';
import { picksDocument } from './picks.mjs';
import { readJson } from './files.mjs';
import { expand, findRoot, loadWorkspace } from './workspace.mjs';

/* The toolbar, built as one classic script (npm run build:kit) so it runs on any site. */
const TOOLBAR = fileURLToPath(new URL('../kit/dist/open.js', import.meta.url));
const { version } = readJson(new URL('../package.json', import.meta.url));
const { maxDensity: maxScale, maxCapture } = CLOSEUP;
const windowsDevice = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

function siteUrl(url) {
  const site = URL.parse(url);
  if (!site || !['https:', 'http:'].includes(site.protocol)) {
    throw new Error('name a site with an HTTP or HTTPS URL, like https://example.com');
  }
  return site;
}

/** The data folder for this hostname. Paths and ports share the same Chrome profile. */
export function openProfilePath(url, { platform = process.platform, home = homedir(), env = process.env } = {}) {
  const { hostname } = siteUrl(url);
  const path = platform === 'win32' ? win32 : posix;
  let data = path.isAbsolute(env.XDG_DATA_HOME ?? '') ? env.XDG_DATA_HOME : path.join(home, '.local', 'share');
  if (platform === 'darwin') data = path.join(home, 'Library', 'Application Support');
  if (platform === 'win32') {
    data = path.isAbsolute(env.LOCALAPPDATA ?? '') ? env.LOCALAPPDATA : path.join(home, 'AppData', 'Local');
  }
  let name = encodeURIComponent(hostname).replace(/^\.+|\.+$/g, (dots) => '%2E'.repeat(dots.length));
  if (windowsDevice.test(name)) name = `%${name.charCodeAt(0).toString(16)}${name.slice(1)}`;
  if (name.length > 240) name = `%${createHash('sha256').update(hostname).digest('hex')}`;
  return path.join(data, 'dolly', 'profiles', name);
}

/** Whether a process is still running. */
function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

/**
 * Hold a site's profile for one window at a time. The lock is a folder
 * holding the owner's pid, so a lock left behind by a Dolly that was killed
 * is cleared on the next open instead of blocking it.
 */
async function lockProfile(profile, hostname) {
  const dir = join(dirname(profile), '.locks');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const lock = join(dir, basename(profile));
  for (let attempt = 0; ; attempt += 1) {
    try {
      await mkdir(lock, { mode: 0o700 });
      await writeFile(join(lock, 'pid'), String(process.pid));
      return () => rm(lock, { recursive: true, force: true });
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const pid = Number(await readFile(join(lock, 'pid'), 'utf8').catch(() => ''));
      if (attempt === 0 && (!pid || !alive(pid))) {
        await rm(lock, { recursive: true, force: true });
        continue;
      }
      throw new Error(`Dolly already has a window open for ${hostname}. Close it first`, { cause: error });
    }
  }
}

export async function forgetOpenProfile(url) {
  const profile = openProfilePath(url);
  const unlock = await lockProfile(profile, siteUrl(url).hostname);
  try {
    await rm(profile, { recursive: true, force: true });
  } finally {
    await unlock();
  }
  return profile;
}

/** Keep either side within Chrome's capture limit. */
export function captureScale({ width, height }, scale = 4) {
  if (![width, height, scale].every((n) => Number.isFinite(n) && n > 0)) {
    throw new Error('capture width, height and scale must be positive numbers');
  }
  return Math.min(scale, maxScale, maxCapture / Math.ceil(Math.max(width, height)));
}

function pngDimensions(png) {
  if (png.length < 33 || !png.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) {
    throw new Error('expected a PNG');
  }
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

/** Reserve each name atomically so simultaneous saves can never overwrite. */
export async function saveOpenPng(dir, png, name) {
  const bytes = Buffer.from(png, 'base64');
  pngDimensions(bytes);
  let stem = slug(String(name ?? '').replace(/\.png$/i, ''));
  if (windowsDevice.test(stem)) stem = `closeup-${stem}`;
  await mkdir(dir, { recursive: true });
  const temp = await mkdtemp(join(dir, '.dolly-'));
  const file = join(temp, 'capture.png');
  try {
    await writeFile(file, bytes);
    for (let n = 1; ; n += 1) {
      const path = join(dir, `${stem}${n === 1 ? '' : `-${n}`}.png`);
      try {
        await copyFile(file, path, constants.COPYFILE_EXCL);
        return { path };
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
    }
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

/** Translate from a frame's viewport through its embedding boxes. */
async function pageRect(frame, rect) {
  for (let parent = frame.parentFrame(); parent; parent = frame.parentFrame()) {
    const element = await frame.frameElement();
    try {
      const { x, y, sx, sy } = await element.evaluate((node) => {
        const box = node.getBoundingClientRect();
        const css = getComputedStyle(node);
        const sx = box.width / node.offsetWidth;
        const sy = box.height / node.offsetHeight;
        return {
          x: box.left + (node.clientLeft + parseFloat(css.paddingLeft)) * sx,
          y: box.top + (node.clientTop + parseFloat(css.paddingTop)) * sy,
          sx,
          sy,
        };
      });
      rect = { x: x + rect.x * sx, y: y + rect.y * sy, width: rect.width * sx, height: rect.height * sy };
    } finally {
      await element.dispose();
    }
    frame = parent;
  }
  return rect;
}

async function capture({ page, frame }, target, { scale: requested } = {}) {
  const { x, y, width, height } = target ?? {};
  if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) {
    throw new Error('capture takes a rectangle in viewport CSS pixels with positive width and height');
  }
  const clip = await pageRect(frame, { x, y, width, height });
  const scale = captureScale(clip, requested);
  const cdp = await page.context().newCDPSession(page);
  try {
    // Zero dimensions change the pixel ratio without overriding the native viewport.
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 0, height: 0, deviceScaleFactor: scale, mobile: false });
    const { scrollX, scrollY } = await page.mainFrame().evaluate(() => new Promise((done) => {
      requestAnimationFrame(() => requestAnimationFrame(() => done({ scrollX, scrollY })));
    }));
    const { data: png } = await cdp.send('Page.captureScreenshot', {
      format: 'png',
      clip: { ...clip, x: clip.x + scrollX, y: clip.y + scrollY, scale: 1 },
    });
    return { png, ...pngDimensions(Buffer.from(png, 'base64')), scale, issues: [] };
  } finally {
    try {
      await cdp.send('Emulation.clearDeviceMetricsOverride');
    } finally {
      await cdp.detach();
    }
  }
}

function outputDir({ to, workspace, out }) {
  if (to) return expand(to);
  if (workspace || process.env.DOLLY_WORKSPACE || findRoot()) {
    return join(expand(out) ?? loadWorkspace({ workspace }).paths.out, 'closeups');
  }
  return join(homedir(), 'Downloads');
}

/**
 * Open a site in visible Chrome and keep the profile until the window closes.
 * Returns {context, page, profile, saved, closed, close}. Await closed to wait
 * for the last tab to close, or call close() to close the window yourself.
 */
export async function openSite({ url, fresh = false, viewport, dark = false, to, workspace, out, onSave, onNote, signal } = {}) {
  const site = siteUrl(url);
  const dir = outputDir({ to, workspace, out });
  const picksFile = join(dir, 'picks.json');
  let profile = openProfilePath(site);
  const unlock = await lockProfile(profile, site.hostname);
  let context;
  let disposable;
  let closing;
  const saved = [];
  const saves = new Set();
  const captures = new WeakMap();
  const closed = Promise.withResolvers();
  const close = () => closing ??= (async () => {
    try {
      await context?.close();
    } finally {
      signal?.removeEventListener('abort', stop);
      await Promise.allSettled(saves);
      try {
        if (disposable) await rm(disposable, { recursive: true, force: true });
      } finally {
        await unlock();
      }
    }
  })().then(closed.resolve, closed.reject);
  const stop = () => { void close(); };

  try {
    if (fresh) {
      disposable = await mkdtemp(join(dirname(profile), '.fresh-'));
      profile = disposable;
    }
    context = await launchPersistentChrome(profile, {
      headless: false,
      viewport: null,
      /* The injected toolbar and its inline worker must run on sites with a strict Content-Security-Policy. */
      bypassCSP: true,
      handleSIGINT: false,
      handleSIGTERM: false,
      // Restore session cookies without opening old tabs before the bridge is ready.
      ignoreDefaultArgs: true,
      args: [
        `--user-data-dir=${profile}`,
        '--remote-debugging-pipe',
        '--no-startup-window',
        '--restore-last-session',
        '--no-first-run',
        '--no-default-browser-check',
        '--use-mock-keychain',
        '--password-store=basic',
        '--force-color-profile=srgb',
        '--disable-background-mode',
        '--disable-background-timer-throttling',
        '--disable-renderer-backgrounding',
        '--disable-backgrounding-occluded-windows',
      ],
      ...(dark ? { colorScheme: 'dark' } : {}),
    });
    context.once('close', () => queueMicrotask(stop));
    const watch = (tab) => tab.once('close', () => {
      if (context.pages().length === 0) stop();
    });
    context.on('page', watch);
    context.pages().forEach(watch);
    signal?.addEventListener('abort', stop, { once: true });

    await context.exposeBinding('__dollyOpen', (source, operation, ...args) => {
      switch (operation) {
        case 'info':
          return { host: 'dolly-open', version, maxScale };
        case 'capture': {
          const { page } = source;
          const run = () => capture(source, ...args);
          const pending = (captures.get(page) ?? Promise.resolve()).then(run, run);
          captures.set(page, pending);
          return pending;
        }
        case 'picks':
        case 'keep': {
          if (closing) throw new Error('the Dolly window is closing');
          if (source.frame !== source.page.mainFrame()) throw new Error('Use picks from the main page.');
          const { origin } = siteUrl(source.frame.url());
          if (operation === 'picks') return picksDocument(readPicks(picksFile).picks.filter((pick) => new URL(pick.url).origin === origin));
          const pending = updatePicks(picksFile, args[0], origin);
          saves.add(pending);
          return pending.finally(() => saves.delete(pending));
        }
        case 'save': {
          if (closing) throw new Error('the Dolly window is closing');
          const pending = saveOpenPng(dir, ...args).then(({ path }) => {
            saved.push(path);
            onSave?.(path);
            return { path };
          });
          saves.add(pending);
          return pending.finally(() => saves.delete(pending));
        }
        default:
          throw new Error('unknown Dolly host operation');
      }
    });
    await context.addInitScript(() => {
      Object.defineProperty(window, '__dollyHost', {
        value: Object.freeze({
          capture: (target, options) => window.__dollyOpen('capture', target, options),
          save: (png, name) => window.__dollyOpen('save', png, name),
          picks: () => window.__dollyOpen('picks'),
          keep: (pick) => window.__dollyOpen('keep', { action: 'keep', pick }),
          editPick: (change) => window.__dollyOpen('keep', change),
          info: () => window.__dollyOpen('info'),
        }),
      });
    });
    if (!existsSync(TOOLBAR)) throw new Error('the toolbar is not built; run `npm run build:kit` in the Dolly repo');
    await context.addInitScript({ path: TOOLBAR });

    const page = await context.newPage();
    if (signal?.aborted) stop();
    if (!closing && viewport) {
      const { warnings } = await fitWindow(page, viewport);
      warnings.forEach((warning) => onNote?.(warning));
    }
    if (!closing) await page.goto(site.href, { waitUntil: 'commit' });
    return { context, page, profile, saved, closed: closed.promise, close: async () => { await close(); await closed.promise; } };
  } catch (error) {
    const interrupted = closing || signal?.aborted;
    await close();
    await closed.promise;
    if (interrupted) return { profile, saved, closed: closed.promise, close };
    throw error;
  }
}
