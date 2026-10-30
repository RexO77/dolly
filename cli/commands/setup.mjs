/**
 * `dolly setup`, run in a product's repo: everything between installing
 * Dolly and asking an agent for a clip. It checks the machine, finds or
 * makes a workspace beside the product, adds the product to it, puts the
 * skill where agents read it, and ends on the prompt to paste. Nothing is
 * asked: each step says what it did and why, and running it again changes
 * nothing that is already right.
 */
import { existsSync, realpathSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { listProjects } from '../../engine/config.mjs';
import { readJson } from '../../engine/files.mjs';
import { WORKSPACE_FILE, expand, findRoot, loadWorkspace, productRoot, workspaceBeside } from '../../engine/workspace.mjs';
import { checkMachine, printChecks } from '../checks.mjs';
import { addProject, makeWorkspace } from '../projects.mjs';
import { fromNpx, installSkill, onPath, skillTargets } from '../agents.mjs';
import { displayPath } from '../util.mjs';

export const usage = 'setup';
export const summary = 'Set Dolly up for the product in this folder, in one go';
export const details = `Run it in your product's repo (\`npx @nischalskanda/dolly setup\` works before
Dolly is installed). It checks Node, ffmpeg and Google Chrome; uses the
workspace above this folder, or --workspace, or DOLLY_WORKSPACE, or makes
dolly-clips/ beside the repo (never inside it); adds the product, read from
its package.json; and links Dolly's skill into ~/.claude/skills (and
~/.agents/skills when Codex is here). It ends on the prompt to give your agent.
Running it again keeps what is already set up.`;
export const flags = [
  ['--name NAME', 'the project\'s name (default: the folder\'s)'],
  ['--port N', 'the port its dev server serves on, when Dolly cannot tell'],
  ['--base URL', 'where the product answers, for one that already runs somewhere'],
  ['--alias NAME', 'a short name for the project'],
  ['--no-skill', 'leave the agent skill alone'],
];
export const examples = ['npx @nischalskanda/dolly setup', 'dolly setup --port 4000', 'dolly setup --workspace ~/clips'];

/** The workspace to use, and why that one. */
function chooseWorkspace(options, cwd) {
  if (options.workspace) return { dir: expand(options.workspace), why: '--workspace' };
  if (process.env.DOLLY_WORKSPACE) return { dir: expand(process.env.DOLLY_WORKSPACE), why: 'DOLLY_WORKSPACE' };
  const found = findRoot(cwd);
  if (found) return { dir: found, why: 'found above this folder' };
  const beside = workspaceBeside(cwd);
  return { dir: beside.dir, why: `beside ${basename(beside.root)}, so clips never land in its repo` };
}

/** The project already made for the product at `from`: the one whose dev server starts there, or one of its name that starts nothing. */
function existingProject(ws, from, name) {
  const real = (p) => (existsSync(p) ? realpathSync(p) : p);
  return listProjects(ws).find((p) => {
    const { start } = readJson(join(p.dir, 'project.json'));
    return start?.cwd ? real(expand(start.cwd, ws.root)) === real(from) : p.name === name;
  });
}

/** The product's folder: the nearest package.json at or above here, within its repo, else here. */
function productFolder(cwd) {
  const root = productRoot(cwd);
  for (let d = cwd; ; d = dirname(d)) {
    if (existsSync(join(d, 'package.json'))) return d;
    if (d === root || dirname(d) === d) return cwd;
  }
}

export default async function setup({ flags: options, ui }) {
  const cwd = process.cwd();

  ui.header('This machine');
  const machine = await checkMachine(ui);
  printChecks(ui, machine);
  const failed = machine.filter((r) => r.ok === false);
  ui.line();
  if (failed.length) {
    const chrome = failed.some((r) => r.label === 'Chrome');
    ui.fail(`${failed.map((r) => r.label).join(', ')} ${failed.length > 1 ? 'need' : 'needs'} fixing first: run the fix above, then \`dolly setup\` again.`, chrome ? 'Dolly records in the Chrome you have and never downloads a browser' : null, { indent: 0 });
    process.exitCode = 1;
    return;
  }

  /* The workspace: one named or found, else dolly-clips/ beside the repo. */
  const from = productFolder(cwd);
  const chosen = chooseWorkspace(options, cwd);
  if (existsSync(join(chosen.dir, WORKSPACE_FILE))) {
    ui.ok(`using the workspace in ${displayPath(chosen.dir)}`, chosen.why, { indent: 0 });
  } else {
    const repo = productRoot(from);
    if (chosen.dir === repo || chosen.dir.startsWith(`${repo}/`)) throw new Error(`${displayPath(chosen.dir)} is inside ${displayPath(repo)}; keep clips beside the product, not in it`);
    makeWorkspace(chosen.dir, ui, chosen.why);
  }
  const ws = loadWorkspace({ workspace: chosen.dir });

  /* The product: added once, kept after that. */
  let name = options.name ?? basename(from).toLowerCase().replace(/[^\w.-]+/g, '-').replace(/^[^\w]+/, '');
  const known = existingProject(ws, from, name);
  let handle;
  if (known) {
    ({ name } = known);
    handle = known.alias ?? known.name;
    ui.ok(`${known.name} is already in the workspace`, `${displayPath(join(known.dir, 'project.json'))} is kept as it is`, { indent: 0 });
  } else {
    ({ handle } = await addProject({ name, options: { ...options, from, workspace: chosen.dir }, ui }));
  }

  /* The skill, where each agent that is here reads it. */
  if (options.skill !== false) {
    ui.line();
    const copy = fromNpx();
    for (const target of skillTargets().filter((t) => t.present)) {
      const { action, why } = installSkill(target.dir, { copy });
      const where = displayPath(target.dir);
      const who = target.agent === 'Claude Code' && existsSync(join(homedir(), '.cursor')) ? 'Claude Code and Cursor' : target.agent;
      if (action === 'left') ui.note(`left ${where} alone: ${why}`, `${who} will not see Dolly's skill until it is moved`, { indent: 0 });
      else if (action === 'kept') ui.ok(`${who} already has Dolly's skill`, `${where} links to this Dolly`, { indent: 0 });
      else ui.ok(`${action} Dolly's skill to ${where}`, [why, copy ? 'a copy, since this Dolly runs from npx; once it is installed, `dolly setup` links it instead' : `${who} reads it in new sessions`], { indent: 0 });
    }
  }

  const installed = onPath('dolly');
  ui.summary([
    ['paste', [`Make a demo clip of ${name}'s settings page with Dolly.`, ui.dim('into your coding agent, in this repo; name any page or flow')]],
    ['next', installed
      ? ui.pair(`dolly studio ${handle}`, 'once your agent has recorded the clip: direct the camera')
      : ui.pair('npm install -g @nischalskanda/dolly', 'so you and your agent can run `dolly`')],
  ]);
}
