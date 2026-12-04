import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { openSite } from '../engine/index.mjs';
import { captureScale, openProfilePath, saveOpenPng } from '../engine/open.mjs';

const url = 'https://Shop.Example.com:8443/settings';

test('open has a public engine entry and stores a profile per hostname in the OS data folder', () => {
  assert.equal(typeof openSite, 'function');
  const mac = { platform: 'darwin', home: '/Users/ana', env: {} };
  const linux = { platform: 'linux', home: '/home/ana', env: {} };
  const windows = { platform: 'win32', home: 'C:\\Users\\ana', env: { LOCALAPPDATA: 'D:\\Data' } };
  assert.equal(openProfilePath(url, mac), '/Users/ana/Library/Application Support/dolly/profiles/shop.example.com');
  assert.equal(openProfilePath(url, mac), openProfilePath('http://shop.example.com/login', mac));
  assert.notEqual(openProfilePath(url, mac), openProfilePath('https://example.com', mac));
  assert.equal(openProfilePath(url, linux), '/home/ana/.local/share/dolly/profiles/shop.example.com');
  assert.equal(openProfilePath(url, { ...linux, env: { XDG_DATA_HOME: '/disk/data' } }), '/disk/data/dolly/profiles/shop.example.com');
  assert.equal(openProfilePath(url, { ...linux, env: { XDG_DATA_HOME: 'repo' } }), openProfilePath(url, linux));
  assert.equal(openProfilePath(url, windows), 'D:\\Data\\dolly\\profiles\\shop.example.com');
  assert.equal(openProfilePath('http://[::1]:5173', windows), 'D:\\Data\\dolly\\profiles\\%5B%3A%3A1%5D');
  assert.equal(openProfilePath('http://..', windows), 'D:\\Data\\dolly\\profiles\\%2E%2E');
  assert.throws(() => openProfilePath('file:///tmp/a'), /HTTP or HTTPS/);
});

test('capture scale is capped by 8x and 16384 pixels on either side', () => {
  assert.equal(captureScale({ width: 250, height: 200 }, 4), 4);
  assert.equal(captureScale({ width: 250, height: 200 }, 20), 8);
  assert.equal(captureScale({ width: 8192, height: 64 }, 8), 2);
  assert.equal(captureScale({ width: 64, height: 4096 }, 8), 4);
  assert.equal(captureScale({ width: 64, height: 3000 }, 8), 16384 / 3000);
  assert.throws(() => captureScale({ width: 250, height: 200 }, NaN), /positive number/);
});

test('saves keep existing files and choose distinct names even when simultaneous', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dolly-open-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jcHkAAAAASUVORK5CYII=';
  const first = await saveOpenPng(dir, png, '../Close up.png');
  assert.equal(first.path, join(dir, 'close-up.png'));
  const next = await Promise.all(Array.from({ length: 2 }, () => saveOpenPng(dir, png, 'Close up')));
  assert.deepEqual(next.map(({ path }) => path).sort(), ['close-up-2.png', 'close-up-3.png'].map((name) => join(dir, name)));
  assert.deepEqual(await readFile(first.path), Buffer.from(png, 'base64'));
});
