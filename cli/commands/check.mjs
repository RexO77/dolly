import { loadClip, matchClips } from '../../engine/config.mjs';
import { checkClip } from '../../engine/check.mjs';
import { eachClip } from '../steps.mjs';

export const usage = 'check <project> [clip...]';
export const summary = 'Tell whether a clip is ready to hand over, and what to fix';
export const details = `Reads a clip the way the rest of Dolly does, in one go: that it is
recorded, then its demo camera against the grammar (every beat lands while
the camera holds, the last hold is long enough, no lean softens the
picture), and its launch film by the judge (its take, then a still from the
middle of each shot). Every failure names its fix.

It exits with 1 while anything fails, so an agent can loop on it: fix, then
check again, until it passes. Without clip names, every clip is checked.`;
export const flags = [['--json', 'print the findings as JSON, for a script or an agent']];
export const examples = ['dolly check shop shop-first', 'dolly check shop shop-launch --json'];

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The command a fix starts with, if it names one. */
const commandIn = (fix) => /`(dolly [^`]+)`/.exec(fix ?? '')?.[1];

/** Where a finding sits: its cut, and its shot or moment. */
function where(f) {
  const at = f.shot ? `shot ${f.shot}${f.part ? ` (${f.part})` : ''}` : f.t !== undefined ? `at ${f.t.toFixed(2)}s` : null;
  return [f.mode, at].filter(Boolean).join(', ');
}

/** One clip's findings: failures with their fixes, then notes, then what holds. */
function report(ui, result) {
  for (const f of result.failures) {
    ui.fail(f.text, where(f));
    if (f.fix) ui.line(`      ${ui.dim('fix:')} ${ui.code(f.fix)}`);
  }
  for (const n of result.notes) {
    ui.note(n.text, n.mode);
    if (n.fix) ui.line(`      ${ui.dim(ui.code(n.fix))}`);
  }
  for (const p of result.passes) ui.ok(p.text, p.mode);
  if (result.ready) ui.ok(`ready: the ${result.modes.join(' and the ')} checked, nothing to fix`);
}

export default async function check({ args: [name, ...patterns], flags, project, ui }) {
  const p = await project(name);
  const handle = p.alias ?? p.name;
  const names = matchClips(p, patterns, { recorded: true });
  if (!names.length) {
    if (flags.json) ui.line(JSON.stringify({ project: p.name, ready: false, clips: [] }, null, 2));
    else ui.line(ui.code(`${p.name} has no clips yet: write a scenario, then \`dolly record ${handle} <clip>\``));
    process.exitCode = 1;
    return;
  }

  if (flags.json) {
    const clips = [];
    for (const clipName of names) {
      try {
        clips.push(await checkClip(p, await loadClip(p, clipName)));
      } catch (error) {
        clips.push({ clip: clipName, modes: [], ready: false, failures: [{ mode: 'take', check: 'error', text: error.message }], notes: [], passes: [] });
      }
    }
    const ready = clips.every((c) => c.ready);
    const next = ready ? `dolly studio ${handle}${clips.length === 1 ? ` ${clips[0].clip}` : ''}` : commandIn(clips.flatMap((c) => c.failures)[0]?.fix) ?? null;
    ui.line(JSON.stringify({ project: p.name, ready, next, clips }, null, 2));
    if (!ready) process.exitCode = 1;
    return;
  }

  const results = await eachClip(ui, names, async (clipName) => {
    const clip = await loadClip(p, clipName);
    const run = ui.sequence();
    const result = await checkClip(p, clip, {
      onStep: (_, { index, shots }) => run.next(`judging shot ${index + 1}/${shots}`, { transient: true }),
    });
    run.end();
    report(ui, result);
    return result;
  });
  const failing = results.filter((r) => !r.ready);
  if (failing.length) process.exitCode = 1;
  if (!results.length) return;
  const one = results.length === 1 ? ` ${results[0].clip}` : '';
  const firstFix = failing.flatMap((r) => r.failures).map((f) => commandIn(f.fix)).find(Boolean);
  ui.summary([
    ['ready', results.filter((r) => r.ready).map((r) => r.clip)],
    ['to fix', failing.map((r) => ui.pair(r.clip, plural(r.failures.length, 'failure')))],
    ['took', ui.took()],
    ['next', failing.length ? (firstFix ? `${firstFix}, then \`dolly check ${handle}${one}\`` : `dolly check ${handle}${one}`) : `dolly studio ${handle}${one}`],
  ]);
}
