import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CLOSEUP, closeupVideo, parseSize, parseBackground, pngDensity, edgeColour, planFlat, planFilm, slug } from '../engine/closeup.mjs';
import { closeupTiming, flatPushScale, moveProgress, planFlatPush } from '../engine/closeup-frame.mjs';
import { BACKDROPS } from '../engine/camera/grammar.mjs';
import { compose } from '../engine/camera/compose.mjs';

/** A PNG's first bytes: the signature, an IHDR, and a pHYs at `dpi` (enough for pngDensity, not an image). */
function pngHead(dpi) {
  const chunk = (type, body) => {
    const b = Buffer.alloc(12 + body.length);
    b.writeUInt32BE(body.length, 0);
    b.write(type, 4, 'latin1');
    body.copy(b, 8);
    return b;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(100, 0);
  ihdr.writeUInt32BE(50, 4);
  const parts = [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr)];
  if (dpi) {
    const phys = Buffer.alloc(9);
    const ppm = Math.round(dpi / 0.0254);
    phys.writeUInt32BE(ppm, 0);
    phys.writeUInt32BE(ppm, 4);
    phys[8] = 1;
    parts.push(chunk('pHYs', phys));
  }
  parts.push(chunk('IDAT', Buffer.alloc(0)));
  return Buffer.concat(parts);
}

test('sizes come by name or as WxH, landscape by default', () => {
  assert.deepEqual(parseSize(), [3840, 2160]);
  assert.deepEqual(parseSize('square'), [2160, 2160]);
  assert.deepEqual(parseSize('1200x630'), [1200, 630]);
  assert.throws(() => parseSize('huge'), /landscape, square, portrait or WxH/);
});

test('a background is a name, one colour, two for a gradient, or an error that lists them', () => {
  assert.equal(parseBackground(), BACKDROPS[CLOSEUP.background]);
  assert.equal(parseBackground('paper'), BACKDROPS.paper);
  assert.deepEqual(parseBackground('#fff'), { from: [255, 255, 255], to: [255, 255, 255], vignette: 0 });
  assert.deepEqual(parseBackground('#2a2733,#0f0e12'), { from: [42, 39, 51], to: [15, 14, 18], vignette: 0 });
  assert.throws(() => parseBackground('plaid'), /dusk.*a colour like/);
});

test('a PNG says its pixel ratio in pHYs: a Retina screenshot is 2x, a plain one says nothing', () => {
  assert.equal(pngDensity(pngHead(144)), 2);
  assert.equal(pngDensity(pngHead(216)), 3);
  assert.equal(pngDensity(pngHead(72)), 1);
  assert.equal(pngDensity(pngHead()), null);
  assert.equal(pngDensity(Buffer.from('not a png at all, just some bytes here')), null);
});

test('padding takes the colour most of the picture\'s edge has', () => {
  const w = 10;
  const h = 6;
  const data = new Uint8Array(w * h * 3).fill(20);
  data.set([250, 250, 250], 0);
  data.set([200, 10, 10], ((h - 1) * w + 4) * 3);
  assert.deepEqual(edgeColour(data, w, h), [20, 20, 20]);
});

test('a flat card fits the frame, never past the source\'s pixels, and pads with edge colour unless asked for context', () => {
  const size = { w: 1440, h: 900 };
  const subject = { x: 100, y: 100, w: 300, h: 40 };
  const sharp = planFlat(subject, size, { width: 3840, height: 2160, maxDensity: 8 });
  assert.deepEqual(sharp.region, subject);
  assert.equal(sharp.pad, 20, 'a 40px tall part gets half its height as padding');
  assert.equal(planFlat({ x: 0, y: 0, w: 26, h: 26 }, size, { width: 3840, height: 2160, maxDensity: 8 }).pad, 13, 'a small chip is not lost in its margin');
  assert.equal(planFlat({ x: 0, y: 0, w: 900, h: 600 }, size, { width: 3840, height: 2160, maxDensity: 8 }).pad, CLOSEUP.padding, 'a big panel gets the most');
  assert.equal(planFlat(subject, size, { width: 3840, height: 2160, maxDensity: 8, padding: 40 }).pad, 40, 'a padding asked for wins');
  assert.ok(sharp.scale <= 8 && sharp.scale > 6, 'a small part on a live page goes close');
  const retina = planFlat(subject, size, { width: 3840, height: 2160, maxDensity: 2 });
  assert.equal(retina.scale, 2, 'a 2x screenshot is never magnified past 2x');
  assert.ok(retina.want > retina.scale);
  const context = planFlat(subject, size, { width: 3840, height: 2160, maxDensity: 8, context: true, padding: 20 });
  assert.deepEqual(context.region, { x: 80, y: 80, w: 340, h: 80 });
  assert.equal(context.pad, 0);
  const edge = planFlat({ x: 0, y: 0, w: 100, h: 100 }, size, { width: 3840, height: 2160, maxDensity: 8, context: true });
  assert.equal(edge.region.x, 0, 'context stops at the page\'s edge');
});

