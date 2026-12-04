/**
 * Whether a clip is ready to hand over: everything Dolly can tell on its
 * own, read the way `dolly record`, `direct`, `studio --text` and
 * `film --judge` read it, in one place. A demo clip is checked against the
 * camera grammar, a launch film by its judge.
 *
 * Each finding is {mode, check, text, fix?, shot?, part?, t?}: `mode` is
 * 'take', 'demo' or 'film', `fix` says what to change and the command that
 * follows. Failures stop a hand-over; notes are worth reading; passes say
 * what holds.
 */
import { existsSync, statSync } from 'node:fs';
import { readJson } from './files.mjs';
import { probe, tools } from './ffmpeg.mjs';
import { buildCamera, directedInStudio, outputOptions, specFor } from './stages.mjs';
import { normalizeSpec, checkSpec } from './camera/math.mjs';
import { ESTABLISH, HOP, LEAN_Z, SETTLE, SPRING } from './camera/grammar.mjs';
import { directorsNotes } from './storyboard.mjs';
import { outputSize } from './render.mjs';
import { filmFor, judgeLaunch } from './film/stages.mjs';
import { TAKE } from './film/grammar.mjs';

const mtime = (path) => (existsSync(path) ? statSync(path).mtimeMs : 0);
const round2 = (n) => Math.round(n * 100) / 100;

/** The cuts a clip has: its demo when it directs a camera (or has nothing else), its launch film when it has one. */
export function modesOf(clip) {
  const film = Boolean(clip.film || existsSync(clip.paths.film));
  const demo = Boolean(clip.direction || clip.camera || existsSync(clip.paths.camera)) || !film;
  return [...(demo ? ['demo'] : []), ...(film ? ['film'] : [])];
}

/** A grammar warning from building the camera, with its fix. */
function directionFix(text, run) {
  if (/^the hop onto/.test(text)) return `leave more time between the two shots' beats in TIMING (a hop takes ${HOP}s to ${SPRING}s), then ${run('record')}`;
  if (/before the pull back settles/.test(text)) return `raise meta.tailMs, or run the take on with h.until, then ${run('record')}`;
  return `change the scenario's \`direction\`, then ${run('direct')}`;
}

/** A director's note on the camera, with its fix, from the scenario or in the Studio. */
function cameraFix(note, run, studio) {
  if (studio) return `open ${run('studio')} and take the note's fix there, or rebuild the camera from the scenario with ${run('direct')} --redirect`;
  if (note.kind === 'moving' && note.move === 'pull') return `end the shot on "${note.beat}" (its \`to\`) or give it a longer \`hold\` in \`direction.shots\`, then ${run('direct')}`;
  if (note.kind === 'moving') return `time "${note.beat}" later in the scenario's TIMING: a lean takes ${SPRING}s and rests ${SETTLE}s before the change, and the first cannot start before ${ESTABLISH}s; then ${run('record')}`;
  if (note.kind === 'hold') return `raise meta.tailMs, or run the take on with h.until, then ${run('record')}`;
  if (note.kind === 'soft') return `record at meta.viewport.dpr 2 or more, or lean less (a bigger box), then ${run('record')}`;
  return `change the scenario's \`direction\`, then ${run('direct')}`;
}

/** The demo: the camera as it renders (rebuilt from the scenario, unless saved in the Studio), against the grammar and the picture. */
async function checkDemo(project, clip, take, add, run) {
  const studio = directedInStudio(clip);
  let spec;
  if ((clip.direction || clip.camera) && !studio) {
    const built = await buildCamera(project, clip);
    for (const w of built.warnings) add.fail('demo', 'direction', w, directionFix(w, run));
    const saved = existsSync(clip.paths.camera) ? JSON.stringify(readJson(clip.paths.camera)) : null;
    if (saved === null) add.fail('demo', 'camera', 'the clip has no camera yet', `run ${run('direct')}`);
    else if (saved !== JSON.stringify(built.camera)) add.fail('demo', 'camera', 'the camera file is out of date with the scenario\'s direction or the take', `run ${run('direct')}`);
    spec = built.camera;
  } else {
    if (studio) add.note('demo', 'camera', 'the camera was saved in the Studio, so it is checked as saved', `${run('direct')} --redirect rebuilds it from the scenario`);
    else if (!existsSync(clip.paths.camera)) add.note('demo', 'camera', 'the scenario has no direction, so the clip renders wide throughout', 'export `direction` from the scenario for a lean in');
    spec = specFor(clip);
  }
  const normal = normalizeSpec(spec);
  const { errors, warnings } = checkSpec(normal);
  for (const e of errors) add.fail('demo', 'camera', `the camera ${e}`, studio ? `open ${run('studio')} and fix it there, or ${run('direct')} --redirect` : `run ${run('direct')}`);
  for (const w of warnings) {
    if (/leans in to/.test(w)) add.fail('demo', 'camera', w, studio ? `open ${run('studio')} and ease it to ${LEAN_Z}` : `give the shot a bigger box, then ${run('direct')}`);
    else add.note('demo', 'camera', w);
  }
  const { width: OW } = outputSize(take.master, outputOptions(project, clip).video);
  /* The camera's beats are on the clip's clock (synced, moved by a cut); the take's are as the scenario marked them. */
  const notes = directorsNotes(normal, { ...take, beats: spec.beats ?? take.beats }, { W: take.master.width, OW, fps: take.master.fps });
  for (const n of notes) {
    if (n.level === 'ok') add.pass('demo', n.kind, n.text);
    else add.fail('demo', n.kind, n.text, cameraFix(n, run, studio), { t: round2(n.t) });
  }
  if (!add.failed('demo')) add.pass('demo', 'grammar', 'every beat lands while the camera holds, and the last hold is long enough');
}

