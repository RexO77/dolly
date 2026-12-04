import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installSkill, SKILL } from '../cli/agents.mjs';
import { parse } from '../cli/util.mjs';
import { aliasFor, framework, scriptPort, startCommand } from '../cli/product.mjs';
import { ffmpeg } from '../engine/ffmpeg.mjs';

const BIN = fileURLToPath(new URL('../bin/dolly.mjs', import.meta.url));

/** Run `dolly` in `cwd`, off a terminal, with no workspace from the environment. */
function dolly(cwd, ...args) {
  const env = { ...process.env };
  delete env.DOLLY_WORKSPACE;
  const r = spawnSync(process.execPath, [BIN, ...args], { cwd, env, encoding: 'utf8' });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

const scratch = () => mkdtempSync(join(tmpdir(), 'dolly-cli-'));

/** A product repo that runs Vite, with a lockfile. */
function viteRepo(parent, name, { script = 'vite' } = {}) {
  const dir = join(parent, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, scripts: { dev: script }, devDependencies: { vite: '^6' } }));
  writeFileSync(join(dir, 'pnpm-lock.yaml'), '');
  return dir;
}

test('flags take values inline or after, repeat into --query, and a valued flag without a value is an error', () => {
  const valued = new Set(['takes', 'port']);
  assert.deepEqual(parse(['record', 'shop', '--takes', '3', '--port=4801', '--render', '--no-open', '--query', 'demo=1', '--query=a=b=c'], valued), {
    args: ['record', 'shop'],
    flags: { query: { demo: '1', a: 'b=c' }, takes: '3', port: '4801', render: true, open: false },
  });
  assert.throws(() => parse(['--takes'], valued), /--takes needs a value/);
  assert.throws(() => parse(['--takes', '--render'], valued), /--takes needs a value/);
  assert.deepEqual(parse(['-h', '-v']).flags, { query: {}, help: true, version: true });
});

test('help lists every command, and each command has its own help', () => {
  const { code, out } = dolly(tmpdir(), 'help');
  assert.equal(code, 0);
  for (const name of ['setup', 'init', 'doctor', 'inspect', 'record', 'studio', 'render', 'deliver', 'list', 'direct', 'poster', 'stills']) {
    assert.match(out, new RegExp(`dolly ${name}\\b`));
    const own = dolly(tmpdir(), name, '--help');
    assert.equal(own.code, 0, own.err);
    assert.match(own.out, new RegExp(`^dolly ${name}`));
  }
  assert.match(dolly(tmpdir(), 'help', 'storyboard').out, /^dolly studio/, 'storyboard still works, as the Studio');
});

test('a mistyped command or flag stops with a pointer to help', () => {
  const command = dolly(tmpdir(), 'recrod');
  assert.equal(command.code, 1);
  assert.match(command.err, /no command "recrod"/);
  const flag = dolly(tmpdir(), 'render', 'shop', '--redirct');
  assert.equal(flag.code, 1);
  assert.match(flag.err, /no --redirct flag.*dolly help render/);
});

test('outside a workspace a command says how to make one', () => {
  const r = dolly(scratch(), 'list');
  assert.equal(r.code, 1);
  assert.match(r.err, /dolly init/);
});

