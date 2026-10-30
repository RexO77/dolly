import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bundledPaths, inspectBinary, resolveTools, tools, writeWebp } from '../engine/ffmpeg.mjs';

const BUNDLED = { ffmpeg: '/dolly/node_modules/ffmpeg-static/ffmpeg', ffprobe: '/dolly/node_modules/@ffprobe-installer/darwin-arm64/ffprobe' };

/** A fake inspectBinary: `found` maps a path to what it is; anything else is not found. */
const machine = (found) => (path) => found[path] ?? { ok: false, why: 'not found' };
const FULL = { ok: true, version: '6.1', h264: true, webp: true };
const PROBE = { ok: true, version: '6.1' };

test('the ffmpeg on your PATH wins when it encodes H.264, and WebP comes from one that has libwebp', () => {
  const found = resolveTools({
    env: {},
    bundled: BUNDLED,
    inspect: machine({ ffmpeg: { ok: true, version: '8.0.1', h264: true, webp: false }, ffprobe: PROBE, [BUNDLED.ffmpeg]: FULL, [BUNDLED.ffprobe]: PROBE }),
  });
  assert.deepEqual(found.ffmpeg, { path: 'ffmpeg', source: 'system', version: '8.0.1' });
  assert.equal(found.ffprobe.source, 'system');
  assert.deepEqual(found.webp, { path: BUNDLED.ffmpeg, tool: 'ffmpeg', source: 'bundled' });
  assert.deepEqual(found.why, {});
});

test('the bundled ffmpeg steps in, and says why, when the one on your PATH is missing or has no libx264', () => {
  const missing = resolveTools({ env: {}, bundled: BUNDLED, inspect: machine({ [BUNDLED.ffmpeg]: FULL, [BUNDLED.ffprobe]: PROBE }) });
  assert.equal(missing.ffmpeg.source, 'bundled');
  assert.equal(missing.ffmpeg.because, 'there is no ffmpeg on your PATH');
  assert.equal(missing.ffprobe.path, BUNDLED.ffprobe);

  const noX264 = resolveTools({ env: {}, bundled: BUNDLED, inspect: machine({ ffmpeg: { ok: true, version: '7', h264: false, webp: true }, ffprobe: PROBE, [BUNDLED.ffmpeg]: FULL }) });
  assert.equal(noX264.ffmpeg.path, BUNDLED.ffmpeg);
  assert.equal(noX264.ffmpeg.because, 'the ffmpeg on your PATH has no libx264');
  /* WebP prefers the ffmpeg that encodes the video, then any other with libwebp. */
  assert.equal(noX264.webp.path, BUNDLED.ffmpeg);
});

test('without any ffmpeg that encodes H.264, each missing tool says why', () => {
  const found = resolveTools({ env: {}, bundled: { ffmpeg: null, ffprobe: null }, inspect: machine({ ffmpeg: { ok: true, version: '7', h264: false, webp: false } }) });
  assert.equal(found.ffmpeg, null);
  assert.match(found.why.ffmpeg, /without libx264.*bundled ffmpeg is not installed/);
  assert.equal(found.ffprobe, null);
  assert.match(found.why.ffprobe, /not installed/);
  assert.equal(found.webp, null);
  assert.match(found.why.webp, /cwebp/);
});

test('cwebp is the last way to make WebP', () => {
  const found = resolveTools({ env: {}, bundled: { ffmpeg: null, ffprobe: null }, inspect: machine({ ffmpeg: { ok: true, version: '8', h264: true, webp: false }, ffprobe: PROBE, cwebp: { ok: true } }) });
  assert.deepEqual(found.webp, { path: 'cwebp', tool: 'cwebp', source: 'system' });
});

test('DOLLY_FFMPEG is the only ffmpeg tried, with the ffprobe beside it', () => {
  const env = { DOLLY_FFMPEG: '/opt/ff/ffmpeg' };
  const found = resolveTools({ env, bundled: BUNDLED, inspect: machine({ '/opt/ff/ffmpeg': FULL, '/opt/ff/ffprobe': PROBE, ffmpeg: FULL, ffprobe: PROBE }) });
  assert.equal(found.ffmpeg.path, '/opt/ff/ffmpeg');
  assert.equal(found.ffprobe.path, '/opt/ff/ffprobe');

  const broken = resolveTools({ env, bundled: BUNDLED, inspect: machine({ ffmpeg: FULL, [BUNDLED.ffmpeg]: FULL }) });
  assert.equal(broken.ffmpeg, null);
  assert.match(broken.why.ffmpeg, /^DOLLY_FFMPEG \(\/opt\/ff\/ffmpeg\) did not run/);
});

test('a binary that is not there is inspected without throwing', () => {
  assert.deepEqual(inspectBinary(join(tmpdir(), 'no-such-ffmpeg')), { ok: false, why: 'not found' });
});

test('the bundled ffmpeg, when it installed, encodes H.264 and WebP', { skip: !bundledPaths().ffmpeg && 'the bundled ffmpeg is not installed' }, () => {
  const found = inspectBinary(bundledPaths().ffmpeg, { encoders: true });
  assert.equal(found.ok, true);
  assert.equal(found.h264, true);
  assert.equal(found.webp, true);
});

test('a frame becomes a WebP file', { skip: !tools().webp && 'nothing here makes WebP' }, () => {
  const [width, height] = [64, 40];
  const frame = new Uint8Array(width * height * 3).map((_, i) => (i * 7) % 256);
  const out = join(mkdtempSync(join(tmpdir(), 'dolly-webp-')), 'poster.webp');
  writeWebp(frame, width, height, out, 85);
  const file = readFileSync(out);
  assert.equal(file.subarray(0, 4).toString(), 'RIFF');
  assert.equal(file.subarray(8, 12).toString(), 'WEBP');
});
