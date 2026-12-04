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
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { launchHeadless } from './browser.mjs';
import { ffmpeg, probe } from './ffmpeg.mjs';
import { resample } from './camera/resample.mjs';
import { compose } from './camera/compose.mjs';
import { BACKDROPS, CARD_RADIUS, CARD_SHADOW, WINDOW_BAR } from './camera/grammar.mjs';
import { resolveShots, shotAt } from './film/shots.mjs';
import { visibleCrop } from './film/render.mjs';
import { pyramid, renderFilmFrame } from './film/frame.mjs';
import { DRIFT } from './film/grammar.mjs';

/** Every number behind a close-up. */
export const CLOSEUP = {
  /** Output sizes by name, in pixels. Landscape is the default: it posts well everywhere. */
  sizes: { landscape: [3840, 2160], square: [2160, 2160], portrait: [2160, 2700] },
  /** How much of the frame the flat card may take, across and down. */
  fill: 0.8,
  /** CSS pixels of the page kept around the subject on a flat card. */
  padding: 32,
  /** The film look's depth of field as a share of a launch film's: a still is read, not glimpsed. */
  depth: 0.4,
  /** The highest pixel ratio a page is rendered at, and the widest capture Chrome makes. */
  maxDensity: 8,
  maxCapture: 16384,
  /** The background when none is named. */
  background: 'dusk',
};

const REFERENCE_HEIGHT = 1080;

/* ── Sizes and backgrounds ── */

/** `landscape`, `square`, `portrait` or `WxH` as [width, height]. */
export function parseSize(size = 'landscape') {
  if (CLOSEUP.sizes[size]) return CLOSEUP.sizes[size];
  const m = /^(\d+)x(\d+)$/.exec(size);
  if (!m) throw new Error(`a size is ${Object.keys(CLOSEUP.sizes).join(', ')} or WxH like 3840x2160, not "${size}"`);
  return [Number(m[1]), Number(m[2])];
}

const hex = (h) => {
  const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(h.trim());
  if (!m) return null;
  const v = m[1].length === 3 ? m[1].replace(/./g, '$&$&') : m[1];
  return [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16));
};

/**
 * A background: a name (dusk, ink, paper, wash), one colour (`#1d1b22`), two
 * for a gradient (`#2a2733,#0f0e12`), or an image file, which fills the
 * frame. Returns what compose() takes.
 */