test('setup, in a product repo, makes a workspace beside it, adds it, links the skill, and keeps all that when run again', (t) => {
  const home = scratch();
  const repo = viteRepo(join(home, 'code'), 'shop');
  mkdirSync(join(repo, '.git'));
  const before = readdirSync(repo).sort();
  /* A home of its own, so the skill never lands in the real ~/.claude. */
  const env = { ...process.env, HOME: home };
  delete env.DOLLY_WORKSPACE;
  delete env.CLAUDE_CONFIG_DIR;
  const setup = () => {
    const r = spawnSync(process.execPath, [BIN, 'setup'], { cwd: repo, env, encoding: 'utf8' });
    return { code: r.status, out: r.stdout, err: r.stderr };
  };

  const first = setup();
  if (first.code === 1 && /fixing first/.test(first.out)) return t.skip('this machine cannot run Dolly');
  assert.equal(first.code, 0, first.err);
  const ws = join(home, 'code', 'dolly-clips');
  assert.ok(existsSync(join(ws, 'dolly.json')), 'the workspace is beside the repo');
  assert.equal(JSON.parse(readFileSync(join(ws, 'projects', 'shop', 'project.json'), 'utf8')).base, 'http://localhost:5173');
  assert.equal(realpathSync(join(home, '.claude', 'skills', 'dolly')), realpathSync(fileURLToPath(new URL('../skill', import.meta.url))));
  assert.match(first.out, /Make a demo clip of shop's settings page with Dolly\./);
  assert.deepEqual(readdirSync(repo).sort(), before, 'nothing is written into the product repo');

  const again = setup();
  assert.equal(again.code, 0, again.err);
  assert.match(again.out, /using the workspace in .*dolly-clips/);
  assert.match(again.out, /shop is already in the workspace/);
  assert.match(again.out, /already has Dolly's skill/);
});

test('setup keeps a copied skill and leaves a skill folder with user files alone', (t) => {
  const root = scratch();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const target = join(root, 'dolly');
  const skill = readFileSync(join(SKILL, 'SKILL.md'), 'utf8');
  assert.equal(installSkill(target, { copy: true }).action, 'copied');
  const notes = join(target, 'custom-notes.md');
  writeFileSync(notes, 'My notes\n');

  for (const copy of [false, true]) {
    const result = installSkill(target, { copy });
    assert.equal(result.action, 'left');
    assert.ok(lstatSync(target).isDirectory());
    assert.equal(readFileSync(notes, 'utf8'), 'My notes\n');
    assert.equal(readFileSync(join(target, 'SKILL.md'), 'utf8'), skill);
  }

  rmSync(notes);
  assert.equal(installSkill(target, { copy: true }).action, 'kept');
  writeFileSync(join(target, 'SKILL.md'), `${skill}\nMy custom instructions\n`);
  assert.equal(installSkill(target, { copy: true }).action, 'left');
  assert.match(readFileSync(join(target, 'SKILL.md'), 'utf8'), /My custom instructions/);
});

test('init makes a workspace once, and refuses to make another inside it', () => {
  const root = scratch();
  assert.equal(dolly(root, 'init').code, 0);
  assert.ok(existsSync(join(root, 'dolly.json')));
  assert.match(readFileSync(join(root, '.gitignore'), 'utf8'), /masters\//);
  mkdirSync(join(root, 'inner'));
  const again = dolly(join(root, 'inner'), 'init');
  assert.equal(again.code, 1);
  assert.match(again.err, /inside the workspace/);
});

test('init adds a product from its repo: its manager, port and a start command that pins it', () => {
  const root = scratch();
  const repo = viteRepo(root, 'field-notes');
  const ws = join(root, 'clips');
  mkdirSync(ws);
  dolly(ws, 'init');
  const r = dolly(ws, 'init', '--from', repo);
  assert.equal(r.code, 0, r.err);
  const project = JSON.parse(readFileSync(join(ws, 'projects', 'field-notes', 'project.json'), 'utf8'));
  assert.equal(project.alias, 'fn');
  assert.equal(project.base, 'http://localhost:5173');
  assert.equal(project.start.cmd, 'pnpm run dev --port 5173 --strictPort');
  assert.ok(existsSync(join(ws, 'projects', 'field-notes', 'scenarios', 'fn-first.mjs')));

  const second = dolly(ws, 'init', 'blog', '--from', viteRepo(root, 'blog'));
  assert.equal(second.code, 0, second.err);
  const blog = JSON.parse(readFileSync(join(ws, 'projects', 'blog', 'project.json'), 'utf8'));
  assert.equal(blog.base, 'http://localhost:5174', 'a port another project uses moves to the next free one');
});

test('init refuses what would go wrong later', () => {
  const root = scratch();
  const repo = viteRepo(root, 'shop', { script: 'vite --port 4000' });
  const ws = join(root, 'clips');
  mkdirSync(ws);
  dolly(ws, 'init');
  assert.match(dolly(ws, 'init', 'shop', '--from', repo, '--port', '5000').err, /pins port 4000/);
  assert.match(dolly(ws, 'init', 'shop', '--base').err, /--base needs a value/);
  assert.match(dolly(ws, 'init', 'shop', '--base', 'localhost').err, /--base takes a URL/);
  assert.match(dolly(ws, 'init', 'shop', '--from', join(root, 'nope')).err, /no folder at/);
  assert.equal(dolly(ws, 'init', 'shop', '--from', repo).code, 0);
  assert.match(dolly(ws, 'init', 'shop', '--from', repo).err, /already exists/);
  assert.match(dolly(ws, 'init', 'shop2', '--from', repo, '--alias', 'shop').err, /already goes by "shop"/);
  const inside = join(repo, 'clips');
  mkdirSync(inside);
  dolly(inside, 'init');
  assert.match(dolly(inside, 'init', 'shop', '--from', repo).err, /keep clips beside the product/);
});

test('the product is read for its framework, pinned port and start command', () => {
  assert.equal(framework({ scripts: { dev: 'next dev' } }, 'dev').id, 'next');
  assert.equal(framework({ scripts: { dev: 'vite' }, devDependencies: { '@sveltejs/kit': '2' } }, 'dev').id, 'sveltekit');
  assert.equal(framework({ scripts: { start: 'node server.js' } }, 'start').id, 'plain');
  assert.equal(scriptPort('vite --port 5190'), 5190);
  assert.equal(scriptPort('PORT=3002 react-scripts start'), 3002);
  assert.equal(scriptPort('astro dev'), null);
  assert.equal(startCommand({ pm: 'npm', script: 'dev', id: 'vite', cmd: 'vite', port: 5173 }).line, 'npm run dev -- --port 5173 --strictPort');
  assert.equal(startCommand({ pm: 'yarn', script: 'start', id: 'cra', cmd: 'react-scripts start', port: 3000 }).line, 'PORT=3000 BROWSER=none yarn run start');
  assert.equal(aliasFor('field-notes', new Set()), 'fn');
  assert.equal(aliasFor('library', new Set()), 'lib');
  assert.equal(aliasFor('shop', new Set()), null);
  assert.equal(aliasFor('field-notes', new Set(['fn'])), null);
});

test('list shows each clip\'s demo and its launch film, and the next thing to run', () => {
  const ws = scratch();
  dolly(ws, 'init');
  const project = join(ws, 'projects', 'shop');
  const at = (...parts) => {
    mkdirSync(join(...parts.slice(0, -1)), { recursive: true });
    return join(...parts);
  };
  writeFileSync(at(project, 'project.json'), JSON.stringify({ name: 'shop', base: 'http://localhost:5999' }));
  writeFileSync(at(project, 'scenarios', 'shop-first.mjs'), 'export const direction = {};\nexport default async () => {};\n');
  writeFileSync(at(project, 'scenarios', 'shop-launch.mjs'), 'export const film = { shots: [] };\nexport default async () => {};\n');
  writeFileSync(at(project, 'films', 'shop-launch.film.json'), JSON.stringify({ directed: 'studio', shots: [] }));
  writeFileSync(at(ws, 'masters', 'shop', 'shop-launch.mp4'), '');
  writeFileSync(at(ws, 'out', 'shop', 'shop-launch-film.mp4'), '');
  const r = dolly(ws, 'list');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /clip +take +demo +launch film/);
  assert.match(r.out, /shop-first +not recorded +not rendered +camera from its scenario, once recorded +·\n/);
  assert.match(r.out, /shop-launch +recorded +· +rendered +film from the Studio\n/);
  assert.match(r.out, /next {2}dolly record shop shop-first/);
});

/** A workspace with one project, `shop`, and no clips. Returns [workspace, project folder]. */
function shop() {
  const ws = scratch();
  dolly(ws, 'init');
  const project = join(ws, 'projects', 'shop');
  mkdirSync(join(project, 'scenarios'), { recursive: true });
  writeFileSync(join(project, 'project.json'), JSON.stringify({ name: 'shop', base: 'http://localhost:5999' }));
  return [ws, project];
}

test('init --launch and --demo add a scenario to a project from the templates, once', () => {
  const [ws, project] = shop();
  const r = dolly(ws, 'init', 'shop', '--launch', 'shop-launch');
  assert.equal(r.code, 0, r.err);
  const launch = readFileSync(join(project, 'scenarios', 'shop-launch.mjs'), 'utf8');
  assert.match(launch, /viewport: \{ dpr: 4 \}/);
  assert.match(launch, /colorScheme: 'dark'/);
  assert.match(launch, /slow: 4/);
  assert.match(launch, /hook: \{ on: 'hook', subject: 'hook' \}/);
  assert.match(r.out, /dolly film shop shop-launch --draft/);
  assert.equal(dolly(ws, 'init', 'shop', '--demo', 'shop-first').code, 0);
  assert.match(readFileSync(join(project, 'scenarios', 'shop-first.mjs'), 'utf8'), /export const direction/);
  assert.match(dolly(ws, 'init', 'shop', '--launch', 'shop-launch').err, /already exists/);
  assert.match(dolly(ws, 'init', 'shop', '--demo', 'shop-draft').err, /cannot be a clip name/);
});

test('the agent guide launches a named clip and the plan reflects the bundled media tools', (t) => {
  const [ws, project] = shop();
  t.after(() => rmSync(ws, { recursive: true, force: true }));
  const guide = readFileSync(new URL('../docs/agents.md', import.meta.url), 'utf8');
  const launch = /`dolly (init [^`]*--launch[^`]*)`/.exec(guide);
  assert.ok(launch, 'the agent guide includes a launch scenario command');
  const args = launch[1].replace('<project>', 'shop').replace('<clip>', 'shop-launch').split(/\s+/);
  const r = dolly(ws, ...args);
  assert.equal(r.code, 0, r.err);
  assert.ok(existsSync(join(project, 'scenarios', 'shop-launch.mjs')));

  const plan = readFileSync(new URL('../PLAN.md', import.meta.url), 'utf8');
  assert.match(plan, /bundled ffmpeg and ffprobe/);
  assert.doesNotMatch(plan, /brew install ffmpeg webp/);
});

test('check fails a clip that is not recorded, with the command that fixes it, as text and as JSON', () => {
  const [ws, project] = shop();
  writeFileSync(join(project, 'scenarios', 'shop-first.mjs'), 'export const direction = {};\nexport default async () => {};\n');
  const r = dolly(ws, 'check', 'shop', 'shop-first');
  assert.equal(r.code, 1);
  assert.match(r.out, /the clip has not been recorded yet/);
  assert.match(r.out, /fix: run `dolly record shop shop-first`/);
  assert.match(r.out, /next +dolly record shop shop-first, then `dolly check shop shop-first`/);
  const json = dolly(ws, 'check', 'shop', '--json');
  assert.equal(json.code, 1);
  const found = JSON.parse(json.out);
  assert.equal(found.ready, false);
  assert.equal(found.next, 'dolly record shop shop-first');
  assert.deepEqual(found.clips[0].failures[0], { mode: 'take', check: 'take', text: 'the clip has not been recorded yet', fix: 'run `dolly record shop shop-first`' });
});

/** Write the take JSON and return the path where its master belongs. */
function shopTake(ws, name, recorded = {}) {
  const masters = join(ws, 'masters', 'shop');
  mkdirSync(masters, { recursive: true });
  const master = { width: 64, height: 64, fps: 30, duration: 2 };
  writeFileSync(join(masters, `${name}.take.json`), JSON.stringify({ master, beats: {}, boxes: {}, ...recorded }));
  return join(masters, `${name}.mp4`);
}

test('check fails an unreadable master even when the take JSON is valid', (t) => {
  const [ws, project] = shop();
  t.after(() => rmSync(ws, { recursive: true, force: true }));
  writeFileSync(join(project, 'scenarios', 'shop-first.mjs'), 'export const meta = { output: { width: 64 } };\nexport default async () => {};\n');
  writeFileSync(shopTake(ws, 'shop-first'), '');

  const r = dolly(ws, 'check', 'shop', 'shop-first', '--json');
  assert.equal(r.code, 1, r.out || r.err);
  const result = JSON.parse(r.out);
  assert.equal(result.ready, false);
  assert.equal(result.next, 'dolly record shop shop-first');
  const [finding] = result.clips[0].failures;
  assert.equal(finding.mode, 'take');
  assert.equal(finding.check, 'master');
  assert.match(finding.text, /cannot read the master/);
  assert.equal(finding.fix, 'run `dolly record shop shop-first`');
});

test('check judges recorded launch settings and names missing fields', (t) => {
  const [ws, project] = shop();
  t.after(() => rmSync(ws, { recursive: true, force: true }));
  const scenario = join(project, 'scenarios', 'shop-launch.mjs');
  writeFileSync(scenario, `export const meta = { viewport: { dpr: 4 }, colorScheme: 'dark', slow: 4 };
export const film = { shots: [{ on: 'hook', wide: true }] };
export default async () => {};
`);
  const beats = { hook: 0.8 };
  const master = shopTake(ws, 'shop-launch', { beats, viewport: { width: 64, height: 64, dpr: 1 }, colorScheme: 'light', slow: 1 });
  ffmpeg(['-f', 'lavfi', '-i', 'color=s=64x64:r=30:d=2', '-c:v', 'libx264', master]);
  const findings = () => {
    const r = dolly(ws, 'check', 'shop', 'shop-launch', '--json');
    assert.equal(r.code, 1, r.out || r.err);
    return JSON.parse(r.out).clips[0].failures.filter((f) => f.mode === 'film' && f.check === 'take');
  };

  const wrong = findings();
  assert.equal(wrong.length, 3);
  assert.match(wrong[0].text, /viewport\.dpr 1/);
  assert.match(wrong[1].text, /colorScheme.*light/);
  assert.match(wrong[2].text, /slow 1/);

  shopTake(ws, 'shop-launch', { beats });
  assert.deepEqual(findings().map((f) => f.text), [
    'the take has no recorded viewport.dpr',
    'the take has no recorded colorScheme',
    'the take has no recorded slow',
  ]);

  shopTake(ws, 'shop-launch', { beats, viewport: { width: 16, height: 16, dpr: 4 }, colorScheme: 'dark', slow: 4 });
  writeFileSync(scenario, `export const meta = { viewport: { dpr: 1 }, colorScheme: 'light', slow: 1 };
export const film = { shots: [{ on: 'hook', wide: true }] };
export default async () => {};
`);
  assert.deepEqual(findings(), []);
});
