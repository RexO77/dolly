/** Close-up framing shared by the CLI and the in-page toolbar. */
import { resample } from './camera/resample.mjs';
import { compose } from './camera/compose.mjs';
import { BACKDROPS, CARD_RADIUS, CARD_SHADOW, WINDOW_BAR } from './camera/grammar.mjs';
import { resolveShots, shotAt } from './film/shots.mjs';
import { visibleCrop } from './film/crop.mjs';
import { pyramid, renderFilmFrame } from './film/frame.mjs';
import { DRIFT, FILM } from './film/grammar.mjs';

/** Every number behind a close-up. */
export const CLOSEUP = {
  /** Output sizes by name, in pixels. Landscape is the default: it posts well everywhere. */
  sizes: { landscape: [3840, 2160], square: [2160, 2160], portrait: [2160, 2700] },
  /** How much of the frame the flat card may take, across and down. */
  fill: 0.8,
  /** The most space around the subject on a flat card, in CSS pixels; a small subject gets half its smaller side, never under `minPadding`. */
  padding: 32,
  minPadding: 8,
  maxPadding: 256,
  /** The film look's depth of field as a share of a launch film's: a still is read, not glimpsed. */
  depth: 0.4,
  /** The highest pixel ratio a page is rendered at, and the widest capture Chrome makes. */
  maxDensity: 8,
  maxCapture: 16384,
  /** The background when none is named. */
  background: 'dusk',
  video: { seconds: 4, fps: { flat: 30, film: FILM.fps }, push: 0.04, depth: 1, crf: FILM.crf, preset: FILM.preset, workers: 4 },
};

const REFERENCE_HEIGHT = 1080;

const hex = (h) => {
  const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(h.trim());
  if (!m) return null;
  const v = m[1].length === 3 ? m[1].replace(/./g, '$&$&') : m[1];
  return [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16));
};

/** A named backdrop or one or two hex colours, as given to compose(). */
export function colourBackground(background) {
  if (Object.hasOwn(BACKDROPS, background)) return BACKDROPS[background];
  const colours = background.split(',').map(hex);
  if (colours.every(Boolean) && colours.length <= 2) return { from: colours[0], to: colours[1] ?? colours[0], vignette: 0 };
  return null;
}

/** The pixel ratio a scale asks for, held to what the source has. */
export function densityFor(scale, source, rect) {
  const capture = CLOSEUP.maxCapture / Math.max(rect.w, rect.h, 1);
  if (source.kind === 'image') return source.maxDensity;
  return Math.max(1, Math.min(Math.ceil(scale - 1e-6), source.maxDensity, Math.floor(capture)));
}

