import { createHash, randomUUID } from 'node:crypto';
import { constants, existsSync } from 'node:fs';
import { copyFile, link, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, posix, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fitWindow, launchPersistentChrome } from './browser.mjs';
import { capturedPixels, CLOSEUP, closeupVideo, slug } from './closeup.mjs';
import { colourBackground } from './closeup-frame.mjs';
import { readPicks, updatePicks } from './picks-file.mjs';
import { picksDocument } from './picks.mjs';
import { readJson } from './files.mjs';
import { expand, findRoot, loadWorkspace } from './workspace.mjs';

/* The toolbar, built as one classic script (npm run build:kit) so it runs on any site. */
export const TOOLBAR = fileURLToPath(new URL('../kit/dist/open.js', import.meta.url));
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
 * Hold a site's profile for one window at a time. The lock is a file that
 * holds its owner's pid from the moment it exists: it is written beside the
 * lock first and hard-linked into place, which either wins or fails whole.
 * A lock whose owner is no longer running (a Dolly that was killed) is
 * cleared on the next open; one whose owner cannot be read counts as held.
 * Returns the function that releases it.
 */
export async function lockProfile(profile, hostname) {
  const dir = join(dirname(profile), '.locks');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const lock = join(dir, `${basename(profile)}.lock`);
  const mine = join(dir, `.${basename(profile)}.${randomUUID()}`);
  await writeFile(mine, String(process.pid), { mode: 0o600 });
  try {
    for (let attempt = 0; ; attempt += 1) {
      try {
        await link(mine, lock);
        return async () => {
          if ((await readFile(lock, 'utf8').catch(() => '')) === String(process.pid)) await rm(lock, { force: true });
        };
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        const owner = Number(await readFile(lock, 'utf8').catch(() => ''));
        if (attempt === 0 && owner > 0 && !alive(owner)) {
          await clearStale(lock, owner);
          continue;
        }
        throw new Error(`Dolly already has a window open for ${hostname}. Close it first`, { cause: error });
      }
    }
  } finally {
    await rm(mine, { force: true });
  }
}

