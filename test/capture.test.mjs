import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stitch } from '../engine/capture.mjs';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;

/** Each frame's mean brightness, 0 to 255. */
function brightness(file) {
  const log = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', file, '-vf', 'signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-', '-f', 'null', '-'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  return [...log.matchAll(/YAVG=([\d.]+)/g)].map((m) => Number(m[1]));
}

test('a master keeps every frame Chrome sent, however close together', { skip: !hasFfmpeg && 'needs ffmpeg' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'dolly-stitch-'));
  try {
    /* Twelve frames a 60th of a second apart, each brighter than the last. */
    const frames = Array.from({ length: 12 }, (_, i) => {
      const file = `f${i}.jpg`;
      const level = (20 + i * 18).toString(16).padStart(2, '0');
      execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', `color=c=0x${level.repeat(3)}:s=64x64`, '-frames:v', '1', join(dir, file)]);
      return { file, ts: 100 + i / 60, at: i * (1000 / 60) };
    });
    const out = join(dir, 'master.mp4');
    stitch({ frames, endAt: 12 * (1000 / 60) }, dir, out, { fps: 60, crf: 0 });
    const levels = brightness(out).slice(0, 11);
    assert.equal(levels.length, 11);
    levels.slice(1).forEach((y, i) => assert.ok(y > levels[i] + 8, `frame ${i + 1} (${y}) moves on from frame ${i} (${levels[i]})`));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
