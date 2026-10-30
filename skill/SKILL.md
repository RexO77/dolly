---
name: dolly
description: Film a real web product with Dolly (the `dolly` CLI). Use for a demo clip of a feature (a case study, README or docs), a launch film (a launch post, trailer or teaser), re-recording clips after the product changed, or fixing a clip's camera or poster.
---

# Dolly

Dolly films a web product in an off-screen Chrome with no cursor while a scenario plays it (the **take**), then makes one of two cuts from it: a **demo** clip (flat, a camera that leans in and pulls back) or a **launch film** (hero shots of the UI in a black void, cut on the action, ending on copy and a logo). You turn a brief into a checked draft; the person reviews and directs it in the Studio.

`dolly help <command>` has every flag. `dolly help` ends on the path of Dolly's docs: read `scenarios.md` before your first scenario, and `film.md` before your first launch film.

## From a brief to a checked draft

1. **Read the brief.** Settle the cut (demo for docs and case studies, launch film for a launch or trailer; ask only when the brief gives neither), the page, the actions, and the one change worth watching. Done when you can name the clip (`<project>-<feature>`, or `-film` for a launch film) and list its actions in order.
2. **Find the workspace and product.** `dolly list`. With no workspace, ask where clips live and run `dolly init` there (beside the product's repo, never in it); with no project, `dolly init <name> --from <repo>`. Then `dolly doctor`. Done when `dolly list` shows the project and every doctor line reads `ok`.
3. **Inspect the page.** `dolly inspect <project> <path>`, and look at the screenshot it writes. Done when every control the hand presses and every region a shot looks at has a selector or an exact label.
4. **Write the scenario.** `dolly init <project> --demo <clip>` or `--launch <clip>` writes one from the template; fill in its targets, `TIMING` and STORYBOARD, then its `direction` (demo) or `film` (launch). Done when every time in the STORYBOARD agrees with `TIMING` and every box the direction or film names is marked in the take.
5. **Record.** `dolly record <project> <clip>`. Done when it prints `stitched the master` (5760 wide for a launch take) and every warning is fixed.
6. **Draft.** `dolly render <project> <clip> --draft` for a demo, `dolly film <project> <clip> --draft` for a launch film. Done when it writes the `-draft.mp4`.
7. **Check.** `dolly check <project> <clip>` (`--json` to parse). Each failure ends in a `fix:`: make that change, run the command it names, then check again. Done when check exits 0 and prints `ready`. Fix the scenario until the check passes; the check's rules are the owner's grammar, so leave them as they are.
8. **Hand it over.** Give the person `dolly studio <project> <clip>` (it serves until ctrl-c, so it is theirs to run) and say what the check passed. They direct, Save and Render there. Render the final and `dolly deliver` only on their word; a delivered file that differs is replaced only with `--yes`, on their word too.

## Demo scenarios

- A scenario reaches the product only through `h`; it imports nothing from Dolly. The grammar's numbers are on `h.grammar`.
- Mark a **beat** (`h.beat`, or the `beat` option of a press) at each moment the camera cares about, and a **box** (`h.box`, `h.boxCss`) over each region it leans in on, measured where the region ends up.
- Time the press after the lean settles: a lean takes `h.grammar.SPRING` (1.2s), rests `h.grammar.SETTLE` (0.35s), and the first starts at `h.grammar.ESTABLISH` (0.8s) at the earliest. Run the take on through the pull back: `h.until(done + hold + h.grammar.SPRING)`.
- Give `h.hand({ seed })` a fixed seed, so a retake repeats. Add `sync` on the first beat whose box visibly changes.

## Launch films

The launch template keeps `meta` at `viewport: { dpr: 4 }`, `colorScheme: 'dark'`, `slow: 4`; check fails a take without them. Write `film` as the template, from the brief:

```js
export const film = {
  hook: { on: 'filter', subject: 'chip' },                  // the first small thing that moves
  features: [{ on: 'open', subject: 'list', detail: { on: 'opened', subject: 'status' } }],  // one to three
  payoff: { on: 'done', after: 'toast' },                   // the one wide shot, then what it left
  ending: { copy: 'Wrenly.', tagline: 'Ship the week.', logo: 'app/mark.svg', name: 'Wrenly' },
};
```

Each part cuts on a beat and looks at a box the take marked (`h.boxCss(name, await h.boxOf(selector))`). Leave about four seconds between features' presses, so each look has its own take. A hook, a feature or a detail wants a compact subject: a chip, a row, a menu, a status.

## Example briefs

| Brief | Cut | Shape |
| --- | --- | --- |
| "A demo clip of the settings page: switch to dark mode" | demo | one press, one lean on the settings panel |
| "Make a launch film of the new filter feature" | launch | hook on the chip, two filters as features, payoff on All |
| "Teaser for the billing launch, 30 seconds" | launch | hook on the plan toggle, up to three features, payoff on the invoice |
| "Re-cut the onboarding clips, the form changed" | demo | `dolly list`, then step 5 onward for each clip it shows |

## Other jobs

- **The product changed.** `dolly record <project> <clip...>` (old masters stay in `masters/<project>/.history/`), re-inspect any target that moved, then steps 6 to 8.
- **A wrong camera.** Change `direction`, then `dolly direct <project> <clip>`: no new take. A camera saved in the Studio is kept; `--redirect` discards it, so only on the person's word.
- **A wrong poster.** Set `meta.poster` (seconds) and `dolly render`; for a one-off, `dolly poster <project> <clip> --at S`.

## Troubleshooting

| What you see | What to do |
| --- | --- |
| a `✕` row in `dolly doctor` | run the `fix:` under it, then `dolly doctor` again |
| `nothing answers at <base>` | start the product, or add `start` to `project.json` |
| `the product reloaded during the take` | files in the product changed mid-take; record once edits stop, or `--takes 3` |
| `nothing visible on the page ...` | look at `.dolly/<project>/<clip>-failed.png`, then `dolly inspect` again |
| `the sync box "..." never changes` | measure a box over what really changes, or sync on another beat |
