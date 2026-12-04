import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findRoot, loadWorkspace, productRoot, workspaceBeside } from '../engine/workspace.mjs';
import { listProjects, loadProject, clipUrl } from '../engine/config.mjs';

function workspace() {
  const root = mkdtempSync(join(tmpdir(), 'dolly-ws-'));
  writeFileSync(join(root, 'dolly.json'), '{}');
  mkdirSync(join(root, 'projects', 'shop', 'scenarios'), { recursive: true });
  writeFileSync(join(root, 'projects', 'shop', 'project.json'), JSON.stringify({ name: 'shop', alias: 's', base: 'http://localhost:3000', query: { demo: '1' } }));
  return root;
}

test('a workspace is found from any folder inside it', () => {
  const root = workspace();
  assert.equal(findRoot(join(root, 'projects', 'shop', 'scenarios')), root);
  assert.equal(findRoot(tmpdir()), null);
});

test('projects load by name or alias, with paths inside the workspace', async () => {
  const ws = loadWorkspace({ workspace: workspace() });
  assert.deepEqual(listProjects(ws).map((p) => p.name), ['shop']);
  const p = await loadProject(ws, 's');
  assert.equal(p.name, 'shop');
  assert.equal(p.paths.masters, join(ws.root, 'masters', 'shop'));
  assert.equal(p.paths.tmp, join(ws.root, '.dolly', 'shop'));
});

test('setup keeps clips beside the product repo, never inside it', () => {
  const home = mkdtempSync(join(tmpdir(), 'dolly-home-'));
  const repo = join(home, 'code', 'shop');
  mkdirSync(join(repo, '.git'), { recursive: true });
  mkdirSync(join(repo, 'apps', 'web', 'src'), { recursive: true });
  writeFileSync(join(repo, 'apps', 'web', 'package.json'), '{}');
  /* From anywhere in the repo, even a package of a monorepo, the repo is the product. */
  assert.equal(productRoot(join(repo, 'apps', 'web', 'src'), home), repo);
  assert.deepEqual(workspaceBeside(join(repo, 'apps', 'web'), home), { root: repo, dir: join(home, 'code', 'dolly-clips') });
});

test('a dotfiles repo at home is not a product, and home itself has no beside', () => {
  const home = mkdtempSync(join(tmpdir(), 'dolly-home-'));
  mkdirSync(join(home, '.git'));
  const app = join(home, 'code', 'app');
  mkdirSync(join(app, 'src'), { recursive: true });
  writeFileSync(join(app, 'package.json'), '{}');
  assert.equal(productRoot(join(app, 'src'), home), app);
  assert.equal(workspaceBeside(app, home).dir, join(home, 'code', 'dolly-clips'));
  assert.throws(() => workspaceBeside(home, home), /not a product's repo/);
});

test('outside a workspace the error says how to make one', () => {
  assert.throws(() => loadWorkspace({ cwd: tmpdir() }), /dolly init/);
});

test('a clip URL keeps its hash route and puts the query before it', async () => {
  const p = await loadProject(loadWorkspace({ workspace: workspace() }), 'shop');
  assert.equal(clipUrl(p, { url: '/#/browser', query: p.query }), 'http://localhost:3000/?demo=1#/browser');
  assert.equal(clipUrl(p, { url: '/lab/?v=4', query: p.query }), 'http://localhost:3000/lab/?v=4&demo=1');
});

test('relative folders in project.json are relative to the workspace, not where Dolly runs', async () => {
  const root = workspace();
  writeFileSync(join(root, 'projects', 'shop', 'project.json'), JSON.stringify({ base: 'http://localhost:3000', start: { cwd: 'app', cmd: 'node serve.mjs' }, deliver: { default: 'site/media' } }));
  const p = await loadProject(loadWorkspace({ workspace: root }), 'shop');
  assert.equal(p.start.cwd, join(root, 'app'));
  assert.equal(p.deliver.default, join(root, 'site', 'media'));
});
