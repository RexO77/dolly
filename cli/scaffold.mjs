/* A new scenario in a project that exists, from Dolly's templates: a demo clip's or a launch film's. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PACKAGE } from '../engine/config.mjs';
import { displayPath } from './util.mjs';
import { columns } from './ui.mjs';

const NAME = /^[\w][\w.-]*$/;
const TEMPLATES = { demo: 'scenario.mjs', launch: 'launch.mjs' };

/** Write `projects/<p>/scenarios/<clip>.mjs` from the `kind` template ('demo' or 'launch'). Returns its path. */
export function writeScenario(project, clip, kind) {
  if (!NAME.test(clip) || clip.endsWith('-draft')) throw new Error(`"${clip}" cannot be a clip name: use letters, digits, - . _ (and not -draft at the end)`);
  const file = join(project.paths.scenarios, `${clip}.mjs`);
  if (existsSync(file)) throw new Error(`${displayPath(file)} already exists; edit it, or pick another name`);
  const handle = project.alias ?? project.name;
  const template = readFileSync(join(PACKAGE, 'templates', TEMPLATES[kind]), 'utf8');
  mkdirSync(project.paths.scenarios, { recursive: true });
  writeFileSync(file, template.replaceAll('__PROJECT__', handle).replaceAll('__CLIP__', clip));
  return file;
}

/** `dolly init <project> --demo <clip>` or `--launch <clip>`: the scenario, then the steps that take it to a checked draft. */
export async function addScenario({ name, options, project, ui }) {
  if (options.demo && options.launch) throw new Error('pass --demo or --launch, not both: each writes one scenario');
  const p = await project(name);
  const kind = options.launch ? 'launch' : 'demo';
  const clip = options.launch ?? options.demo;
  const file = writeScenario(p, clip, kind);
  const handle = p.alias ?? p.name;
  ui.ok(`wrote a ${kind === 'launch' ? 'launch film' : 'demo'} scenario for ${p.name}`, displayPath(file), { indent: 0 });
  const steps = [
    [`dolly inspect ${handle}`, "list the page's controls, with their boxes, and a screenshot"],
    [`edit ${displayPath(file)}`, kind === 'launch' ? 'set the targets, the TIMING and the film from what inspect lists' : 'set TARGET and PANEL from what inspect lists, and the TIMING'],
    [`dolly record ${handle} ${clip}`, 'record a take in the real product'],
    [kind === 'launch' ? `dolly film ${handle} ${clip} --draft` : `dolly render ${handle} ${clip} --draft`, 'a quick draft to look at'],
    [`dolly check ${handle} ${clip}`, 'fix what it reports until it passes'],
  ];
  ui.summary([['next', columns(steps.map(([step, why]) => [step, ui.dim(why)]))]]);
}
