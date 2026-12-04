import { existsSync, mkdirSync, statSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { CLOSEUP, closeup as makeCloseup, closeupVideo, pageSource, imageSource, captureScreen, writePng, slug } from '../../engine/closeup.mjs';
import { findRoot, loadWorkspace } from '../../engine/workspace.mjs';
import { clipUrl } from '../../engine/config.mjs';
import { numberFlag, displayPath } from '../util.mjs';
import { startProduct } from '../steps.mjs';
import { bytes } from '../ui.mjs';

export const usage = 'closeup <url | image | project> [selector]';
export const summary = 'Make a sharp close-up still or video of part of a UI, to post';
export const details = `A live page is rendered again at the pixel ratio the close-up needs (up to
8x), so text stays sharp however close it goes. Name the part with a CSS
selector, or --area x,y,w,h in CSS pixels; without either it frames the
whole page. A project's name opens its base (plus --path) and starts it.

An image works the same way (a screenshot of a native app, a design
export), but it has only the pixels it has: a Retina PNG gives 2x, and the
close-up never magnifies past that. --screen picks from the screen on macOS.

Looks: flat (the part, level and crisp, as a card on a background) and
film (a launch film's hero shot: tilted in black, a thin focal plane).
Backgrounds for flat: dusk, ink, paper, wash, a colour (#1d1b22), two for a
gradient (#2a2733,#0f0e12), or an image file.

Writes a PNG to out/closeups/ in a workspace, else to this folder.
With --video, writes an MP4 beside its PNG poster.`;
export const flags = [
  ['--look NAME', 'flat (default) or film'],
  ['--size NAME', 'landscape (3840x2160, default), square, portrait, or WxH'],
  ['--background BG', 'flat only: a name, a colour, two colours, or an image file'],
  ['--window', 'flat only: put the card in a browser window'],
  ['--area X,Y,W,H', 'the part to frame, in CSS pixels (points, for an image)'],
  ['--padding N', 'flat only: space around the part on the card, in CSS pixels (default: half the part\'s smaller side, 8 to 32)'],
  ['--context', 'flat only: fill that space with the real page around the part, not its edge colour'],
  ['--depth N', `film only: how shallow the focus is, 0 to 1 (default ${CLOSEUP.depth} for stills, ${CLOSEUP.video.depth} for video)`],
  ['--video', 'make a short MP4 with a PNG poster'],
  ['--seconds N', `video only: duration in seconds (default ${CLOSEUP.video.seconds})`],
  ['--loop', 'video only: ease back to the opening frame'],
  ['--path P', 'a project\'s page to open (default /)'],
  ['--viewport WxH', 'the page\'s size in CSS pixels (default 1440x900, or the project\'s)'],
  ['--dark', 'open the page in dark mode'],
  ['--wait MS', 'wait this long after the page loads (default 800)'],
  ['--density N', 'an image\'s pixels per point, when its file does not say'],
  ['--screen', 'macOS: pick an area or a window from the screen'],
  ['--to FILE', 'name the output PNG or, with --video, the MP4 and its poster'],
];
export const examples = [
  'dolly closeup https://example.com ".pricing"',
  'dolly closeup wrenly ".topbar-actions" --look film --dark',
  'dolly closeup wrenly ".topbar-actions" --look film --dark --video --seconds 4 --loop',
  'dolly closeup shot.png --area 40,120,600,320 --background paper',
  'dolly closeup --screen --background "#2a2733,#0f0e12"',
];

const isUrl = (s) => /^(https?|file):\/\//.test(s ?? '');
const pair = (value, name, sep = 'x') => {
  if (value === undefined) return undefined;
  const parts = String(value).split(sep).map(Number);
  if (parts.length !== 2 || !parts.every((n) => Number.isFinite(n) && n > 0)) throw new Error(`--${name} takes WxH like 1440x900, not "${value}"`);
  return { width: parts[0], height: parts[1] };
};
const area = (value) => {
  if (value === undefined) return undefined;
  const parts = String(value).split(',').map(Number);
  if (parts.length !== 4 || !parts.every(Number.isFinite) || parts[2] <= 0 || parts[3] <= 0) throw new Error(`--area takes x,y,w,h in CSS pixels like 40,120,600,320, not "${value}"`);
  return { x: parts[0], y: parts[1], w: parts[2], h: parts[3] };
};

/** Where the PNG goes: --to, else out/closeups/ in a workspace, else this folder. */
function outPath(flags, name) {
  if (flags.to) {
    const target = flags.video ? flags.to.replace(/\.mp4$/i, '') : flags.to;
    return resolve(target.endsWith('.png') ? target : `${target}.png`);
  }
  const root = flags.workspace || process.env.DOLLY_WORKSPACE ? loadWorkspace({ workspace: flags.workspace }).root : findRoot();
  const dir = root ? join(flags.out ? resolve(flags.out) : join(loadWorkspace({ workspace: root }).paths.out), 'closeups') : process.cwd();
  return join(dir, `${name}.png`);
}

export default async function closeup({ args: [target, selector], flags, project, ui }) {
  if (!target && !flags.screen) throw new Error('name a page, an image or a project, like `dolly closeup https://example.com ".pricing"`, or pass --screen');
  if (!flags.video && (flags.seconds !== undefined || flags.loop)) throw new Error('--seconds and --loop need --video');
  const seconds = numberFlag(flags, 'seconds');
  const look = flags.look ?? 'flat';
  const opts = {
    look,
    size: flags.size,
    background: flags.background,
    window: Boolean(flags.window),
    padding: numberFlag(flags, 'padding'),
    context: Boolean(flags.context),
    depth: numberFlag(flags, 'depth'),
  };
  if (opts.depth !== undefined && opts.depth > 1) throw new Error('--depth runs from 0 (all in focus) to 1 (a launch film\'s)');
  let subject = area(flags.area);
  const stops = [];
  let source;
  let name;
  try {
    if (flags.screen) {
      const step = ui.step('pick an area, or press space and click a window', { indent: 0 });
      const shot = captureScreen();
      stops.push(shot.cleanup);
      source = imageSource(shot.file, { density: numberFlag(flags, 'density') });
      step.done('picked from the screen', `${source.maxDensity}x`);
      name = `screen-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}`;
    } else if (!isUrl(target) && existsSync(target)) {
      source = imageSource(target, { density: numberFlag(flags, 'density') });
      ui.info(`${basename(target)} at ${source.maxDensity}x`, `${Math.round(source.size.w)}x${Math.round(source.size.h)} points`, { indent: 0 });
      name = basename(target, extname(target));
    } else {
      let url = target;
      let viewport = pair(flags.viewport, 'viewport');
      if (!isUrl(target)) {
        const p = await project(target);
        const server = await startProduct(ui, p);
        stops.push(() => server.stop());
        url = clipUrl(p, { url: flags.path ?? '/', query: p.query }, flags.query);
        viewport ??= { width: p.viewport.width, height: p.viewport.height };
      }
      const step = ui.step(`opening ${url}`, { indent: 0 });
      source = await pageSource({ url, viewport, colorScheme: flags.dark ? 'dark' : 'light', wait: numberFlag(flags, 'wait') });
      stops.push(() => source.close());
      if (selector) subject = await source.measure(selector);
      step.done(url, selector ? `${selector} at ${Math.round(subject.w)}x${Math.round(subject.h)}` : null);
      name = slug(`${new URL(url).host}${new URL(url).pathname}${selector ? `-${selector}` : ''}`);
    }
    if (selector && source.kind === 'image') throw new Error('an image has no selectors; frame a part of it with --area x,y,w,h');

    const step = ui.step(`making the ${look} close-up`, { indent: 0 });
    const out = outPath(flags, `${name}-${look}`);
    const made = flags.video
      ? await closeupVideo({ source, subject, ...opts, seconds, loop: Boolean(flags.loop), out: out.slice(0, -4) + '.mp4' })
      : await makeCloseup({ source, subject, ...opts });
    if (!flags.video) {
      mkdirSync(dirname(out), { recursive: true });
      writePng(made.frame, made.width, made.height, out);
    }
    step.done(`made the ${look} close-up`, [`${made.width}x${made.height}`, `captured at ${made.density}x`]);
    made.notes.forEach((n) => ui.note(n));
    ui.summary([
      ['made', ui.pair(displayPath(out), bytes(statSync(out).size))],
      ...(made.path ? [['video', ui.pair(displayPath(made.path), bytes(statSync(made.path).size))]] : []),
      ['took', ui.took()],
    ]);
  } finally {
    for (const stop of stops.reverse()) await stop();
  }
}
