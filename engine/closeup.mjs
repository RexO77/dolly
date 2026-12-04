/**
 * Close-ups: one still of a part of the UI, made to post, that never runs
 * out of pixels. A live page is rendered again at whatever pixel ratio the
 * close-up needs (Chrome raises it on the open page), so text stays sharp at
 * any magnification. A screenshot from anywhere else (a native app, a
 * design file) has the pixels it has: the close-up never magnifies past
 * them, and says so when the subject fills less of the frame because of it.
 *
 * Two looks:
 *   flat   the subject, crisp and level, as a card on a background
 *   film   a launch film's hero shot: tilted in black, a thin focal plane,
 *          light falling off (engine/film)
 *
 *   closeup({source, subject?, look, width, height, background, window,
 *            padding, depth}) -> {frame, width, height, density, notes}
 *
 * A source (pageSource, imageSource) is the picture as a plane in CSS
 * pixels, `size` {w, h}, that can hand over any rect of itself at a given
 * density, up to `maxDensity` device pixels per CSS pixel.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, extname, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { launchHeadless } from './browser.mjs';
import { encoder, ffmpeg, frameCount, probe, requireTools } from './ffmpeg.mjs';
import { pickElements } from './pick-selector.mjs';
import { BACKDROPS } from './camera/grammar.mjs';
import { CLOSEUP, clampRect, closeupTiming, colourBackground, densityFor, filmCrop, filmView, flatPushScale, moveProgress, planFilm, planFlat, planFlatPush, renderFilmStill, renderFlat } from './closeup-frame.mjs';
import { visibleCrop } from './film/crop.mjs';
import { FILM } from './film/grammar.mjs';
import { shutterOffsets } from './film/shots.mjs';
import { WorkerPool } from './render.mjs';

export { CLOSEUP, edgeColour, planFilm, planFlat } from './closeup-frame.mjs';

/* ── Sizes and backgrounds ── */

/** `landscape`, `square`, `portrait` or `WxH` as [width, height]. */
export function parseSize(size = 'landscape') {
  if (CLOSEUP.sizes[size]) return CLOSEUP.sizes[size];
  const m = /^(\d+)x(\d+)$/.exec(size);
  if (!m) throw new Error(`a size is ${Object.keys(CLOSEUP.sizes).join(', ')} or WxH like 3840x2160, not "${size}"`);
  return [Number(m[1]), Number(m[2])];
}

/**
 * A background: a name (dusk, ink, paper, wash), one colour (`#1d1b22`), two
 * for a gradient (`#2a2733,#0f0e12`), or an image file, which fills the
 * frame. Returns what compose() takes.
 */
export function parseBackground(background = CLOSEUP.background, width, height) {
  if (Buffer.isBuffer(background)) {
    const size = pngSize(background);
    /* At the close-up's own size it is used as it is; any other size is scaled to cover the frame below. */
    if (size.w === width && size.h === height) return { image: decode(background, width, height) };
  }
  /* A PNG buffer at another size is scaled to cover the frame below, not returned as a gradient. */
  if (typeof background === 'object' && !Buffer.isBuffer(background)) return background;
  const colours = typeof background === 'string' ? colourBackground(background) : null;
  if (colours) return colours;
  const embedded = Buffer.isBuffer(background);
  if (embedded || /\.(png|jpe?g|webp|heic|tiff?)$/i.test(background)) {
    const input = embedded ? ['-f', 'png_pipe', '-i', '-'] : ['-i', background];
    const image = ffmpeg([...input, '-vf', `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height}`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], embedded ? { input: background } : {});
    return { from: [0, 0, 0], to: [0, 0, 0], vignette: 0, image: new Uint8Array(image.buffer, image.byteOffset, image.length) };
  }
  throw new Error(`a background is ${Object.keys(BACKDROPS).join(', ')}, a colour like #1d1b22, two like #2a2733,#0f0e12, or an image file, not "${background}"`);
}

/* ── Sources ── */

/** A PNG's pixel ratio from its pHYs chunk (a Retina screenshot says 144 dpi, so 2), or null. */
export function pngDensity(buffer) {
  if (buffer.length < 33 || buffer.toString('latin1', 1, 4) !== 'PNG') return null;
  for (let at = 8; at + 12 <= buffer.length;) {
    const length = buffer.readUInt32BE(at);
    const type = buffer.toString('latin1', at + 4, at + 8);
    if (type === 'pHYs' && buffer[at + 16] === 1) {
      const dpi = buffer.readUInt32BE(at + 8) * 0.0254;
      return Math.max(1, Math.round((dpi / 72) * 4) / 4);
    }
    if (type === 'IDAT' || type === 'IEND') return null;
    at += 12 + length;
  }
  return null;
}

