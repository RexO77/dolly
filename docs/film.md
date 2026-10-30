# Launch films

Dolly makes two kinds of video from the same takes, and judges each by its own rules.

| | Demo mode | Launch mode |
| --- | --- | --- |
| What it is | A clip of the product working: flat, legible, the whole screen in view | A film of hero shots: the UI floating in black, tilted, a thin band in focus |
| For | Docs, READMEs, case studies, onboarding | Launch posts, landing page heroes, feature trailers |
| Camera | Establish wide, lean in to 1.35, hold still, pull back | Steep close-ups at up to 6.5 times, a slow drift, hard cuts on the action |
| Light | A warm wash over everything but the subject | A pool of light on the subject, falling off into black |
| Frame rate | 30 fps | 24 fps, with motion blur and fine grain |
| Ends | On the product | On one line of copy, then a still logo |
| Command | `dolly render` | `dolly film` |
| Judged on | The camera notes (soft leans, moves through a change) | A film still's checklist (below) |

## The shots

A film cuts between four scales. Dolly picks each shot's scale from the size of what it looks at, so the subject fills about two fifths of the frame:

| Scale | Magnified | Holds |
| --- | --- | --- |
| Extreme close-up, `extreme` | 4.5 to 6.5× | one control: a chip, a status |
| Close-up, `macro` | 2.6 to 4× | a few rows, a menu |
| Medium, `medium` | 1.4 to 2.5× | a panel |
| Wide, `wide` | 0.95× | the whole window, near-frontal |

Every close-up is tilted back with its text on a diagonal, and the diagonal flips on each cut, so two shots in a row never match. The wide shot comes once, in the second half, as the payoff.

## Record a launch take

`dolly init <project> --launch <clip>` writes a launch scenario to start from, with the meta below and its film written as the template.

A launch film's close-ups magnify the UI up to 6.5 times, so the take needs the pixels for it, and enough frames for smooth 24 fps at that size. Give the scenario its own meta:

```js
export const meta = {
  viewport: { dpr: 4 },   // render the page at 4x, whatever the display
  colorScheme: 'dark',    // a dark slab in a black void; use the product's dark mode
  slow: 4,                // record in slow motion, played back at speed: 4x the frames
};
```

`slow` runs the product four times slower while it is filmed (its CSS animations, its timers and the hand all slow together), then plays the master back at speed. A 5760-wide take then has about 38 frames a second where things move.

Mark a box for everything a shot might look at, with `h.box`, `h.boxCss`, or `h.boxCss(name, await h.boxOf(selector))`.

## Write the film from a brief

The quickest film to write is the template: the story of the film, which Dolly cuts into shots on the grammar's timing. An agent can fill one from a one-line brief.

```js
export const film = {
  hook: { on: 'review', subject: 'review-chip' },
  features: [
    { on: 'todo', subject: 'todo-list', detail: { on: 'todo-shown', subject: 'todo-chip' } },
    { on: 'done', subject: 'done-list' },
  ],
  payoff: { on: 'all', after: 'progress' },
  ending: { copy: 'Wrenly.', tagline: 'Find the week in one press.', logo: 'app/mark.svg', name: 'Wrenly' },
};
```

| Part | What it is | Shots |
| --- | --- | --- |
| `hook` | the first small thing that moves: a chip, a button | an accent, 2.4s |
| `features` | one to three, each `{ on, subject }`: what the feature does | a look, 4 to 6s, stretched toward a 30 second film |
| `detail` | optional, on a feature: one thing it changed, close | an accent, 2.6s |
| `payoff` | the beat it all lands on | the one wide shot, 4s |
| `after` | optional, on the payoff: a box for what it left | a close-up 1.2s after the payoff's beat, 2.8s |
| `ending` | the copy, then the logo | about 9s |

A film runs from 30 seconds (one feature) to about 40 (three features with their details). Every part also takes a shot's own keys (`lead`, `length`, `scale`, `rack`, `diagonal`, below), which win over the template's. Space the presses about four seconds apart in the take, so each feature's look has its own stretch of take to cut from. The shots the template makes are written to the film file with the part each came from, and the judge and `dolly check` name a shot by its part.

This is `examples/demo`'s `wrenly-filter-film`, filmed from the brief "a launch film of the filter feature".

## Write the film as shots

