/**
 * The launch film template: a film written as its story, not its shots. An
 * agent can fill one from a brief, and the grammar's timing turns it into
 * the shots `directFilm` cuts:
 *
 *   export const film = {
 *     hook: { on: 'filter', subject: 'chip' },             // an accent: the first thing that moves
 *     features: [                                          // one to three, each a look and a detail
 *       { on: 'filtered', subject: 'list', detail: { on: 'opened', subject: 'issue' } },
 *     ],
 *     payoff: { on: 'done', after: 'toast' },              // the one wide shot, then what it left
 *     ending: { copy: 'Wrenly.', tagline: 'Ship the week.', logo: 'app/mark.svg', name: 'Wrenly' },
 *   };
 *
 * Every part takes a shot's own keys too (`lead`, `length`, `scale`, `rack`,
 * `diagonal`, ...), which win over the template's. Pure.
 */
import { ENDING, SHOT, TEMPLATE } from './grammar.mjs';

const KEYS = ['lead', 'length', 'scale', 'rack', 'diagonal', 'push', 'turn', 'track', 'light'];
const own = (part) => Object.fromEntries(KEYS.filter((k) => part[k] !== undefined).map((k) => [k, part[k]]));
const r2 = (n) => Math.round(n * 100) / 100;

/** How long the ending runs, from the grammar: the fade out, the copy, the logo. Seconds. */
export const endingLength = () => ENDING.out + ENDING.copyIn + ENDING.copyHold + ENDING.logoDissolve + ENDING.logoHold;

/** Whether a scenario's `film` is written as the template (a hook and features), rather than as shots. */
export const isTemplate = (plan) => Boolean(plan && !plan.shots && (plan.hook || plan.features || plan.payoff));

/** A part's subject, or an error that says which part needs one. */
function needs(part, what) {
  if (!part || typeof part !== 'object') throw new Error(`the film's ${what} is missing; see docs/film.md for the template`);
  if (!part.on) throw new Error(`the film's ${what} needs \`on\`: the beat it cuts on`);
  return part;
}

/**
 * The template as a film of shots: `{shots, ending}`, each shot with `part`
 * naming where it came from ('hook', 'feature 1', 'feature 1 detail',
 * 'payoff', 'after'). A feature's look stretches, within TEMPLATE.look, so
 * the film reaches the shortest length the template aims for.
 */
export function expandTemplate(plan) {
  const hook = needs(plan.hook, 'hook');
  if (!hook.subject) throw new Error('the film\'s hook needs a `subject`: the small thing that moves first, like a button or a chip');
  const features = plan.features ?? [];
  if (!features.length) throw new Error('the film has no features; give it one to three, each `{ on, subject }`');
  if (features.length > TEMPLATE.features) throw new Error(`the film has ${features.length} features; a launch film shows at most ${TEMPLATE.features}, so cut one or make a second film`);
  features.forEach((f, i) => {
    needs(f, `feature ${i + 1}`);
    if (!f.subject) throw new Error(`feature ${i + 1} needs a \`subject\`: the box it looks at`);
  });
  const payoff = needs(plan.payoff, 'payoff');
  const after = typeof payoff.after === 'string' ? { subject: payoff.after } : payoff.after;

  /* The fixed parts, then the looks stretched toward the shortest film. */
  const fixed = TEMPLATE.hook
    + features.reduce((t, f) => t + (f.detail ? TEMPLATE.detail : 0), 0)
    + TEMPLATE.payoff
    + (after ? TEMPLATE.after : 0)
    + endingLength();
  const [lo, hi] = TEMPLATE.look;
  const look = r2(Math.min(hi, Math.max(lo, (TEMPLATE.shortest - fixed) / features.length)));

  const shots = [{ part: 'hook', on: hook.on, subject: hook.subject, length: TEMPLATE.hook, ...own(hook) }];
  features.forEach((f, i) => {
    shots.push({ part: `feature ${i + 1}`, on: f.on, subject: f.subject, length: look, ...own(f) });
    if (f.detail) {
      const d = typeof f.detail === 'string' ? { subject: f.detail } : f.detail;
      shots.push({ part: `feature ${i + 1} detail`, on: d.on ?? f.on, subject: d.subject, length: TEMPLATE.detail, ...own(d) });
    }
  });
  shots.push({ part: 'payoff', on: payoff.on, wide: true, length: TEMPLATE.payoff, lead: SHOT.lead, ...own(payoff) });
  if (after) shots.push({ part: 'after', on: after.on ?? payoff.on, subject: after.subject, length: TEMPLATE.after, lead: -TEMPLATE.afterDelay, ...own(after) });
  return { shots, ...(plan.ending ? { ending: plan.ending } : {}) };
}