export function parseBackground(background = CLOSEUP.background, width, height) {
  if (typeof background === 'object') return background;
  if (BACKDROPS[background]) return BACKDROPS[background];
  const colours = background.split(',').map(hex);
  if (colours.every(Boolean) && colours.length <= 2) return { from: colours[0], to: colours[1] ?? colours[0], vignette: 0 };
  if (/\.(png|jpe?g|webp|heic|tiff?)$/i.test(background)) {
    const image = ffmpeg(['-i', background, '-vf', `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height}`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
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
export async function pageSource({ url, viewport = { width: 1440, height: 900 }, colorScheme = 'light', wait = 800, css } = {}) {
  const browser = await launchHeadless();
  try {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 1, colorScheme });
    const page = await context.newPage();
    await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 });
    if (css) await page.addStyleTag({ content: css });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(wait);
    const cdp = await context.newCDPSession(page);
    return {
      kind: 'page',
      page,
      size: { w: viewport.width, h: viewport.height },
      maxDensity: CLOSEUP.maxDensity,
      /** The subject's box in CSS pixels of the viewport, scrolled into view first. */
      async measure(selector) {
        const el = page.locator(selector).first();
        if (!(await el.count())) throw new Error(`nothing on ${url} matches ${selector}`);
        await el.scrollIntoViewIfNeeded();
        const r = await el.evaluate((node) => node.getBoundingClientRect().toJSON());
        return { x: r.x, y: r.y, w: r.width, h: r.height };
      },
      async grab(rect, density) {
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: viewport.width, height: viewport.height, deviceScaleFactor: density, mobile: false });
        await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
        const scroll = await page.evaluate(() => ({ x: scrollX, y: scrollY }));
        const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', clip: { x: rect.x + scroll.x, y: rect.y + scroll.y, width: rect.w, height: rect.h, scale: 1 } });
        const png = Buffer.from(data, 'base64');
        const { w, h } = pngSize(png);
        return { data: decode(png, w, h), w, h, density, x: Math.round(rect.x * density), y: Math.round(rect.y * density) };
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

/** The pixel ratio a scale asks for, held to what the source has. */
function densityFor(scale, source, rect) {
  const capture = CLOSEUP.maxCapture / Math.max(rect.w, rect.h, 1);
  if (source.kind === 'image') return source.maxDensity;
  return Math.max(1, Math.min(Math.ceil(scale - 1e-6), source.maxDensity, Math.floor(capture)));
}

const clampRect = ({ x, y, w, h }, size) => {
  const x0 = Math.max(0, x);
  const y0 = Math.max(0, y);
  return { x: x0, y: y0, w: Math.min(size.w, x + w) - x0, h: Math.min(size.h, y + h) - y0 };
};

/**
 * Where a flat card sits, in CSS pixels then output pixels. By default the
 * card holds the subject alone with `padding` of its own edge colour around
 * it, so nothing beside it is cut in half at the card's edge; `context`
 * keeps the real page around it instead. The scale fits the card to the
 * frame and is held to the source's density. Pure.
 */
export function planFlat(subject, size, { width, height, padding = CLOSEUP.padding, context = false, maxDensity, window = false }) {
  const region = context ? clampRect({ x: subject.x - padding, y: subject.y - padding, w: subject.w + padding * 2, h: subject.h + padding * 2 }, size) : subject;
  const pad = context ? 0 : padding;
  const k = Math.min(width, height) / REFERENCE_HEIGHT;
  const bar = window ? WINDOW_BAR * k : 0;
  const want = Math.min((CLOSEUP.fill * width) / (region.w + pad * 2), (CLOSEUP.fill * height - bar) / (region.h + pad * 2));
  const scale = Math.min(want, maxDensity);
  return { region, pad, want, scale, bar, k };
}

/** The colour most of a picture's outer ring has: what padding around it should be. */
export function edgeColour(data, w, h) {
  const counts = new Map();
  const add = (x, y) => {
    const i = (y * w + x) * 3;
    /* Quantised a little, so anti-aliasing and dither do not split one colour into many. */
    const key = ((data[i] >> 2) << 12) | ((data[i + 1] >> 2) << 6) | (data[i + 2] >> 2);
    const c = counts.get(key);
    if (c) { c.n += 1; c.sum[0] += data[i]; c.sum[1] += data[i + 1]; c.sum[2] += data[i + 2]; } else counts.set(key, { n: 1, sum: [data[i], data[i + 1], data[i + 2]] });
  };
  for (let x = 0; x < w; x += 1) { add(x, 0); add(x, h - 1); }
  for (let y = 1; y < h - 1; y += 1) { add(0, y); add(w - 1, y); }
  const top = [...counts.values()].sort((p, q) => q.n - p.n)[0];
  return top.sum.map((v) => Math.round(v / top.n));
}

/** `pic` (w x h) centred on a canvas `pad` wider on every side, filled with `colour`. */
function padded(pic, w, h, pad, colour) {
  const W = w + pad * 2;
  const H = h + pad * 2;
  const out = new Uint8Array(W * H * 3);
  for (let i = 0; i < W * H; i += 1) out.set(colour, i * 3);
  for (let row = 0; row < h; row += 1) out.set(pic.subarray(row * w * 3, (row + 1) * w * 3), ((row + pad) * W + pad) * 3);
  return { data: out, w: W, h: H };
}

async function flat(source, subject, opts) {
  const { width, height } = opts;
  const plan = planFlat(subject, source.size, { ...opts, maxDensity: source.maxDensity });
  const density = densityFor(plan.scale, source, plan.region);
  const scale = Math.min(plan.scale, density);
  const img = await source.grab(plan.region, density);
  const pw = Math.round(plan.region.w * scale);
  const ph = Math.round(plan.region.h * scale);
  let pic = { data: pw === img.w && ph === img.h ? img.data : resample(img.data, img.w, img.h, pw, ph, [0, 0, img.w, img.h]), w: pw, h: ph };
  const pad = Math.round(plan.pad * scale);
  if (pad > 0) pic = padded(pic.data, pw, ph, pad, edgeColour(pic.data, pw, ph));
  const x = Math.round((width - pic.w) / 2);
  const y = Math.round((height - pic.h + plan.bar) / 2);
  const card = {
    x, y, w: pic.w, h: pic.h,
    bar: plan.bar,
    radius: opts.radius ?? CARD_RADIUS * plan.k,
    shadow: { alpha: CARD_SHADOW.strength, blur: CARD_SHADOW.blur * plan.k, drop: CARD_SHADOW.drop * plan.k },
  };
  const frame = compose(pic.data, pic.w, pic.h, x, y, card, parseBackground(opts.background, width, height), width, height);
  return { frame, density, scale, want: plan.want };
}

/**
 * The film look's shot: a launch film's hero shot on the subject, its
 * magnification held to what the source can give at this output height. Pure.
 */
export function planFilm(subject, size, { width, height, maxDensity, mag }) {
  const take = { viewport: { width: size.w, height: size.h, dpr: 1 }, boxes: { pick: subject } };
  const shotOf = (m) => resolveShots({ take: 'pick', shots: [{ at: 0, length: 3, subject: 'pick', ...(m ? { mag: m } : {}) }] }, { pick: take })[0];
  let shot = shotOf(mag);
  /* Output pixels per CSS pixel at the shot's closest moment. */
  const per = (s) => (s.mag[1] * height) / REFERENCE_HEIGHT;
  const want = per(shot);
  if (want > maxDensity) shot = shotOf((maxDensity * REFERENCE_HEIGHT) / height / (1 + DRIFT.push));
  return { shot, take, want, scale: per(shot), width };
}

async function film(source, subject, opts) {
  const { width, height } = opts;
  const { shot, take, want, scale } = planFilm(subject, source.size, { ...opts, maxDensity: source.maxDensity });
  const density = densityFor(scale, source, source.size);
  take.viewport.dpr = density;
  const view = shotAt(shot, shot.length / 2, width, height);
  const depth = opts.depth ?? CLOSEUP.depth;
  view.look.blur = { k: view.look.blur.k * depth, max: view.look.blur.max * depth };
  const crop = visibleCrop([view], take, width, height);
  const img = await source.grab({ x: crop.x / density, y: crop.y / density, w: crop.w / density, h: crop.h / density }, density);
  const lit = renderFilmFrame(pyramid(img.data, img.w, img.h), { dpr: density, w: source.size.w, h: source.size.h, ox: img.x, oy: img.y }, view.cam, view.look, width, height);
  const frame = new Uint8Array(lit.length);
  for (let i = 0; i < lit.length; i += 1) frame[i] = Math.max(0, Math.min(255, Math.round(lit[i])));
  return { frame, density, scale: Math.min(scale, density), want };
}

/**
 * One close-up. `subject` is a rect in the source's CSS pixels, or the
 * whole source when absent. Returns {frame, width, height, density, notes}:
 * packed RGB, the pixel ratio it was captured at, and anything the reader
 * should know (the subject held smaller because the source ran out of pixels).
 */
export async function closeup({ source, subject, look = 'flat', size, width, height, ...opts }) {
  if (!['flat', 'film'].includes(look)) throw new Error(`a look is flat or film, not "${look}"`);
  [width, height] = width && height ? [width, height] : parseSize(size);
  const whole = { x: 0, y: 0, w: source.size.w, h: source.size.h };
  const rect = subject ? clampRect(subject, source.size) : whole;
  if (rect.w <= 0 || rect.h <= 0) throw new Error('the subject is off the page');
  const made = await (look === 'film' ? film : flat)(source, rect, { width, height, ...opts, padding: subject ? opts.padding : 0 });
  const notes = [];
  /* A page held a little under what was asked is invisible; an image held well under it fills visibly less of the frame. */
  if (made.want > made.scale * (source.kind === 'image' ? 1.02 : 1.15)) {
    notes.push(source.kind === 'image'
      ? `the image has ${made.density}x pixels, so the subject is shown at ${made.scale.toFixed(1)}x instead of ${made.want.toFixed(1)}x to stay sharp; a sharper source or a smaller --size fills more`
      : `held to ${made.scale.toFixed(1)}x (the most Chrome renders here) instead of ${made.want.toFixed(1)}x`);
  }
  return { frame: made.frame, width, height, density: made.density, notes };
}

/** Packed RGB to a PNG file. */
export function writePng(frame, width, height, out) {
  ffmpeg(['-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${width}x${height}`, '-i', '-', '-frames:v', '1', out], { input: frame });
}

/** Tidy for a file name. */
export const slug = (text) => String(text).toLowerCase().replace(/^https?:\/\//, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'closeup';

