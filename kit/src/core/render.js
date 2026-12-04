import { CLOSEUP, densityFor, filmCrop, planFilm, planFlat } from '../../../engine/closeup-frame.mjs';
import { capture } from '../capture/index.js';
import RenderWorker from './render.worker.js?worker&inline';

/** Dolly's own Chrome window (`dolly open`) lends its capture: Chrome redraws the real tab at the scale asked, so nothing is lost to drawing the DOM. */
const host = () => (typeof window !== 'undefined' ? window.__dollyHost : undefined);

const frames = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));

/** A capture by the host window: the toolbar steps out of the picture while Chrome captures the screen under it. */
async function hostCapture(target, { scale }) {
  const rect = target instanceof Element ? target.getBoundingClientRect() : target;
  /* An inline style loses to the toolbar's own `:host { all: initial !important }`; an attribute its stylesheet hides on does not. */
  const toolbar = document.querySelector('[data-dolly-kit]');
  toolbar?.setAttribute('data-dolly-capturing', '');
  await frames();
  try {
    const shot = await host().capture({ x: rect.x, y: rect.y, width: rect.width, height: rect.height }, { scale });
    const blob = await (await fetch(`data:image/png;base64,${shot.png}`)).blob();
    return { canvas: await createImageBitmap(blob), width: rect.width, height: rect.height, scale: shot.scale, issues: shot.issues ?? [] };
  } finally {
    toolbar?.removeAttribute('data-dolly-capturing');
  }
}

export function createRenderer(proxy) {
  const source = { kind: 'page', maxDensity: CLOSEUP.maxDensity };
  let pending = Promise.resolve();
  let cached;

  function grab(target, rect, scale, key, signal) {
    if (cached?.key === key && cached.target === target) return cached.result;
    const result = pending.then(() => {
      if (cached?.result !== result) signal.throwIfAborted();
      return host() ? hostCapture(rect, { scale }) : capture(rect, { scale, proxy });
    });
    cached = { target, key, result };
    pending = result.catch(() => {
      if (cached?.result === result) cached = null;
    });
    return result;
  }

  return {
    clear() { cached = null; },
    async render(pick, subject, size, opts, ratio, image, signal) {
      signal.throwIfAborted();
      const film = opts.look === 'film';
      const maxDensity = densityFor(CLOSEUP.maxDensity, source, film ? size : subject);
      let plan = (film ? planFilm : planFlat)(subject, size, { ...opts, maxDensity });
      const scale = densityFor(plan.scale, source, film ? size : subject);
      let crop = film ? filmCrop(plan, scale, opts.width, opts.height) : plan.region;
      const target = (film || !(pick instanceof Element) || !sameRect(pick.getBoundingClientRect(), crop))
        ? { x: crop.x, y: crop.y, width: crop.w, height: crop.h }
        : pick;
      let result = await grab(pick, target, scale, JSON.stringify([crop, scale, scrollX, scrollY, target instanceof Element]), signal);
      signal.throwIfAborted();
      if (film && result.scale < scale) {
        plan = planFilm(subject, size, { ...opts, maxDensity: result.scale });
        crop = filmCrop(plan, result.scale, opts.width, opts.height);
        result = await grab(pick, { x: crop.x, y: crop.y, width: crop.w, height: crop.h }, result.scale, JSON.stringify([crop, result.scale, scrollX, scrollY, false]), signal);
        signal.throwIfAborted();
      }
      const bitmap = await createImageBitmap(result.canvas);
      if (signal.aborted) {
        bitmap.close();
        signal.throwIfAborted();
      }
      const matte = captureMatte(target);
      const blob = await inWorker({ bitmap, crop, density: result.scale, plan, size, ratio, opts, image, matte }, signal);
      return { blob, issues: result.issues };
    },
  };
}

// Isolated element captures can have transparent corners and padding.
function captureMatte(target) {
  const scheme = getComputedStyle(document.documentElement).colorScheme;
  const dark = scheme.includes('dark') && (!scheme.includes('light') || matchMedia('(prefers-color-scheme: dark)').matches);
  const colours = [];
  for (let parent = target.parentElement ?? target.getRootNode?.().host; parent; parent = parent.parentElement ?? parent.getRootNode().host) {
    colours.push(getComputedStyle(parent).backgroundColor);
  }
  colours.push(dark ? '#121212' : '#fff');
  return colours.reverse();
}

function sameRect(rect, crop) {
  return rect.x === crop.x && rect.y === crop.y && rect.width === crop.w && rect.height === crop.h;
}

function inWorker(task, signal) {
  return new Promise((resolve, reject) => {
    let worker;
    function finish(error, blob) {
      signal.removeEventListener('abort', cancel);
      worker?.terminate();
      if (error) reject(error);
      else resolve(blob);
    }
    const cancel = () => finish(signal.reason);
    try {
      worker = new RenderWorker();
      signal.addEventListener('abort', cancel, { once: true });
      worker.onmessage = ({ data }) => finish(data.error && new Error(data.error), data.blob);
      worker.onerror = (event) => finish(new Error(event.message || 'Could not start the image renderer.'));
      worker.postMessage(task, [task.bitmap]);
    } catch (error) {
      task.bitmap.close();
      finish(error);
    }
  });
}