/** Move a dead owner's lock aside; if another Dolly took the lock in between, put theirs back. */
async function clearStale(lock, owner) {
  const aside = `${lock}.${randomUUID()}`;
  try {
    await rename(lock, aside);
  } catch {
    return;
  }
  if (Number(await readFile(aside, 'utf8').catch(() => '')) !== owner) await link(aside, lock).catch(() => {});
  await rm(aside, { force: true });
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

/** Reserve each output exclusively. A video and poster share the same stem. */
async function saveOpenFiles(dir, name, files) {
  let stem = slug(name);
  if (windowsDevice.test(stem)) stem = `closeup-${stem}`;
  for (let n = 1; ; n += 1) {
    const paths = [];
    try {
      for (const [ext, file] of files) {
        const path = join(dir, `${stem}${n === 1 ? '' : `-${n}`}.${ext}`);
        await copyFile(file, path, constants.COPYFILE_EXCL);
        paths.push(path);
      }
      return paths;
    } catch (error) {
      await Promise.all(paths.map((path) => rm(path)));
      if (error.code !== 'EEXIST') throw error;
    }
  }
}

export async function saveOpenPng(dir, png, name) {
  const bytes = Buffer.from(png, 'base64');
  pngDimensions(bytes);
  await mkdir(dir, { recursive: true });
  const temp = await mkdtemp(join(dir, '.dolly-'));
  const file = join(temp, 'capture.png');
  try {
    await writeFile(file, bytes);
    const [path] = await saveOpenFiles(dir, String(name ?? '').replace(/\.png$/i, ''), [['png', file]]);
    return { path };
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

async function saveOpenVideo(dir, { page, frame }, target, options, grab) {
  const { look = 'flat', size = 'landscape', padding, window: windowFrame, background: colour, backgroundPng } = options ?? {};
  if (!['flat', 'film'].includes(look) || !Object.hasOwn(CLOSEUP.sizes, size)) throw new Error('choose a video look and size from the toolbar');
  if (padding != null && (!Number.isFinite(padding) || padding < 0 || padding > CLOSEUP.maxPadding)) throw new Error(`choose a padding between 0 and ${CLOSEUP.maxPadding}`);
  let background;
  if (look === 'flat') {
    background = typeof colour === 'string' ? colourBackground(colour) : undefined;
    if (colour !== undefined && !background) throw new Error('choose a background from the toolbar');
    if (backgroundPng !== undefined) {
      background = Buffer.from(backgroundPng, 'base64');
      pngDimensions(background);
    }
  }
  const { x, y, width, height } = target ?? {};
  if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) throw new Error('pick a visible part of the page');
  const box = await pageRect(frame, { x, y, width, height });
  const main = page.mainFrame();
  const viewport = await main.evaluate(() => ({ w: innerWidth, h: innerHeight }));
  const toolbar = main.locator('[data-dolly-kit]');
  const setCapturing = (active) => toolbar.evaluateAll((hosts, hide) => {
    for (const host of hosts) host.toggleAttribute('data-dolly-capturing', hide);
  }, active);
  const source = {
    kind: 'page', size: viewport, maxDensity: maxScale,
    grab: (rect, scale) => grab(async () => {
      try {
        await setCapturing(true);
        const shot = await capture({ page, frame: main }, { x: rect.x, y: rect.y, width: rect.w, height: rect.h }, { scale });
        return capturedPixels(Buffer.from(shot.png, 'base64'), rect, shot.scale);
      } finally {
        await setCapturing(false).catch(() => {});
      }
    }),
  };
  await mkdir(dir, { recursive: true });
  const temp = await mkdtemp(join(dir, '.dolly-'));
  try {
    let reported = 0;
    const made = await closeupVideo({
      source, subject: { x: box.x, y: box.y, w: box.width, h: box.height }, look, size, padding, window: Boolean(windowFrame), background,
      out: join(temp, 'video.mp4'), loop: true,
      onProgress(done, total) {
        const percent = Math.floor(done * 100 / total);
        const bucket = Math.floor(percent / 5);
        if (bucket === reported) return;
        reported = bucket;
        void frame.evaluate((detail) => window.dispatchEvent(new CustomEvent('dolly:video-progress', { detail })), percent).catch(() => {});
      },
    });
    const [poster, path] = await saveOpenFiles(dir, `dolly-${look}`, [['png', made.poster], ['mp4', made.path]]);
    return { path, poster };
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

export function openOutputDir({ to, workspace, out }) {
  if (to) return expand(to);
  if (workspace || process.env.DOLLY_WORKSPACE || findRoot()) {
    return join(expand(out) ?? loadWorkspace({ workspace }).paths.out, 'closeups');
  }
  return join(homedir(), 'Downloads');
}

/** The site and app windows share the same capture and save operations. */
export function openHost({ host, dir, onSave, isClosing, picksFile = join(dir, 'picks.json') }) {
  const saved = [];
  const saves = new Set();
  const captures = new WeakMap();
  let videoPending = null;
  /* One capture at a time per page: each raises and restores that page's pixel ratio. */
  const queueCapture = (page, run) => {
    const pending = (captures.get(page) ?? Promise.resolve()).then(run, run);
    captures.set(page, pending);
    return pending;
  };
  const track = (pending) => {
    saves.add(pending);
    return pending.finally(() => saves.delete(pending));
  };
  const report = (path) => {
    saved.push(path);
    onSave?.(path);
  };
  const call = (source, operation, ...args) => {
  switch (operation) {
    case 'info':
      return { host, version, maxScale };
    case 'capture':
      return queueCapture(source.page, () => capture(source, ...args));
    case 'picks':
    case 'keep': {
      if (isClosing()) throw new Error('the Dolly window is closing');
      if (source.frame !== source.page.mainFrame()) throw new Error('Use picks from the main page.');
      /* Picks are kept per origin, so one window's list never shows another site's. */
      const origin = URL.parse(source.frame.url())?.origin ?? 'null';
      if (operation === 'picks') return picksDocument(readPicks(picksFile).picks.filter((pick) => URL.parse(pick.url)?.origin === origin));
      return track(updatePicks(picksFile, args[0], origin));
    }
    case 'save': {
      if (isClosing()) throw new Error('the Dolly window is closing');
      return track(saveOpenPng(dir, ...args).then(({ path }) => {
        report(path);
        return { path };
      }));
    }
    case 'video': {
      if (isClosing()) throw new Error('the Dolly window is closing');
      if (videoPending) throw new Error('Dolly is already saving a video');
      const [target, options] = args;
      videoPending = saveOpenVideo(dir, source, target, options, (run) => queueCapture(source.page, run)).then(({ path, poster }) => {
        report(poster);
        report(path);
        return { path };
      }).finally(() => { videoPending = null; });
      return track(videoPending);
    }
    default:
      throw new Error('unknown Dolly host operation');
  }
  };
  return { call, saved, finishSaves: () => Promise.allSettled(saves) };
}

export function installOpenHost() {
  Object.defineProperty(window, '__dollyHost', {
    value: Object.freeze({
      capture: (target, options) => window.__dollyOpen('capture', target, options),
      save: (png, name) => window.__dollyOpen('save', png, name),
      video: (target, options) => window.__dollyOpen('video', target, options),
      picks: () => window.__dollyOpen('picks'),
      keep: (pick) => window.__dollyOpen('keep', { action: 'keep', pick }),
      editPick: (change) => window.__dollyOpen('keep', change),
      info: () => window.__dollyOpen('info'),
    }),
  });
}

/**
 * Open a site in visible Chrome and keep the profile until the window closes.
 * Returns {context, page, profile, saved, closed, close}. Await closed to wait
 * for the last tab to close, or call close() to close the window yourself.
 */
export async function openSite({ url, fresh = false, viewport, dark = false, to, workspace, out, onSave, onNote, signal } = {}) {
  const site = siteUrl(url);
  const dir = openOutputDir({ to, workspace, out });
  let profile = openProfilePath(site);
  const unlock = await lockProfile(profile, site.hostname);
  let context;
  let disposable;
  let closing;
  const host = openHost({ host: 'dolly-open', dir, onSave, isClosing: () => Boolean(closing) });
  const { saved } = host;
  const closed = Promise.withResolvers();
  const close = () => closing ??= (async () => {
    try {
      await context?.close();
    } finally {
      signal?.removeEventListener('abort', stop);
      await host.finishSaves();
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

    await context.exposeBinding('__dollyOpen', host.call);
    await context.addInitScript(installOpenHost);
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