test('the film look holds its magnification to what the source can give', () => {
  const size = { w: 1440, h: 900 };
  const chip = { x: 600, y: 400, w: 60, h: 24 };
  const live = planFilm(chip, size, { width: 3840, height: 2160, maxDensity: 8 });
  const retina = planFilm(chip, size, { width: 3840, height: 2160, maxDensity: 2 });
  assert.ok(live.scale <= 8.01);
  assert.ok(retina.scale <= 2.01, `held to 2x, got ${retina.scale}`);
  assert.ok(retina.want > retina.scale);
});

test('video timing rounds to a whole number of frames at each look’s rate', () => {
  assert.deepEqual(closeupTiming('flat'), { fps: 30, frames: 120, seconds: 4, loop: false });
  assert.deepEqual(closeupTiming('film', { loop: true }), { fps: 24, frames: 96, seconds: 4, loop: true });
  assert.deepEqual(closeupTiming('film', { seconds: 1.27, fps: 20 }), { fps: 20, frames: 25, seconds: 1.25, loop: false });
  assert.throws(() => closeupTiming('flat', { seconds: 0 }), /positive/);
  assert.throws(() => closeupTiming('flat', { fps: Infinity }), /positive/);
  assert.throws(() => closeupTiming('flat', { seconds: 0.08, loop: true }), /three for a loop/);
});

test('the flat push eases into and out of a move capped at the source density', () => {
  const timing = { frames: 101, loop: false };
  const move = planFlatPush({ want: 4 }, 8);
  const at = (i) => flatPushScale(move, i, timing);
  assert.equal(at(0), 4);
  assert.equal(at(100), 4 * (1 + CLOSEUP.video.push));
  assert.equal(at(50), (move.start + move.peak) / 2);
  assert.ok(at(1) - at(0) < at(50) - at(49));
  assert.ok(at(100) - at(99) < at(50) - at(49));

  const capped = planFlatPush({ want: 5 }, 2);
  assert.ok(capped.start < 2);
  assert.equal(flatPushScale(capped, 100, timing), 2);
  const nearlyCapped = planFlatPush({ want: 1.99 }, 2);
  assert.equal(nearlyCapped.peak, 2);
});

test('loop timing retraces the move and meets its starting pose', () => {
  const timing = { frames: 101, loop: true };
  const move = planFlatPush({ want: 4 }, 8);
  assert.equal(flatPushScale(move, 0, timing), flatPushScale(move, 100, timing));
  assert.equal(flatPushScale(move, 50, timing), move.peak);
  assert.ok(Math.abs(moveProgress(25, timing) - moveProgress(75, timing)) < 1e-12);
  assert.ok(moveProgress(1, timing) < moveProgress(25, timing) / 25);
});

test('each video look draws all frames from a single capture and saves a poster', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dolly-closeup-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const look of ['flat', 'film']) {
    const grabs = [];
    const source = {
      kind: 'page', size: { w: 64, h: 48 }, maxDensity: 2,
      async grab(rect, density) {
        grabs.push(density);
        const w = Math.round(rect.w * density);
        const h = Math.round(rect.h * density);
        return { data: new Uint8Array(w * h * 3).fill(160), w, h, density, x: rect.x * density, y: rect.y * density };
      },
    };
    const out = join(dir, `${look}.mp4`);
    const made = await closeupVideo({ source, look, size: '80x60', out, seconds: 1, fps: 3, loop: true });
    assert.deepEqual(grabs, [look === 'flat' ? 2 : 1]);
    assert.equal(made.frames, 3);
    const png = await readFile(made.poster);
    assert.equal(png.readUInt32BE(16), 80);
    assert.equal(png.readUInt32BE(20), 60);
  }
});

test('a background image stands in for the gradient behind the card', () => {
  const W = 8;
  const H = 6;
  const image = new Uint8Array(W * H * 3).fill(90);
  const pic = new Uint8Array(2 * 2 * 3).fill(250);
  const card = { x: 3, y: 2, w: 2, h: 2, bar: 0, radius: 0, shadow: { alpha: 0, blur: 0, drop: 0 } };
  const out = compose(pic, 2, 2, 3, 2, card, { from: [0, 0, 0], to: [0, 0, 0], vignette: 0, image }, W, H);
  assert.equal(out[0], 90, 'the background is the image');
  assert.equal(out[(2 * W + 3) * 3], 250, 'the card sits on it');
});

test('file names come out tidy', () => {
  assert.equal(slug('https://example.com/pricing-.plans > li'), 'example-com-pricing-plans-li');
  assert.equal(slug('***'), 'closeup');
});

test('a background image passed as PNG data at another size is scaled to cover the frame', async () => {
  const { deflateSync, crc32 } = await import('node:zlib');
  const chunk = (type, body) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length, 0);
    head.write(type, 4, 'latin1');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])) >>> 0, 0);
    return Buffer.concat([head, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(4, 0);
  ihdr.writeUInt32BE(2, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const rows = Buffer.alloc(2 * (1 + 4 * 3), 200);
  rows[0] = 0;
  rows[13] = 0;
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
  const bg = parseBackground(png, 16, 8);
  assert.ok(bg.image, 'it comes back as an image, not the buffer');
  assert.equal(bg.image.length, 16 * 8 * 3);
  assert.equal(bg.image[0], 200);
});