export const clampRect = ({ x, y, w, h }, size) => {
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
/** The padding a subject gets unless one is asked for: half its smaller side, from minPadding up to padding, so a small chip is not lost in its own margin. */
export function autoPadding(subject) {
  return Math.round(Math.max(CLOSEUP.minPadding, Math.min(CLOSEUP.padding, Math.min(subject.w, subject.h) / 2)));
}

export function planFlat(subject, size, { width, height, padding, context = false, maxDensity, window = false }) {
  padding ??= autoPadding(subject);
  const region = context ? clampRect({ x: subject.x - padding, y: subject.y - padding, w: subject.w + padding * 2, h: subject.h + padding * 2 }, size) : subject;
  const pad = context ? 0 : padding;
  const k = Math.min(width, height) / REFERENCE_HEIGHT;
  const bar = window ? WINDOW_BAR * k : 0;
  const want = Math.min((CLOSEUP.fill * width) / (region.w + pad * 2), (CLOSEUP.fill * height - bar) / (region.h + pad * 2));
  const scale = Math.min(want, maxDensity);
  return { region, pad, want, scale, bar, k };
}

export function closeupTiming(look, { seconds = CLOSEUP.video.seconds, fps = CLOSEUP.video.fps[look], loop = false } = {}) {
  if (!Number.isFinite(seconds) || seconds <= 0) throw new Error('video seconds must be a positive number');
  if (!Number.isFinite(fps) || fps <= 0) throw new Error('video fps must be a positive number');
  const frames = Math.round(seconds * fps);
  if (!Number.isSafeInteger(frames) || frames < (loop ? 3 : 2)) throw new Error('a video needs at least two frames, or three for a loop');
  return { fps, frames, seconds: frames / fps, loop };
}

/** A loop retraces the same move, easing to a stop at both ends. */
export function moveProgress(frame, { frames, loop }) {
  const t = Math.max(0, Math.min(frames - 1, frame)) / (frames - 1);
  return loop ? (1 - Math.cos(2 * Math.PI * t)) / 2 : t;
}

/** Leave room for the push even when the source is already at its density cap. */
export function planFlatPush(plan, density) {
  const factor = 1 + CLOSEUP.video.push;
  const peak = Math.min(plan.want * factor, density);
  return { start: peak / factor, peak };
}

export function flatPushScale({ start, peak }, frame, timing) {
  const t = moveProgress(frame, timing);
  const eased = timing.loop ? t : t * t * (3 - 2 * t);
  return start + (peak - start) * eased;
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

/** Compose a flat close-up from a packed RGB capture. */
export function renderFlat(img, plan, { width, height, ...opts }, ratio = 1) {
  const scale = Math.min(plan.scale, img.density) * ratio;
  const bar = plan.bar * ratio;
  const k = plan.k * ratio;
  const pw = Math.max(1, Math.min(img.w, Math.round(plan.region.w * scale)));
  const ph = Math.max(1, Math.min(img.h, Math.round(plan.region.h * scale)));
  let pic = { data: pw === img.w && ph === img.h ? img.data : resample(img.data, img.w, img.h, pw, ph, [0, 0, img.w, img.h]), w: pw, h: ph };
  const pad = Math.round(plan.pad * scale);
  if (pad > 0) pic = padded(pic.data, pw, ph, pad, edgeColour(pic.data, pw, ph));
  const x = Math.round((width - pic.w) / 2);
  const y = Math.round((height - pic.h + bar) / 2);
  const card = {
    x, y, w: pic.w, h: pic.h,
    bar: bar,
    radius: opts.radius ?? CARD_RADIUS * k,
    shadow: { alpha: CARD_SHADOW.strength, blur: CARD_SHADOW.blur * k, drop: CARD_SHADOW.drop * k },
  };
  return compose(pic.data, pic.w, pic.h, x, y, card, opts.background, width, height);
}

/**
 * The film look's shot: a launch film's hero shot on the subject, its
 * magnification held to what the source can give at this output height. Pure.
 */
export function planFilm(subject, size, { width, height, maxDensity, mag, length = 3 }) {
  const take = { viewport: { width: size.w, height: size.h, dpr: 1 }, boxes: { pick: subject } };
  const shotOf = (m) => resolveShots({ take: 'pick', shots: [{ at: 0, length, subject: 'pick', ...(m ? { mag: m } : {}) }] }, { pick: take })[0];
  let shot = shotOf(mag);
  /* Output pixels per CSS pixel at the shot's closest moment. */
  const per = (s) => (s.mag[1] * height) / REFERENCE_HEIGHT;
  const want = per(shot);
  if (want > maxDensity) shot = shotOf((maxDensity * REFERENCE_HEIGHT) / height / (1 + DRIFT.push));
  return { shot, take, want, scale: per(shot), width };
}

export function filmView(shot, width, height, depth = CLOSEUP.depth, t = shot.length / 2) {
  const view = shotAt(shot, t, width, height);
  view.look.blur = { k: view.look.blur.k * depth, max: view.look.blur.max * depth };
  return view;
}

export function filmCrop(plan, density, width, height, depth) {
  const view = filmView(plan.shot, width, height, depth);
  const crop = visibleCrop([view], { viewport: { ...plan.take.viewport, dpr: density } }, width, height);
  return { x: crop.x / density, y: crop.y / density, w: crop.w / density, h: crop.h / density };
}

export function renderFilmStill(img, size, view, width, height) {
  const density = img.density;
  const lit = renderFilmFrame(pyramid(img.data, img.w, img.h), { dpr: density, w: size.w, h: size.h, ox: img.x, oy: img.y }, view.cam, view.look, width, height);
  const frame = new Uint8Array(lit.length);
  for (let i = 0; i < lit.length; i += 1) frame[i] = Math.max(0, Math.min(255, Math.round(lit[i])));
  return frame;
}