/** Raw RGB from an image file or a PNG buffer. */
function decode(input, width, height) {
  const args = Buffer.isBuffer(input) ? ['-f', 'png_pipe', '-i', '-'] : ['-i', input];
  const raw = ffmpeg([...args, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], Buffer.isBuffer(input) ? { input } : {});
  if (raw.length !== width * height * 3) throw new Error(`the image decoded to ${raw.length} bytes, not ${width}x${height}`);
  return new Uint8Array(raw.buffer, raw.byteOffset, raw.length);
}

/** A PNG's width and height, from its header. */
const pngSize = (buffer) => ({ w: buffer.readUInt32BE(16), h: buffer.readUInt32BE(20) });

/** Turn a Chrome capture into the source's packed RGB rect. */
export function capturedPixels(png, rect, density) {
  const { w, h } = pngSize(png);
  return { data: decode(png, w, h), w, h, density, x: Math.round(rect.x * density), y: Math.round(rect.y * density) };
}

/** A packed RGB crop. */
function cropRgb(src, W, { x, y, w, h }) {
  const out = new Uint8Array(w * h * 3);
  for (let row = 0; row < h; row += 1) out.set(src.subarray(((y + row) * W + x) * 3, ((y + row) * W + x + w) * 3), row * w * 3);
  return out;
}

/**
 * A screenshot or any image file as a source. Its density is the pixels per
 * point it was taken at: a PNG's own pHYs (macOS writes 144 dpi on Retina),
 * else `density`, else 1. It can never give more than it has.
 */
export function imageSource(path, { density } = {}) {
  const buffer = readFileSync(path);
  const isPng = extname(path).toLowerCase() === '.png' && buffer.toString('latin1', 1, 4) === 'PNG';
  const { w, h } = isPng ? pngSize(buffer) : (({ width, height }) => ({ w: width, h: height }))(probe(path));
  const d = density ?? (isPng ? pngDensity(buffer) : null) ?? 1;
  let pixels;
  return {
    kind: 'image',
    size: { w: w / d, h: h / d },
    maxDensity: d,
    async grab(rect) {
      pixels ??= decode(isPng ? buffer : path, w, h);
      const x = Math.max(0, Math.floor(rect.x * d));
      const y = Math.max(0, Math.floor(rect.y * d));
      const crop = { x, y, w: Math.min(w, Math.ceil((rect.x + rect.w) * d)) - x, h: Math.min(h, Math.ceil((rect.y + rect.h) * d)) - y };
      return { data: cropRgb(pixels, w, crop), w: crop.w, h: crop.h, density: d, x, y };
    },
    async close() {},
  };
}

/**
 * A live page as a source, in a headless Chrome. The page loads once at 1x;
 * each grab raises the pixel ratio on the open page and captures just the
 * rect it needs, so the page keeps its state and memory stays bounded.
 *   url, viewport {width, height}, colorScheme, wait (ms after load), css
 */
export async function pageSource({ url, viewport = { width: 1440, height: 900 }, colorScheme = 'light', wait = 800, css, scroll } = {}) {
  const browser = await launchHeadless();
  try {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 1, colorScheme });
    const page = await context.newPage();
    await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 });
    if (css) await page.addStyleTag({ content: css });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(wait);
    if (scroll) {
      await page.evaluate(async ({ x, y }) => {
        document.querySelectorAll('[data-dolly-kit]').forEach((toolbar) => toolbar.remove());
        window.scrollTo({ left: x, top: y, behavior: 'instant' });
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      }, scroll);
    }
    const size = scroll ? await page.evaluate(() => ({
      w: document.documentElement.clientWidth,
      h: document.documentElement.clientHeight,
    })) : { w: viewport.width, h: viewport.height };
    const cdp = await context.newCDPSession(page);
    return {
      kind: 'page',
      page,
      size,
      maxDensity: CLOSEUP.maxDensity,
      /** The subject's box in CSS pixels of the viewport, scrolled into view first. */
      async measure(selector) {
        const el = page.locator(selector).first();
        if (!(await el.count())) throw new Error(`nothing on ${url} matches ${selector}`);
        await el.scrollIntoViewIfNeeded();
        const r = await el.evaluate((node) => node.getBoundingClientRect().toJSON());
        return { x: r.x, y: r.y, w: r.width, h: r.height };
      },
      async measurePick(selector) {
        let nodes;
        try {
          nodes = await page.evaluateHandle(pickElements, { selector });
          const { count, rect } = await nodes.evaluate((hits) => ({
            count: hits.length,
            rect: hits.length === 1 ? hits[0].getBoundingClientRect().toJSON() : null,
          }));
          if (count !== 1) throw new Error(`matched ${count} elements`);
          return { x: rect.x, y: rect.y, w: rect.width, h: rect.height };
        } catch (error) {
          throw new Error(`selector "${selector}": ${error.message}`, { cause: error });
        } finally {
          await nodes?.dispose();
        }
      },
      async grab(rect, density) {
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: viewport.width, height: viewport.height, deviceScaleFactor: density, mobile: false });
        await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
        const scroll = await page.evaluate(() => ({ x: scrollX, y: scrollY }));
        const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', clip: { x: rect.x + scroll.x, y: rect.y + scroll.y, width: rect.w, height: rect.h, scale: 1 } });
        return capturedPixels(Buffer.from(data, 'base64'), rect, density);
      },
      close: () => browser.close(),
    };
  } catch (error) {
    await browser.close();
    throw error;
  }
}