For a cut the template cannot express, export `film` as its shots: the beats to cut on, and what each shot looks at.

```js
export const film = {
  shots: [
    { on: 'filter', subject: 'chip', lead: 0.7 },
    { on: 'open', subject: 'list', lead: 2.2, length: 3 },
    { on: 'opened', subject: 'issue', length: 2.8, rack: [{ at: 1.7, to: 'status' }] },
    { on: 'pick', subject: 'menu', lead: 0.8, length: 3 },
    { on: 'done', wide: true },
    { on: 'done', subject: 'toast', lead: -1.2, length: 2.4 },
  ],
  ending: { copy: 'Wrenly.', tagline: 'Ship the week.', logo: 'app/mark.svg', name: 'Wrenly' },
};
```

| Key | What it does |
| --- | --- |
| `on` | the beat the shot cuts on; it cuts in `lead` seconds before it (0.6 by default), so the action starts just after the cut |
| `subject` | a box the take measured, by name, or a rect: what is in focus and lit |
| `wide` | the payoff: the film's one wide shot, near-frontal, the whole window |
| `length` | seconds; by default 2.4 for an accent on a small subject, 3.2 for a look at a bigger one, 3.6 for the payoff |
| `scale` | `extreme`, `macro`, `medium` or `wide`; by default from the subject's size |
| `rack` | `[{at, to}]`: slide focus (and the light, a beat later) to another subject, `at` seconds into the shot |
| `diagonal` | `1` or `-1`, the way text runs across the frame; it flips on every cut by default |
| `track`, `push`, `turn` | the drift: how far it travels (a share of the frame width), how much it pushes in, how far it turns |

`ending` sets one line (`copy` and `tagline`) on black, then the logo: `logo` (a path from the workspace, drawn in plain white) and `name` beside it.

## Make it

```bash
dolly record shop shop-launch
dolly film shop shop-launch --draft
dolly check shop shop-launch
dolly film shop shop-launch
```

A draft (`--draft`) is the film at half the size, with one subframe (no motion blur) and no grain, from the master decoded at half its pixels: about ten times quicker than the final (Wrenly's 30 second filter film drafts in 43 seconds and renders in 6 minutes 46). It goes to `out/<p>/<clip>-film-draft.mp4`, never replaces the final, and is never delivered. `dolly check` reads the take's meta and runs the judge, and names the fix for each note; it exits with 1 until the film passes.

`dolly film` writes the shots to `projects/<p>/films/<clip>.film.json`, where you can edit them, renders `out/<p>/<clip>-film.mp4` and its poster (from the payoff), and judges the film. `--judge` only judges, which is quick: it renders each shot's middle frame. A film saved in the Studio is kept; `--redirect` directs it again from the scenario. `--fps N` renders at N frames a second instead of the grammar's 24, to compare rates; the film file is left as it is.

## Direct it in the Studio

`dolly studio <project>` lists every clip; a clip with a film has **Direct the film**. The film editor shows the open shot as the film renderer draws it (drag the time to see any moment of it), every shot in a row under it, and on the right each shot's cut, subject, scale and length, the ending's copy, and the judge. Every picture there is a frame of the real render, of the film as you are editing it, so what you see is what renders. **Save** writes `projects/<p>/films/<clip>.film.json` (and marks it directed in the Studio, so directing from the scenario again keeps it); **Render** saves, then makes the film with its sound.

## The judge

Each shot's middle frame is measured like a frame grab from a film, and the cut is read like an edit:

- the frame is dark: its average light between 1% and 8%, with at least 60% of it black (the wide shot is exempt);
- something in it is sharp, but not too much: one subject, not a screenshot, and not scattered;
- its text is sharp: the take has enough pixels behind each film pixel at the subject;
- something happens in it: a beat falls inside the shot (the close-up after the payoff may hold still);
- consecutive shots differ in scale or diagonal, and two short accents never come back to back;
- there is one wide shot, and it comes in the second half, as the payoff.

The thresholds were measured on a reference launch film, not guessed: its frames average 0.4% to 7% light, with 70% to 98% of the frame black.

## Where the numbers live

Every number behind the look is in `engine/film/grammar.mjs`: the take, the scales, the depth of field, the light, the drift, the shot lengths, the template, the draft, the grade, the ending and the judge.