/** A template film's part as the fix names it: the hook, feature 2, feature 2's detail, the payoff, the payoff's after. */
function partWords(part) {
  const detail = /^(feature \d+) detail$/.exec(part);
  if (detail) return `${detail[1]}'s detail`;
  if (part === 'after') return 'the payoff\'s `after`';
  return part.startsWith('feature') ? part : `the ${part}`;
}

/** The launch film: its take as a launch take wants it, then the film the judge reads. */
async function checkFilm(project, clip, take, add, run, onStep) {
  const { viewport, colorScheme, slow } = take;
  const dpr = viewport?.dpr;
  const setMeta = clip.file ? 'set' : 'restore the scenario and set';
  const takeFinding = (key, value, text) => add.fail('film', 'take', text, `${setMeta} meta.${key} to ${value}, then ${run('record')}`);
  if (dpr == null) takeFinding('viewport.dpr', TAKE.dpr, 'the take has no recorded viewport.dpr');
  else if (dpr < TAKE.dpr) takeFinding('viewport.dpr', TAKE.dpr, `the take is recorded at viewport.dpr ${dpr}; a launch take wants ${TAKE.dpr}, or its close-ups soften`);
  if (colorScheme == null) takeFinding('colorScheme', `'${TAKE.colorScheme}'`, 'the take has no recorded colorScheme');
  else if (colorScheme !== TAKE.colorScheme) takeFinding('colorScheme', `'${TAKE.colorScheme}'`, `the take was recorded with colorScheme '${colorScheme}'; a launch film wants '${TAKE.colorScheme}'`);
  if (slow == null) takeFinding('slow', TAKE.slow, 'the take has no recorded slow');
  else if (slow < TAKE.slow) takeFinding('slow', TAKE.slow, `the take was recorded with slow ${slow}; the film needs slow ${TAKE.slow} for smooth 24 fps close-ups`);
  if (dpr == null) return;
  let directed;
  try {
    directed = filmFor(project, clip);
  } catch (error) {
    add.fail('film', 'film', error.message, 'fix the scenario\'s `film` (docs/film.md has its shape), then check again');
    return;
  }
  const { film } = directed;
  const where = directed.kept ? `in the Studio (${run('studio')}, Direct the film)` : 'in the scenario\'s `film`';
  if (directed.kept) add.note('film', 'film', 'the film was saved in the Studio, so it is checked as saved', `${run('film')} --redirect directs it again from the scenario`);
  for (const w of directed.warnings) add.fail('film', 'film', w, `cut that shot in earlier (a bigger \`lead\`) or make it shorter (\`length\`) ${where}, or raise meta.tailMs and ${run('record')}`);
  const judged = await judgeLaunch(project, clip, { film, onStep });
  for (const n of judged.notes) {
    if (n.level === 'ok') {
      add.pass('film', 'judge', n.text);
      continue;
    }
    const part = n.shot ? film.shots[n.shot - 1]?.part : undefined;
    /* A remedy for "the shot" says which one; a remedy that names its shots already does. */
    const on = /the shot/.test(n.remedy ?? '') ? (part ? `on ${partWords(part)}` : `on shot ${n.shot}`) : '';
    add.fail('film', 'judge', n.text, n.remedy ? `${n.remedy} ${on ? `${on} ` : ''}${where}` : `change the film ${where}`, { ...(n.shot ? { shot: n.shot } : {}), ...(part ? { part } : {}) });
  }
}

/**
 * Check one clip. `onStep('judge', {index, shots})` reports each film still
 * as it renders. Returns {clip, modes, ready, failures, notes, passes}.
 */
export async function checkClip(project, clip, { onStep } = {}) {
  const handle = project.alias ?? project.name;
  const run = (command) => `\`dolly ${command} ${handle} ${clip.name}\``;
  const result = { clip: clip.name, modes: modesOf(clip), ready: false, failures: [], notes: [], passes: [] };
  const item = (mode, check, text, fix, extra = {}) => ({ mode, check, text, ...(fix ? { fix } : {}), ...extra });
  const add = {
    fail: (...args) => result.failures.push(item(...args)),
    note: (...args) => result.notes.push(item(...args)),
    pass: (mode, check, text) => result.passes.push(item(mode, check, text)),
    failed: (mode) => result.failures.some((f) => f.mode === mode),
  };
  if (!clip.file) add.note('take', 'scenario', 'the clip has no scenario here, so only what was recorded is checked');
  if (!existsSync(clip.paths.master) || !existsSync(clip.paths.take)) {
    add.fail('take', 'take', 'the clip has not been recorded yet', `run ${run('record')}`);
    return result;
  }
  if (!tools().ffprobe) {
    add.fail('take', 'master', tools().why.ffprobe, 'run `dolly doctor` to see how to install ffprobe');
    return result;
  }
  try {
    probe(clip.paths.master);
  } catch (error) {
    add.fail('take', 'master', `cannot read the master: ${error.message.split('\n')[0]}`, `run ${run('record')}`);
    return result;
  }
  const take = readJson(clip.paths.take);
  if (clip.file && mtime(clip.file) > mtime(clip.paths.master)) {
    add.note('take', 'take', 'the scenario changed after the take was recorded', `if the change is to the take itself (TIMING, targets, boxes, meta), run ${run('record')}`);
  }
  for (const mode of result.modes) {
    if (mode === 'demo') await checkDemo(project, clip, take, add, run);
    else await checkFilm(project, clip, take, add, run, onStep);
  }
  result.ready = result.failures.length === 0;
  return result;
}
