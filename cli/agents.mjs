/**
 * Putting Dolly's skill where coding agents read it. Only places an agent's
 * own docs name (checked October 2026):
 *
 *   Claude Code  ~/.claude/skills/<name>/SKILL.md (or $CLAUDE_CONFIG_DIR/skills)
 *   Codex        ~/.agents/skills/<name>/SKILL.md, symlinks followed
 *   Cursor       ~/.cursor/skills and ~/.agents/skills, and ~/.claude/skills
 *                for compatibility, so the Claude Code one serves it
 *
 * `npx skills add RexO77/dolly` finds skill/SKILL.md as it is: the skills CLI
 * looks one folder down from a repo's root.
 */
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join, resolve, sep } from 'node:path';
import { PACKAGE } from '../engine/config.mjs';

/** Dolly's skill folder, in this install. */
export const SKILL = join(PACKAGE, 'skill');

/** Whether this Dolly runs from npx's cache, which npm may clear: a link into it would break. */
export const fromNpx = (pkg = PACKAGE) => pkg.includes(`${sep}_npx${sep}`);

/** Whether `name` runs as a command, not counting npx's own folders (npx puts the package it runs on PATH). */
export function onPath(name, env = process.env) {
  const names = process.platform === 'win32' ? [`${name}.cmd`, `${name}.exe`] : [name];
  return (env.PATH ?? '').split(delimiter)
    .filter((dir) => dir && !fromNpx(dir) && !dir.startsWith(join(PACKAGE, 'node_modules')))
    .some((dir) => names.some((n) => existsSync(join(dir, n))));
}

/**
 * Where the skill goes, per agent, and whether that agent is here. Claude
 * Code always; Codex when ~/.codex exists or `codex` runs.
 */
export function skillTargets({ env = process.env, home = homedir() } = {}) {
  return [
    { agent: 'Claude Code', dir: join(env.CLAUDE_CONFIG_DIR ? resolve(env.CLAUDE_CONFIG_DIR) : join(home, '.claude'), 'skills', 'dolly'), present: true },
    { agent: 'Codex', dir: join(home, '.agents', 'skills', 'dolly'), present: existsSync(join(home, '.codex')) || onPath('codex', env) },
  ];
}

/** Whether `dir` holds Dolly's skill (a SKILL.md named dolly), so it is ours to replace. */
function isDollySkill(dir) {
  try {
    return /^name:\s*dolly\s*$/m.test(readFileSync(join(dir, 'SKILL.md'), 'utf8'));
  } catch {
    return false;
  }
}

/**
 * Put the skill at `target`: a link to `source`, or a copy with `copy`.
 * Replaces only an earlier Dolly skill (or a link that leads nowhere), and
 * leaves anything else alone. Returns {action, why}: action is 'linked',
 * 'copied', 'kept' (already linked to `source`) or 'left' (something else is there).
 */
export function installSkill(target, { source = SKILL, copy = false } = {}) {
  const stat = lstatSync(target, { throwIfNoEntry: false });
  let replaced = false;
  if (stat?.isSymbolicLink()) {
    const to = resolve(dirname(target), readlinkSync(target));
    if (!copy && existsSync(to) && realpathSync(to) === realpathSync(source)) return { action: 'kept', why: 'it already links to this Dolly' };
    if (existsSync(to) && !isDollySkill(to)) return { action: 'left', why: `it links to ${to}, which is not Dolly's skill` };
    rmSync(target);
    replaced = true;
  } else if (stat) {
    if (!stat.isDirectory() || !isDollySkill(target)) return { action: 'left', why: 'something that is not Dolly\'s skill is already there' };
    rmSync(target, { recursive: true });
    replaced = true;
  }
  mkdirSync(dirname(target), { recursive: true });
  if (copy) cpSync(source, target, { recursive: true });
  else symlinkSync(source, target, process.platform === 'win32' ? 'junction' : 'dir');
  return { action: copy ? 'copied' : 'linked', why: replaced ? 'in place of an earlier one' : null };
}
