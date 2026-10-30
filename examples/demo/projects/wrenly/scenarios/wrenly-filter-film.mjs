/**
 * wrenly-filter-film: a launch film of Wrenly's filter. One press narrows
 * the week's twelve issues to what is in review, the next to what is still
 * to do, then to what is done, and All brings the whole week back.
 *
 * The take plays it slowly, in dark mode, at four times the pixels: the hand
 * presses In review (the hook), Todo and Done (the two features), then All
 * (the payoff). The film is cut from it as a hook, the two features, the
 * wide payoff and the progress it leaves, then the copy and the logo.
 *
 *   dolly record wrenly wrenly-filter-film
 *   dolly film wrenly wrenly-filter-film --draft
 *   dolly check wrenly wrenly-filter-film
 */
import { REST, listRect } from './_wrenly.mjs';

/* ─────────────────────────────────────────────────────────
 * STORYBOARD
 *
 *   0.00s   the project, every issue showing
 *   2.40s   press In review: the pill slides, rows fold   beat "review"
 *   3.20s   two issues left                               beat "review-shown"
 *   6.40s   press Todo: the list swaps to four            beat "todo"
 *   7.20s   it has settled                                beat "todo-shown"
 *  10.40s   press Done: the two that shipped              beat "done"
 *  11.20s   it has settled                                beat "done-shown"
 *  14.40s   press All issues: the week comes back         beat "all"
 *  15.20s   it has settled                                beat "all-shown"
 *  19.00s   end
 * ───────────────────────────────────────────────────────── */

const TIMING = {
  reachReview: 1.2,
  review: 2.4,
  reviewShown: 3.2,
  reachTodo: 5.2,
  todo: 6.4,
  todoShown: 7.2,
  reachDone: 9.2,
  done: 10.4,
  doneShown: 11.2,
  reachAll: 13.2,
  all: 14.4,
  allShown: 15.2,
  end: 19,
};

const chip = (key) => `.chip[data-filter="${key}"]`;

const HAND = { seed: 31, dwell: 0.24 };

export const meta = {
  url: '/',
  viewport: { dpr: 4 }, // close-ups magnify up to 6.5 times: render the page at 4x
  colorScheme: 'dark', // a dark slab in a black void: the product's dark mode
  slow: 4, // filmed four times slower, played back at speed: frames for smooth 24 fps
  leadMs: 600,
  tailMs: 600,
};

export async function setup(h) {
  await h.waitFor(chip('review'));
}

/** Glide to `target` from `leave`, so the press lands at `press`. */
async function reach(h, hand, target, leave, press) {
  await h.until(leave);
  await hand.glide(hand.aim(await h.boxOf(target), { jx: 0.1 }), (press - leave - HAND.dwell) * 1000);
  await hand.dwell(HAND.dwell * 1000);
}

/** Mark an element's box by name, for a shot to look at. Measure it where it ends up. */
async function mark(h, name, selector) {
  h.boxCss(name, await h.boxOf(selector));
}

/** Press a filter chip on its beat, then mark the chip and the list it leaves once it has settled. */
async function filter(h, hand, key, leave, press, shown) {
  await reach(h, hand, chip(key), leave, press);
  h.beat(key === 'all' ? 'all' : key);
  await hand.press();
  await h.until(shown);
  h.beat(`${key}-shown`);
  await mark(h, `${key}-chip`, chip(key));
  h.boxCss(`${key}-list`, await hand.rectOf(listRect));
}

export default async function scenario(h) {
  const hand = h.hand({ seed: HAND.seed, curve: h.ease.settle(0.8) });
  await hand.jump(REST);
  await filter(h, hand, 'review', TIMING.reachReview, TIMING.review, TIMING.reviewShown);
  await filter(h, hand, 'todo', TIMING.reachTodo, TIMING.todo, TIMING.todoShown);
  await filter(h, hand, 'done', TIMING.reachDone, TIMING.done, TIMING.doneShown);
  await filter(h, hand, 'all', TIMING.reachAll, TIMING.all, TIMING.allShown);
  await mark(h, 'progress', '.progress-row');
  await hand.jump(REST);
  await h.until(TIMING.end);
}

/* ─────────────────────────────────────────────────────────
 * THE FILM
 *
 *   hook       the In review pill as it slides over     2.4s
 *   feature 1  the list swapping to Todo                 a look
 *              the Todo chip, close                      2.6s
 *   feature 2  the list swapping to Done                 a look
 *   payoff     the whole window as All brings it back    4s
 *   after      the week's progress, held                 2.8s
 *   then "Wrenly. Find the week in one press." and the mark
 * ───────────────────────────────────────────────────────── */
export const film = {
  hook: { on: 'review', subject: 'review-chip' },
  features: [
    { on: 'todo', subject: 'todo-list', detail: { on: 'todo-shown', subject: 'todo-chip' } },
    { on: 'done', subject: 'done-list' },
  ],
  payoff: { on: 'all', after: 'progress' },
  ending: { copy: 'Wrenly.', tagline: 'Find the week in one press.', logo: 'app/mark.svg', name: 'Wrenly' },
};
