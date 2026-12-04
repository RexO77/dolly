import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { isAppWindow, pickAppPort, resolveApp } from '../engine/open-app.mjs';

test('a Mac app resolves by name or bundle path to its CFBundleExecutable', { skip: process.platform !== 'darwin' }, async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'dolly-app-test-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const bundle = join(home, 'Applications', 'Dolly Test.app');
  const contents = join(bundle, 'Contents');
  const executable = join(contents, 'MacOS', 'Actual Executable');
  const plist = join(contents, 'Info.plist');
  await mkdir(join(contents, 'MacOS'), { recursive: true });
  await writeFile(executable, '', { mode: 0o755 });
  const writePlist = (name) => writeFile(plist, `<?xml version="1.0"?>
<plist version="1.0"><dict><key>CFBundleExecutable</key><string>${name}</string></dict></plist>`);
  await writePlist('Actual Executable');
  assert.equal(await resolveApp('Dolly Test', { home }), await realpath(executable));
  assert.equal(await resolveApp(bundle), await realpath(executable));
  await writePlist('../Actual Executable');
  await assert.rejects(resolveApp(bundle), /invalid CFBundleExecutable/);
});

test('an executable path resolves directly and a directory is rejected', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dolly-app-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const executable = join(dir, 'My App.exe');
  await writeFile(executable, '', { mode: 0o755 });
  assert.equal(await resolveApp(executable, { platform: 'win32' }), await realpath(executable));
  assert.equal(await resolveApp(executable, { platform: 'linux' }), await realpath(executable));
  await assert.rejects(resolveApp(dir, { platform: 'linux' }), /cannot find an executable/);
});

test('app debugging gets a free loopback port and releases it for the app', async (t) => {
  const servers = [createServer(), createServer()];
  t.after(() => Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve)))));
  const listen = (server, port) => new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server.address()));
  });
  const held = await listen(servers[0], 0);
  const port = await pickAppPort();
  assert.ok(port > 0 && port <= 65535);
  assert.notEqual(port, held.port);
  assert.deepEqual(await listen(servers[1], port), { address: '127.0.0.1', family: 'IPv4', port });
});

test('only app pages get the toolbar', () => {
  for (const url of ['', 'about:blank', 'file:///app/index.html', 'app://app/main', 'https://example.com']) {
    assert.equal(isAppWindow({ type: 'page', url }), true, url);
  }
  for (const url of ['devtools://devtools', 'chrome-devtools://devtools', 'chrome://settings', 'chrome-extension://id/background.html']) {
    assert.equal(isAppWindow({ type: 'page', url }), false, url);
  }
  for (const type of ['background_page', 'service_worker', 'other', 'webview', 'iframe']) {
    assert.equal(isAppWindow({ type, url: 'file:///app/index.html' }), false, type);
  }
  assert.equal(isAppWindow({ type: 'page', subtype: 'prerender', url: 'https://example.com' }), false);
});
