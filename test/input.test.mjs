import { test } from 'node:test';
import assert from 'node:assert/strict';
import { helpers, fraction } from '../engine/input.mjs';
import { driveClock, ease, seeded } from '../engine/motion.mjs';

/**
 * A page that takes input and draws only `boxes` ({name, x, y, w, h}) on a
 * body: enough for the hand, and for what it would hover.
 */
function fakePage(boxes = []) {
  const events = [];
  const body = { name: 'body', parentElement: null };
  const elements = boxes.map((box) => ({ ...box, parentElement: body }));
  const under = (x, y) => elements.find((b) => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h) ?? body;
  globalThis.document = { elementFromPoint: under };
  return {
    events,
    under,
    evaluate: async (fn, arg) => fn(arg),
    mouse: {
      move: async (x, y) => events.push(['move', Math.round(x), Math.round(y)]),
      down: async () => events.push(['down']),
      up: async () => events.push(['up']),
    },
    keyboard: { type: async (ch) => events.push(['type', ch]) },
  };
}

function recording(boxes) {
  const page = fakePage(boxes);
  const h = helpers(page, { width: 1440, height: 900 });
  h.clock.zero = performance.now();
  return { page, h };
}

test('hand.clickAt marks a beat at the press when it is given one, and returns its time', async () => {
  const { page, h } = recording();
  const hand = h.hand({ seed: 3 });
  const at = await hand.clickAt({ x: 400, y: 300 }, { glide: 20, dwell: 10, beat: 'open' });
  assert.equal(h.take.beats.open, at);
  const down = page.events.findIndex(([kind]) => kind === 'down');
  assert.ok(down > 0 && page.events[down + 1][0] === 'up', 'the press comes after the glide');
});

test('hand.clickAt without a beat marks none', async () => {
  const { h } = recording();
  const at = await h.hand().clickAt({ x: 10, y: 10 }, { glide: 5, dwell: 5 });
  assert.equal(typeof at, 'number');
  assert.deepEqual(h.take.beats, {});
});

test('h.click and h.clickButton take a beat too', async () => {
  const { h } = recording();
  await h.click({ x: 100, y: 100, w: 40, h: 20 }, { glide: 5, dwell: 5, beat: 'press' });
  assert.ok('press' in h.take.beats);
});

test('a repeated beat gets a number', () => {
  const { h } = recording();
  h.beat('step');
  h.beat('step');
  assert.deepEqual(Object.keys(h.take.beats), ['step', 'step#2']);
});

test('a seeded hand repeats its performance', () => {
  const aim = (seed) => recording().h.hand({ seed }).aim({ x: 100, y: 100, w: 200, h: 40 });
  assert.deepEqual(aim(9), aim(9));
  assert.notDeepEqual(aim(9), aim(10));
  assert.equal(seeded(4).next(), seeded(4).next());
});

test('every hand curve runs from 0 to 1', () => {
  for (const curve of [ease.even, ease.cubic, ease.reach(), ease.settle(), ease.land, ease.bezier(0.2, 0, 0.2, 1)]) {
    assert.ok(Math.abs(curve(0)) < 1e-6);
    assert.ok(Math.abs(curve(1) - 1) < 1e-6);
  }
});

test('a box becomes fractions of the viewport, padded', () => {
  assert.deepEqual(fraction({ x: 144, y: 90, w: 288, h: 180 }, { width: 1440, height: 900 }, 0), { x: 0.1, y: 0.1, w: 0.2, h: 0.2 });
  assert.deepEqual(fraction({ x: 150, y: 96, w: 276, h: 168 }, { width: 1440, height: 900 }, 6), { x: 0.1, y: 0.1, w: 0.2, h: 0.2 });
});

/* A menu: the hand has pressed Todo, and picks Done past the two between. */
const MENU = ['todo', 'progress', 'review', 'done'].map((name, i) => ({ name, x: 100, y: 100 + i * 32, w: 200, h: 28 }));

test('a glide lights up only what it leaves and what it lands on', async () => {
  const { page, h } = recording(MENU);
  await h.move(150, 114);
  await h.path({ x: 160, y: 210 }, 60);
  const moves = page.events.filter(([kind]) => kind === 'move');
  const hovered = moves.map(([, x, y]) => page.under(x, y).name);
  assert.ok(moves.length > 2, 'it still glides');
  assert.ok(!hovered.includes('progress') && !hovered.includes('review'), `hovered ${[...new Set(hovered)]}`);
  assert.equal(hovered.at(-1), 'done');
  assert.deepEqual(moves.at(-1).slice(1), [160, 210]);
});

test('a sweep hovers everything on the way, for a drag', async () => {
  const { page, h } = recording(MENU);
  await h.move(150, 114);
  await h.path({ x: 160, y: 210 }, 60, { sweep: true });
  const hovered = page.events.filter(([kind]) => kind === 'move').map(([, x, y]) => page.under(x, y).name);
  assert.ok(hovered.includes('progress') && hovered.includes('review'));
});

test('a sweep still crosses everything on a slow machine, where each move takes long', async () => {
  const { page, h } = recording(MENU);
  const move = page.mouse.move.bind(page.mouse);
  page.mouse.move = async (x, y) => {
    await new Promise((done) => setTimeout(done, 25));
    return move(x, y);
  };
  await h.move(150, 114);
  await h.path({ x: 160, y: 210 }, 60, { sweep: true });
  const hovered = page.events.filter(([kind]) => kind === 'move').map(([, x, y]) => page.under(x, y).name);
  assert.ok(hovered.includes('progress') && hovered.includes('review'), `hovered ${[...new Set(hovered)]}`);
  assert.deepEqual(page.events.filter(([kind]) => kind === 'move').at(-1).slice(1), [160, 210]);
});

test('a slow take\'s page clock keeps to wall time over slow, however long each advance takes', async () => {
  let wall = 0;
  const lag = seeded(7);
  const advances = [];
  const turn = () => new Promise((resolve) => setImmediate(resolve));
  const stop = driveClock({
    slow: 4,
    now: () => wall,
    wait: async (ms) => {
      await turn();
      wall += ms;
    },
    /* Each advance is a round trip of 0 to 30ms. */
    advance: async (ms) => {
      advances.push(ms);
      wall += lag.between(0, 30);
    },
  });
  while (wall < 20000) await turn();
  const advanced = await stop();
  assert.ok(advances.every((ms) => Number.isInteger(ms) && ms > 0), 'whole, forward steps');
  assert.equal(advances.reduce((a, b) => a + b, 0), advanced);
  assert.ok(Math.abs(advanced - wall / 4) < 12, `${advanced}ms advanced in ${wall}ms of wall time at a quarter speed`);
});
