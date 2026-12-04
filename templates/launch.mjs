/**
 * __CLIP__: a launch film of one feature. Say here what the film shows and
 * why it earns a film, in a sentence someone watching it would recognise.
 *
 * The take plays the feature slowly, in the product's dark mode, at four
 * times the pixels: the hand presses HOOK (the first thing that moves),
 * then STEP (the feature opens), then FINISH (the change lands). The film is
 * cut from it as a hook, the feature, a wide payoff and what it left, then
 * one line of copy and the logo.
 *
 * Set the targets from `dolly inspect __PROJECT__`, then:
 *
 *   dolly record __PROJECT__ __CLIP__
 *   dolly film __PROJECT__ __CLIP__ --draft
 *   dolly check __PROJECT__ __CLIP__
 *
 * A scenario imports nothing: everything it needs arrives on `h`.
 */

/* ─────────────────────────────────────────────────────────
 * STORYBOARD
 *
 * Seconds on the take's clock. The take is filmed four times
 * slower and played back at speed, so these are the times you
 * see. Mark a beat at each action, and leave a second or so
 * between a press and the next reach so each one reads.
 *
 *   0.00s   the product, at rest
 *   2.40s   press HOOK: the first thing moves            beat "hook"
 *   3.40s   it has settled                               beat "hooked"
 *   5.60s   press STEP: the feature opens                beat "feature"
 *   6.40s   it has settled                               beat "featured"
 *   8.40s   press FINISH: the change lands               beat "done"
 *  12.40s   end: the finished state, held
 * ───────────────────────────────────────────────────────── */

const TIMING = {
  reachHook: 1.2, // the hand leaves for HOOK
  hook: 2.4, // the press: beat "hook"
  hooked: 3.4, // it has settled: beat "hooked"
  reachStep: 4.2,
  feature: 5.6, // beat "feature"
  featured: 6.4, // beat "featured"
  reachFinish: 7.2,
  done: 8.4, // beat "done"
  end: 12.4, // run on, so the payoff and the shot after it have take to cut from
};

/* What the film is about: a CSS selector, or text=Exact label. */
const HOOK = 'text=Filter'; // a small control: the first thing that moves
const STEP = 'text=Open'; // what opens the feature
const FINISH = 'text=Save'; // what lands the change

/* The hand */
const HAND = { seed: 1, dwell: 0.24 };

export const meta = {
  url: '/',
  viewport: { dpr: 4 }, // close-ups magnify up to 6.5 times: render the page at 4x
  colorScheme: 'dark', // a dark slab in a black void: the product's dark mode
  slow: 4, // filmed four times slower, played back at speed: frames for smooth 24 fps
  leadMs: 600,
  tailMs: 600,
};

/* Off camera, before the capture starts: the take opens on a ready page. */
export async function setup(h) {
  await h.waitFor(HOOK);
}

/** Glide to `target` from `leave`, so the press lands at `press`. */
async function reach(h, hand, target, leave, press) {
  await h.until(leave);
  await hand.glide(hand.aim(await h.boxOf(target)), (press - leave - HAND.dwell) * 1000);
  await hand.dwell(HAND.dwell * 1000);
}

/** Mark an element's box by name, for a shot to look at. Measure it where it ends up. */
async function mark(h, name, selector) {
  h.boxCss(name, await h.boxOf(selector));
}

export default async function scenario(h) {
  const hand = h.hand({ seed: HAND.seed, curve: h.ease.settle(0.8) });

  await reach(h, hand, HOOK, TIMING.reachHook, TIMING.hook);
  await mark(h, 'hook', HOOK);
  h.beat('hook');
  await hand.press();
  await h.until(TIMING.hooked);
  h.beat('hooked');

  await reach(h, hand, STEP, TIMING.reachStep, TIMING.feature);
  h.beat('feature');
  await hand.press();
  await h.until(TIMING.featured);
  h.beat('featured');
  await mark(h, 'feature', 'main'); // the region the feature opened: a panel, a list
  await mark(h, 'detail', STEP); // one thing in it worth a close look

  await reach(h, hand, FINISH, TIMING.reachFinish, TIMING.done);
  h.beat('done');
  await hand.press();
  await h.park();
  await mark(h, 'result', 'main'); // what the change left: a toast, a status, a row

  await h.until(TIMING.end);
}

/* ─────────────────────────────────────────────────────────
 * THE FILM
 *
 * The template: a hook, one to three features (each a look and
 * an optional detail), the wide payoff and what it left, then
 * the ending. Dolly cuts it into shots on the grammar's timing.
 *
 *   hook       an accent on HOOK as it moves          2.4s
 *   feature 1  a look at what STEP opened             4 to 6s
 *              its detail, close                       2.6s
 *   payoff     the whole window as FINISH lands        4s
 *   after      what it left, held                      2.8s
 *   then the copy, then the logo
 * ───────────────────────────────────────────────────────── */
export const film = {
  hook: { on: 'hook', subject: 'hook' },
  features: [
    { on: 'feature', subject: 'feature', detail: { on: 'featured', subject: 'detail' } },
  ],
  payoff: { on: 'done', after: 'result' },
  /* `logo` is a path from the workspace (an SVG or PNG, drawn white); without one, `name` stands alone. */
  ending: { copy: '__PROJECT__.', tagline: 'One line on what it is for.', name: '__PROJECT__' },
};
