/**
 * Start portfolio-os with npm run dev -- --port 5178, then run
 * npm run media:site -- closeups. PORTFOLIO_PORT overrides the port.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pageSource } from '../../engine/closeup.mjs';
import { writeWebp } from '../../engine/ffmpeg.mjs';
import { resample } from '../../engine/camera/resample.mjs';
import { closeupShots, comparison, portfolioPort, shotUrl } from '../src/closeup-shots.js';

const root = fileURLToPath(new URL('../..', import.meta.url));
const output = join(root, 'site/public/media/closeups');
const port = process.env.PORTFOLIO_PORT || portfolioPort;
const scratch = mkdtempSync(join(tmpdir(), 'dolly-site-closeups-'));
mkdirSync(output, { recursive: true });

function webp(input, name, width, quality = 85) {
  execFileSync('cwebp', [
    '-quiet', '-q', String(quality), ...(width ? ['-resize', String(width), '0'] : []),
    input, '-o', join(output, `${name}.webp`),
  ]);
}

async function captureComparison() {
  const { path, selector, width: w, height: h } = comparison;
  const source = await pageSource({ url: shotUrl(path, port), wait: 1800 });
  try {
    const dial = await source.measure(selector);
    const rect = { x: Math.round(dial.x + (dial.w - w) / 2), y: Math.round(dial.y - 7), w, h };
    // The same crop on the same open page, first at normal density, then at 8x.
    const screenshot = await source.grab(rect, 1);
    const redrawn = await source.grab(rect, 8);
    writeWebp(screenshot.data, w, h, join(output, 'dial-screenshot.webp'), 95);
    for (const width of [352, 704, 792, 1408]) {
      const height = width * h / w;
      const frame = resample(redrawn.data, redrawn.w, redrawn.h, width, height, [0, 0, redrawn.w, redrawn.h]);
      writeWebp(frame, width, height, join(output, `dial-redrawn-${width}.webp`), 90);
    }
  } finally {
    await source.close();
  }
}

try {
  await captureComparison();
  for (const { id, path, selector, flags, original } of closeupShots) {
    const png = join(scratch, `${id}.png`);
    execFileSync(process.execPath, ['bin/dolly.mjs', 'closeup', shotUrl(path, port), selector, ...flags, '--to', png], {
      cwd: root, stdio: 'inherit',
    });
    for (const width of [336, 576, 768, 1216]) webp(png, `${id}-${width}`, width);
    if (original) webp(png, `${id}-4k`, null, 94);
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
