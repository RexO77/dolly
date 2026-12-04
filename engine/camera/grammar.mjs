/**
 * THE GRAMMAR. The owner's direction for every change a clip shows, and the
 * one place its numbers live:
 *
 *   1. establish: hold the wide view long enough to take it in;
 *   2. lean in: spring to LEAN_Z on the spot where the change will happen,
 *      and SETTLE there before it starts;
 *   3. the change plays with the camera still (never zoom while the product
 *      is changing);
 *   4. pull back: spring out to the wide view once it is done, and hold, so
 *      the finished state is seen in context.
 *
 * No cursor, and no spotlight by default: the lean alone says where to look.
 * The owner removed the wash from every clip (2026-11-02); a shot only gets
 * one when it asks with `spot: true`. A spotlight is the wash alone (a fixed
 * warm paper colour laid over everything but the subject), never a drawn ring.
 */

/** How far a lean goes in. Past it, text softens and the product loses its context. */
export const LEAN_Z = 1.35;
/** A lean or a pull back, in seconds. */
export const SPRING = 1.2;
/** A quick hop between two nearby subjects, in seconds. */
export const HOP = 0.6;
/** How long a lean has come to rest before the change it leans in for. */
export const SETTLE = 0.35;
/** The shortest wide hold that reads as "show everything". */
export const ESTABLISH = 0.8;
/** A critically damped spring is ~99% settled at a*t = 6.6. */
export const SPRING_A = 6.6;
/**
 * The same spring as a cubic Bezier, for editors that speak curves (the
 * Studio's curve editor): within 1.1% of it everywhere, monotonic, and
 * never past 1. A move keeps the exact spring until its curve is edited.
 */
export const SPRING_CURVE = [0.2, 0.11, 0.18, 1];
/** Smootherstep as a cubic Bezier, the same way (within 1% of it). */
export const SMOOTH_CURVE = [0.65, 0, 0.35, 1];
/** A focus rect fills at most this share of the view, so its edges never touch the frame. */
export const FOCUS_FILL = 0.92;

/*
 * How close a lean goes, by name: the Studio's three choices. Close is the
 * lean itself. The steps are even in how much the picture grows (log z), so
 * each reads as the same step: Subtle is half the lean's push (1.35 ** 0.5
 * = 1.16), a nudge that keeps the whole layout in view. Tight is as far as
 * a lean goes before the grammar calls it too far (10% past LEAN_Z, 1.485),
 * kept just inside that, and inside the real pixels of a 2x take delivered
 * at 1920 wide (1.5), so text stays sharp.
 */
export const CLOSENESS = { subtle: 1.16, close: LEAN_Z, tight: 1.48 };
/*
 * How a move travels, by name, as the `ease` a keyframe arrives on. Snappy
 * is the zero-bounce spring above: quick off the mark, a long soft settle.
 * Gentle is smootherstep: it leaves as slowly as it lands, with a lower top
 * speed, so the camera drifts in rather than springs. Both are still at the
 * end, so the grammar's settle holds either way.
 */
export const PACE = { snappy: 'spring', gentle: 'smooth' };

/** The spotlight: a fixed warm paper colour, rgb(245, 239, 230), at 72% over everything but the subject. */
export const WASH = [245, 239, 230];
export const WASH_ALPHA = 0.72;
/** The spotlight's corner radius, in CSS px. */
export const SPOT_RADIUS = 6;
/** A spotlight starts to fade in this long before its lean has settled, and fades in over SPOT_FADE. */
export const SPOT_LEAD = 0.15;
export const SPOT_FADE = 0.45;
/** Master pixels per delivered pixel below which a lean is called soft: a 2% enlargement does not show, more than that blurs text. */
export const SOFT_BELOW = 0.98;

/**
 * A draft: the same clip, quick to make and small, to check a cut before
 * the final. Half the delivery's size from the master decoded at half its
 * pixels (so a lean is as sharp as in the final), a fast encode, and a
 * small poster. It renders beside the final as <clip>-draft and is never
 * delivered.
 */
export const DRAFT = { scale: 0.5, decode: 0.5, crf: 28, x264: 'veryfast', poster: { width: 720, quality: 70 } };

