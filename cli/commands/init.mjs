/**
 * `dolly init` makes a workspace; `dolly init <project>` adds a product to
 * one. The work is in ../projects.mjs, which `dolly setup` shares.
 */
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { expand } from '../../engine/workspace.mjs';
import { addProject, makeWorkspace } from '../projects.mjs';
import { displayPath } from '../util.mjs';
import { addScenario } from '../scaffold.mjs';
import { columns } from '../ui.mjs';

export const usage = 'init [project]';
export const summary = 'Make a workspace, or add a product to it';
export const details = `Without a project name, the current folder becomes a workspace: where your
clips live, beside your products and never inside one. With one, Dolly reads
the product's package.json for its dev script, framework and port, then
writes projects/<project>/ with a project.json and a first scenario.
\`dolly setup\`, run in a product's repo, does both for you.

For a project already there, --demo or --launch writes one more scenario
from Dolly's templates: a demo clip's, or a launch film's (dark, at 4x, in
slow motion, with its film written as a hook, features and a payoff).`;
export const flags = [
  ['--from DIR', "the product's repo, read (never written) for its dev script, framework and port"],
  ['--base URL', 'where the product answers, for one that already runs somewhere'],
  ['--port N', 'the port to pin its dev server to, instead of the one inferred'],
  ['--alias NAME', 'a short name for the project (default: the initials of a hyphenated name, or the first three letters of a longer one)'],
  ['--demo CLIP', 'add a demo scenario named CLIP to a project already there'],
  ['--launch CLIP', 'add a launch film scenario named CLIP to a project already there'],
];
export const examples = ['dolly init', 'dolly init shop --from ~/code/shop', 'dolly init docs --base https://docs.example.com', 'dolly init shop --launch shop-launch'];

export default async function init({ args, flags: options, project, ui }) {
  if (options.demo || options.launch) return addScenario({ name: args[0], options, project, ui });
  const tty = Boolean(process.stdin.isTTY && process.stdout.isTTY);
  const rl = tty ? createInterface({ input: process.stdin, output: process.stdout }) : null;
  const ask = async (question, fallback = '') => {
    const answer = (await rl.question(`${question}${fallback ? ` (${fallback})` : ''}: `)).trim();
    return answer || fallback;
  };
  try {
    if (!args.length && !options.from && !options.base) {
      makeWorkspace(resolve(expand(options.workspace) ?? process.cwd()), ui);
      ui.summary([['next', 'dolly init <project> --from <repo>']]);
      return;
    }
    const { handle, clip, dir, scenario, keptScenario } = await addProject({ name: args[0], options, tty, ask, ui });
    const steps = [
      [`dolly inspect ${handle}`, "list the page's controls, with their boxes, and a screenshot"],
      [`edit ${displayPath(scenario)}`, 'set TARGET and PANEL from what inspect lists, and the TIMING'],
      [`dolly record ${handle} ${clip}`, 'record a take in the real product, and its camera'],
      [`dolly studio ${handle} ${clip}`, 'watch the camera over the take, direct it, render'],
    ];
    ui.summary([
      ['made', [
        displayPath(join(dir, 'project.json')),
        ui.pair(displayPath(scenario), keptScenario ? 'it was already there, so it is kept as it was' : null),
        `${displayPath(join(dir, 'cameras'))}/`,
      ]],
      ['next', columns(steps.map(([step, why]) => [step, ui.dim(why)]))],
    ]);
    ui.line();
    ui.info('before `dolly deliver`, name a folder under "deliver" in project.json, like "default": "~/site/public/media"', null, { indent: 0 });
  } finally {
    rl?.close();
  }
}