/**
 * The screen, picked by hand: macOS's own picker (drag an area, or press
 * space and click a window), saved at the display's density. Elsewhere,
 * take the screenshot with the system's tool and pass the file.
 */
export function captureScreen() {
  if (process.platform !== 'darwin') throw new Error('picking from the screen works on macOS for now; take a screenshot with your system\'s tool and pass the file');
  const dir = mkdtempSync(join(tmpdir(), 'dolly-screen-'));
  const file = join(dir, 'screen.png');
  execFileSync('screencapture', ['-i', '-o', '-x', file], { stdio: 'inherit' });
  if (!existsSync(file)) {
    rmSync(dir, { recursive: true, force: true });
    throw new Error('nothing was picked');
  }
  return { file, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

/* ── Looks ── */

async function flat(source, subject, opts) {
  const { width, height } = opts;
  const plan = planFlat(subject, source.size, { ...opts, maxDensity: source.maxDensity });
  const density = densityFor(plan.scale, source, plan.region);
  const img = await source.grab(plan.region, density);
  const frame = renderFlat(img, plan, { ...opts, background: parseBackground(opts.background, width, height) });
  return { frame, density, scale: Math.min(plan.scale, density), want: plan.want };
}

async function film(source, subject, opts) {
  const { width, height, depth } = opts;
  const maxDensity = densityFor(source.maxDensity, source, source.size);
  const plan = planFilm(subject, source.size, { ...opts, maxDensity });
  const density = densityFor(plan.scale, source, source.size);
  const crop = filmCrop(plan, density, width, height, depth);
  const img = await source.grab(crop, density);
  const frame = renderFilmStill(img, source.size, filmView(plan.shot, width, height, depth), width, height);
  return { frame, density, scale: Math.min(plan.scale, density), want: plan.want };
}

function closeupSettings({ source, subject, look = 'flat', size, width, height, ...opts }) {
  if (!['flat', 'film'].includes(look)) throw new Error(`a look is flat or film, not "${look}"`);
  [width, height] = width && height ? [width, height] : parseSize(size);
  const whole = { x: 0, y: 0, w: source.size.w, h: source.size.h };
  const rect = subject ? clampRect(subject, source.size) : whole;
  if (rect.w <= 0 || rect.h <= 0) throw new Error('the subject is off the page');
  return { source, look, rect, opts: { width, height, ...opts, padding: subject ? opts.padding : 0 } };
}

function densityNotes(source, { density, scale, want }) {
  const notes = [];
  /* A page held a little under what was asked is invisible; an image held well under it fills visibly less of the frame. */
  if (want > scale * (source.kind === 'image' ? 1.02 : 1.15)) {
    notes.push(source.kind === 'image'
      ? `the image has ${density}x pixels, so the subject is shown at ${scale.toFixed(1)}x instead of ${want.toFixed(1)}x to stay sharp; a sharper source or a smaller --size fills more`
      : `held to ${scale.toFixed(1)}x (the most Chrome renders here) instead of ${want.toFixed(1)}x`);
  }
  return notes;
}

/**
 * One close-up. `subject` is a rect in the source's CSS pixels, or the
 * whole source when absent. Returns {frame, width, height, density, notes}:
 * packed RGB, the pixel ratio it was captured at, and anything the reader
 * should know (the subject held smaller because the source ran out of pixels).
 */
export async function closeup(settings) {
  const { source, look, rect, opts } = closeupSettings(settings);
  const made = await (look === 'film' ? film : flat)(source, rect, opts);
  return { frame: made.frame, width: opts.width, height: opts.height, density: made.density, notes: densityNotes(source, made) };
}

async function flatVideo(source, rect, opts, timing) {
  const plan = planFlat(rect, source.size, { ...opts, maxDensity: source.maxDensity });
  const cap = densityFor(source.maxDensity, source, plan.region);
  const push = planFlatPush(plan, cap);
  const img = await source.grab(plan.region, densityFor(push.peak, source, plan.region));
  const move = planFlatPush(plan, img.density);
  const { width, height, background } = opts;
  return {
    worker: { img, plan, opts: { ...opts, background: parseBackground(background, width, height) } },
    task: (i) => ({ scale: flatPushScale(move, i, timing) }),
    scale: move.peak,
    want: plan.want,
  };
}

async function filmVideo(source, rect, opts, timing) {
  const { width, height } = opts;
  const maxDensity = densityFor(source.maxDensity, source, source.size);
  const plan = planFilm(rect, source.size, { ...opts, maxDensity, length: timing.seconds });
  const density = densityFor(plan.scale, source, source.size);
  const offsets = shutterOffsets(FILM);
  const viewsAt = (i) => offsets.map((offset) => {
    const t = moveProgress(i + offset, timing) * plan.shot.length;
    return filmView(plan.shot, width, height, opts.depth ?? CLOSEUP.video.depth, t);
  });
  function* views() {
    for (let i = 0; i < timing.frames; i += 1) yield* viewsAt(i);
  }
  const take = { viewport: { ...plan.take.viewport, dpr: density } };
  const crop = visibleCrop(views(), take, width, height);
  const img = await source.grab({ x: crop.x / density, y: crop.y / density, w: crop.w / density, h: crop.h / density }, density);
  const plane = { dpr: img.density, w: source.size.w, h: source.size.h, ox: img.x, oy: img.y };
  return { worker: { img, plane, opts: { width, height } }, task: (i) => ({ views: viewsAt(i) }), scale: plan.scale, want: plan.want };
}

/** Render a close-up from one capture. `out` is the MP4; its first frame is saved beside it as PNG. */
export async function closeupVideo({ out, seconds, fps, loop, onProgress, ...settings }) {
  if (!out || extname(out).toLowerCase() !== '.mp4') throw new Error('name an MP4 output for the close-up video');
  const poster = out.slice(0, -4) + '.png';
  const { source, look, rect, opts } = closeupSettings(settings);
  const { width, height } = opts;
  if (![width, height].every((n) => Number.isSafeInteger(n) && n > 0 && n % 2 === 0)) {
    throw new Error('a close-up video needs even width and height for H.264');
  }
  const timing = closeupTiming(look, { seconds, fps, loop });
  requireTools('ffmpeg', 'ffprobe');
  const made = await (look === 'film' ? filmVideo : flatVideo)(source, rect, opts, timing);
  const { img } = made.worker;
  const pixels = new Uint8Array(new SharedArrayBuffer(img.data.byteLength));
  pixels.set(img.data);
  img.data = pixels;

  mkdirSync(dirname(out), { recursive: true });
  const temp = mkdtempSync(join(dirname(out), '.dolly-'));
  const videoFile = join(temp, 'video.mp4');
  const posterFile = join(temp, 'poster.png');
  const workers = Math.max(1, Math.min(timing.frames, availableParallelism() - 1, CLOSEUP.video.workers));
  let pool;
  try {
    pool = new WorkerPool(workers, new URL('./closeup-worker.mjs', import.meta.url), made.worker);
    const grain = look === 'film' && FILM.grain;
    const enc = await encoder(videoFile, { width, height, fps: timing.fps, crf: CLOSEUP.video.crf, preset: CLOSEUP.video.preset, filter: grain ? `noise=c0s=${grain}:c0f=t` : undefined });
    try {
      for (let i = 0; i < timing.frames; i += workers) {
        const batch = Array.from({ length: Math.min(workers, timing.frames - i) }, (_, j) => pool.run(i + j, made.task(i + j)));
        const frames = await Promise.all(batch);
        if (i === 0) writePng(frames[0], width, height, posterFile);
        for (const [j, frame] of frames.entries()) {
          await enc.write(frame);
          onProgress?.(i + j + 1, timing.frames);
        }
      }
    } catch (error) {
      await enc.close().catch(() => undefined);
      throw error;
    }
    await enc.close();
    if (frameCount(videoFile) !== timing.frames) throw new Error(`the close-up video did not encode all ${timing.frames} frames`);
    renameSync(posterFile, poster);
    renameSync(videoFile, out);
  } finally {
    await pool?.close();
    rmSync(temp, { recursive: true, force: true });
  }
  const density = img.density;
  return { path: out, poster, width, height, fps: timing.fps, frames: timing.frames, duration: timing.seconds, density, notes: densityNotes(source, { ...made, density }) };
}

/** Packed RGB to a PNG file. */
export function writePng(frame, width, height, out) {
  ffmpeg(['-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${width}x${height}`, '-i', '-', '-frames:v', '1', out], { input: frame });
}

/** Tidy for a file name. */
export const slug = (text) => String(text).toLowerCase().replace(/^https?:\/\//, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'closeup';

