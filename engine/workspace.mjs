/**
 * A workspace: the folder where someone's clips live, apart from the tool.
 * It holds a dolly.json and, by default:
 *
 *   projects/<product>/   project.json, scenarios/, cameras/   (keep in git)
 *   masters/<product>/    raw takes and their take files        (large, gitignored)
 *   out/<product>/        rendered clips and posters            (gitignored)
 *   .dolly/               scratch: frames, proxies, logs        (gitignored)
 *
 * Dolly finds it the way ESLint finds its config: from the current folder
 * upwards, or from DOLLY_WORKSPACE, or from --workspace.
 */
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { readJson } from './files.mjs';

export const WORKSPACE_FILE = 'dolly.json';

/** A path with a leading ~ expanded to the home folder, made absolute from `base`. */
export const expand = (p, base = process.cwd()) => (p ? resolve(base, p.replace(/^~(?=$|\/)/, homedir())) : p);

/** The folder holding dolly.json at or above `from`, or null. */
export function findRoot(from = process.cwd()) {
  for (let dir = resolve(from); ; dir = dirname(dir)) {
    if (existsSync(join(dir, WORKSPACE_FILE))) return dir;
    if (dirname(dir) === dir) return null;
  }
}

/** The folder `dolly setup` makes beside a product's repo when there is no workspace yet. */
export const BESIDE = 'dolly-clips';

/**
 * The repo of the product at `dir`: the nearest folder at or above it with
 * a .git, else the nearest with a package.json, else `dir`. A .git at the
 * home folder or above it (a dotfiles repo, say) is not a product's.
 */
export function productRoot(dir, home = homedir()) {
  const above = (d) => home === d || home.startsWith(`${d}/`) || dirname(d) === d;
  const find = (marker) => {
    for (let d = resolve(dir); !above(d); d = dirname(d)) {
      if (existsSync(join(d, marker))) return d;
    }
    return null;
  };
  return find('.git') ?? find('package.json') ?? resolve(dir);
}

/**
 * Where `dolly setup` keeps the clips of the product at `dir`: dolly-clips/
 * beside its repo, so they are never inside it. Throws for a product at the
 * home folder or above, which has no beside.
 */
export function workspaceBeside(dir, home = homedir()) {
  const root = productRoot(dir, home);
  if (root === home || home.startsWith(`${root}/`) || dirname(root) === root) {
    throw new Error(`${root} is not a product's repo; run \`dolly setup\` in one, or pass --workspace DIR`);
  }
  return { root, dir: join(dirname(root), BESIDE) };
}

/**
 * Load a workspace: `workspace` (or DOLLY_WORKSPACE) when given, else the
 * nearest dolly.json at or above `cwd`. Throws, with the way out, when there is none.
 * @param {{workspace?: string, cwd?: string}} [options]
 * @returns {{root: string, config: object, paths: {projects: string, masters: string, out: string, tmp: string}, rel: (path: string) => string}}
 */
export function loadWorkspace({ workspace, cwd = process.cwd() } = {}) {
  const explicit = expand(workspace ?? process.env.DOLLY_WORKSPACE);
  const root = explicit ?? findRoot(cwd);
  if (!root || !existsSync(join(root, WORKSPACE_FILE))) {
    throw new Error(explicit
      ? `${explicit} is not a Dolly workspace (it has no ${WORKSPACE_FILE}); \`dolly init\` there makes it one`
      : `this folder is not in a Dolly workspace (there is no ${WORKSPACE_FILE} here or above); \`dolly init\` makes one, or pass --workspace DIR`);
  }
  const config = readJson(join(root, WORKSPACE_FILE));
  const at = (key, fallback) => resolve(root, config[key] ?? fallback);
  return {
    root,
    config,
    paths: {
      projects: at('projects', 'projects'),
      masters: at('masters', 'masters'),
      out: at('out', 'out'),
      tmp: at('tmp', '.dolly'),
    },
    /** A path as the workspace sees it, for messages. */
    rel: (p) => (p.startsWith(`${root}/`) ? p.slice(root.length + 1) : p),
  };
}
