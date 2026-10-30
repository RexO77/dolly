/**
 * A launch film's steps, as the CLI and the Studio run them: its film spec
 * (directed from the scenario, or as saved), its render and poster, and the
 * judge's notes on it.
 */
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { readJson, writeJson } from '../files.mjs';
import { writeWebp } from '../ffmpeg.mjs';
import { resample } from '../camera/resample.mjs';
import { directFilm } from './direct.mjs';
import { renderFilm, renderFilmStill } from './render.mjs';
import { resolveShots } from './shots.mjs';
import { judgeFilm } from './judge.mjs';
import { DRAFT, FILM } from './grammar.mjs';

const savedInStudio = (clip) => existsSync(clip.paths.film) && readJson(clip.paths.film).directed === 'studio';

/** The take a launch film is cut from, or a clear error. */
function takeOf(project, clip) {
  if (!existsSync(clip.paths.master) || !existsSync(clip.paths.take)) throw new Error(`${clip.name} has no take yet; record it first (dolly record ${project.alias ?? project.name} ${clip.name})`);
  return readJson(clip.paths.take);
}

/**
 * The clip's film spec: the saved one, or one directed from the scenario's
 * `film` (written to films/). A film saved in the Studio is kept unless
 * `redirect`. Returns {film, written?, kept?, warnings}.
 */
export function filmFor(project, clip, { redirect = false } = {}) {
  const take = takeOf(project, clip);
  if (existsSync(clip.paths.film) && (!clip.film || (savedInStudio(clip) && !redirect))) {
    return { film: readJson(clip.paths.film), kept: savedInStudio(clip), warnings: [] };
  }
  const { film, warnings } = directFilm(clip, take);
  mkdirSync(dirname(clip.paths.film), { recursive: true });
  /* The same film again leaves the file as it was, so judging a film never makes its render look out of date. */
  const same = existsSync(clip.paths.film) && JSON.stringify(readJson(clip.paths.film)) === JSON.stringify(film);
  if (!same) writeJson(clip.paths.film, film);
  return { film, written: clip.paths.film, warnings };
}

/** Everything a film's shots read: the takes and masters by name, and the ending's logo found from the workspace. */
function sources(project, clip, film) {
  const names = new Set([film.take ?? clip.name, ...film.shots.map((s) => s.take).filter(Boolean)]);
  const takes = {};
  const masters = {};
  for (const name of names) {
    masters[name] = join(project.paths.masters, `${name}.mp4`);
    const file = join(project.paths.masters, `${name}.take.json`);
    if (!existsSync(file)) throw new Error(`the film cuts from ${name}, which has not been recorded`);
    takes[name] = readJson(file);
  }
  const ending = film.ending && { ...film.ending, ...(film.ending.logo && !isAbsolute(film.ending.logo) ? { logo: join(project.workspace.root, film.ending.logo) } : {}) };
  return { takes, masters, film: { take: clip.name, ...film, ending } };
}

/** One frame of `film` (saved or not): shot `index` at shot time `t`, `width` wide. Returns {frame, width, height}. */
export async function launchStill(project, clip, film, index, t, width = 960) {
  const src = sources(project, clip, film);
  return renderFilmStill({ ...src, index, t, width, height: Math.round((width * 9) / 16) });
}

/** The take a film is cut from, for the Studio: its beats, boxes, viewport, events and length. */
export function launchTake(project, clip) {
  return takeOf(project, clip);
}

/** Each shot's middle frame, and the judge's notes on them. `onStep('judge', {index, shots})` reports each frame as it starts. */
export async function judgeLaunch(project, clip, { film, onStep } = {}) {
  const spec = film ?? filmFor(project, clip).film;
  const src = sources(project, clip, spec);
  const shots = resolveShots(src.film, src.takes);
  const frames = [];
  for (const shot of shots) {
    onStep?.('judge', { index: shot.index, shots: shots.length });
    frames.push(await renderFilmStill({ ...src, index: shot.index, t: shot.length / 2, width: 960, height: 540 }));
  }
  return { notes: judgeFilm(shots, frames, src.takes), shots, frames };
}

/** A draft's render settings for `film`: DRAFT.scale of its size, one subframe, no grain, a quick encode. */
function draftOf(film) {
  const { width, height } = { ...FILM, ...film.output };
  const even = (n) => Math.round((n * DRAFT.scale) / 2) * 2;
  const { subframes, grain, crf, preset, decode } = DRAFT;
  return { subframes, grain, crf, preset, decode, width: even(width), height: even(height) };
}

/**
 * Render the clip's launch film and its poster, then judge it. `onStep`
 * reports each step as it starts: 'film' (the spec, from filmFor), the
 * renderer's 'shot', 'ending' and 'sound', then 'poster' and each 'judge'.
 * A `draft` renders <clip>-film-draft.mp4 instead, small and quick (DRAFT),
 * with no poster, and leaves the final alone. `fps` renders at another rate
 * than the film's own.
 */
export async function renderLaunch(project, clip, { onProgress, onStep, redirect = false, draft = false, fps } = {}) {
  const directed = filmFor(project, clip, { redirect });
  const { film, warnings } = directed;
  onStep?.('film', directed);
  const src = sources(project, clip, film);
  mkdirSync(project.paths.out, { recursive: true });
  const out = draft ? clip.paths.launchDraft : clip.paths.launch;
  const result = await renderFilm({ ...src, out, onProgress, onStep, ...(draft ? draftOf(film) : {}), ...(fps ? { fps } : {}) });
  if (draft) {
    const judged = await judgeLaunch(project, clip, { film, onStep });
    return { out, poster: null, duration: result.duration, frames: result.frames, warnings, notes: judged.notes, shots: judged.shots, stills: judged.frames };
  }
  /* The poster is the payoff, or the middle of the film. */
  const shots = result.shots;
  onStep?.('poster');
  const best = shots.find((s) => s.scale === 'wide') ?? shots[Math.floor(shots.length / 2)];
  const still = await renderFilmStill({ ...src, index: best.index, t: best.length / 2 });
  const width = 1440;
  const height = Math.round((width * still.height) / still.width);
  writeWebp(resample(still.frame, still.width, still.height, width, height, [0, 0, still.width, still.height]), width, height, clip.paths.launchPoster, 85);
  const judged = await judgeLaunch(project, clip, { film, onStep });
  return { out, poster: clip.paths.launchPoster, duration: result.duration, frames: result.frames, warnings, notes: judged.notes, shots: judged.shots, stills: judged.frames };
}