/*
 * The frame: the clip shown as a card on a background, flat, with no
 * perspective. Off unless a spec has a `frame`. Lengths are output pixels
 * at 1920 wide and scale with the output.
 */
/** How much of the clip the card fills while the camera is wide. */
export const CARD_INSET = 0.88;
/** The card's corner radius while it sits on the background. */
export const CARD_RADIUS = 16;
/** The card's shadow: how dark, how soft, and how far below it falls. */
export const CARD_SHADOW = { strength: 0.34, blur: 44, drop: 18 };
/** The height of the browser window's title bar, when the card wears one. */
export const WINDOW_BAR = 34;
/** Backgrounds by name: a gradient from `from` (top left) to `to` (bottom right), and a soft vignette. */
export const BACKDROPS = {
  dusk: { from: [52, 48, 64], to: [17, 16, 22], vignette: 0.28 },
  ink: { from: [36, 35, 41], to: [14, 13, 17], vignette: 0.22 },
  paper: { from: [247, 246, 242], to: [226, 225, 219], vignette: 0.07 },
  wash: { from: [248, 240, 228], to: [229, 214, 193], vignette: 0.1 },
};

const r3 = (n) => Math.round(n * 1000) / 1000;

/**
 * A camera spec in the grammar, from a take's beats and boxes.
 *
 * Each shot `{box, from, to, hold, spot?}` leans in on `box` so it has
 * settled SETTLE before beat `from`, stays through beat `to` plus `hold`,
 * then pulls back. When there is no room to pull back and lean in again
 * before the next shot, the camera hops straight across instead, and the
 * light crossfades with it so the wash never lifts between two subjects.
 *
 * `at(label)` turns a beat into clip seconds; `boxes` maps a label to a
 * rect; `length` is the clip's duration. Returns {spec, warnings}.
 */
export function shots(list, { at, boxes, length }) {
  const warnings = [];
  const camera = [{ t: 0, wide: true }];
  const spots = [];
  let prev = null;
  for (const s of list) {
    const focus = boxes[s.box];
    if (!focus) throw new Error(`no box "${s.box}"`);
    const settled = at(s.from) - SETTLE;
    const holdTo = at(s.to) + (s.hold ?? 0.9);
    let hopAt = null;
    if (prev && settled - prev.holdTo < SPRING * 2 + 0.4) {
      const move = Math.min(SPRING, Math.max(HOP, settled - prev.holdTo));
      const leave = Math.max(prev.holdTo, settled - move);
      if (leave + move > settled + 0.01) warnings.push(`the hop onto ${s.box} lands after ${s.from} starts`);
      camera.push({ t: r3(leave), focus: prev.focus });
      camera.push({ t: r3(leave + move), focus });
      hopAt = leave;
    } else {
      if (prev) {
        camera.push({ t: r3(prev.holdTo), focus: prev.focus });
        camera.push({ t: r3(prev.holdTo + SPRING), wide: true });
      }
      const leanAt = Math.max(camera[camera.length - 1].t + ESTABLISH, settled - SPRING);
      camera.push({ t: r3(leanAt), wide: true });
      camera.push({ t: r3(leanAt + SPRING), focus });
    }
    if (s.spot === true) {
      const last = spots[spots.length - 1];
      /* A hop crossfades the wash only from a shot that had one; otherwise this shot's wash starts on its own. */
      if (hopAt !== null && last && prev?.spot) {
        last.out = r3(hopAt + 0.1);
        spots.push({ ...focus, in: r3(hopAt), out: r3(holdTo), fade: 0.5 });
      } else {
        spots.push({ ...focus, in: r3(settled - SPOT_LEAD), out: r3(holdTo), fade: SPOT_FADE });
      }
    }
    prev = { focus, holdTo, spot: s.spot === true };
  }
  if (prev) {
    camera.push({ t: r3(prev.holdTo), focus: prev.focus });
    camera.push({ t: r3(prev.holdTo + SPRING), wide: true });
  }
  const last = camera[camera.length - 1].t;
  if (last + ESTABLISH > length) warnings.push(`the clip ends ${(last + ESTABLISH - length).toFixed(2)}s before the pull back settles; record a longer tail`);
  camera.push({ t: r3(Math.max(length, last + 0.5)), wide: true });
  return { spec: { camera, spots }, warnings };
}
