# Agents

Dolly splits a clip between an agent and a person. The agent does what is code: from a one-line brief it adds the product, finds the targets, writes the scenario, records the take, renders a draft and checks it until it passes. The person does what is judgement: they watch the real take in the Studio, direct it, and render the final. Every step the agent takes is a `dolly` command, so any coding agent that can run a shell can use it.

## The skill

`skill/SKILL.md` tells an agent when to reach for Dolly (a demo clip of a feature, a launch film, a re-cut after the product changed, a wrong camera or poster) and walks it along one path, from the brief to a checked draft. It calls the CLI and carries no engine code, so it stays true across versions. It finds the rest of the docs through `dolly help`, whose last line names the docs installed with Dolly, so it works wherever the skill is copied.

`dolly setup` installs it where your agent loads skills.

For an agent that reads `AGENTS.md` instead, a line is enough:

```md
Product clips: use Dolly (`dolly help`). Follow <path to dolly>/skill/SKILL.md.
```

## What the agent does

1. Reads the brief: a demo clip or a launch film, the page, the actions, the change worth watching.
2. Finds the workspace with `dolly list` (or asks where clips should live and runs `dolly init` there), adds the product with `dolly init <name> --from <repo>` if it is not there, and runs `dolly doctor`.
3. Runs `dolly inspect <project> <path>` for the controls and boxes it needs, and looks at the screenshot.
4. Writes the scenario from a template: `dolly init <project> --demo <clip>` or `--launch <clip>`, then fills it in ([scenarios.md](scenarios.md), [film.md](film.md)).
5. Records it with `dolly record <project> <clip>`.
6. Renders a draft: `dolly render <project> <clip> --draft`, or `dolly film <project> <clip> --draft`. A draft is small and a few times quicker than the final, and is never delivered.
7. Runs `dolly check <project> <clip>`, makes the fix each failure names, and checks again until it passes.
8. Hands you `dolly studio <project> <clip>`, and renders and delivers the final only when you ask.

## dolly check

`dolly check` is the agent's own review: one command for whether a clip is ready. For a demo clip it reads the camera against the grammar (every beat lands while the camera holds, the last hold is long enough, no lean softens the picture); for a launch film it checks the take's meta and runs the judge on a still from each shot. Each failure names its fix and the command that follows; it exits with 1 while anything fails, and `--json` prints the findings for a script:

```json
{ "project": "wrenly", "ready": false, "next": "dolly record wrenly wrenly-settings",
  "clips": [{ "clip": "wrenly-settings", "modes": ["demo"], "ready": false,
    "failures": [{ "mode": "demo", "check": "hold", "t": 6.1,
      "text": "the final hold is 0.40s; hold at least 0.8s so the finished state is seen",
      "fix": "raise meta.tailMs, or run the take on with h.until, then `dolly record wrenly wrenly-settings`" }],
    "notes": [], "passes": [] }] }
```

## Prompts

Copy one into your agent's session. Each names the outcome; the skill supplies the steps.

**A first clip**
> Record a clip of the settings page with Dolly: switch the theme to dark and let the change play. Add the product to my Dolly workspace if it is not there yet, then give me the Studio command so I can direct it.

The agent adds the product, inspects the settings page, writes a scenario with one lean on the settings panel, records it, drafts and checks it, and hands you the Studio.

**A launch film**
> Make a launch film of the new filter feature.

The agent writes a launch scenario with `dolly init <project> --launch <clip>`, plays the filter slowly in dark mode, fills the film template (a hook on the first chip, the filters as features, a wide payoff), records it, drafts it with `dolly film <project> <clip> --draft`, and checks until the judge passes.

**Re-cut after the product changed**
> The billing page changed. Re-record every Dolly clip that shows it, check that each camera still sits on the change, render them, and show me which delivered files differ before you replace them.

The agent re-records the clips (the old masters stay in `.history/`), re-inspects anything that moved, renders, and runs `dolly deliver` without `--yes` so you see what would change.

**Fix the poster**
> The poster for `shop-first` shows the menu half open. Make the poster the finished state.

The agent sets `meta.poster` or removes it (the default is the last frame, held wide), renders, and delivers.

**Lean somewhere else**
> In `shop-first`, the camera leans in on the whole page. Lean in on the row that changes instead, and keep the wash on that row alone.

The agent measures a box for the row, points the shot at it, and runs `dolly direct`: no new take.

**Cut the wait**
> The upload clip spends four seconds on a spinner. Cut the wait out with a crossfade, and keep the moment it finishes.

The agent marks beats either side of the wait and adds a `cut` to the clip's `direction`.

**A clip for every feature**
> Make a Dolly clip for each feature on the pricing page, one change per clip, and list them with their Studio commands so I can direct them one by one.

## Working beside other sessions

A take is rejected when the product reloads or hot-updates during it. Dolly catches a full reload, and the hot updates Vite, Next.js and webpack announce in the page; others can slip through. So when another agent is editing the product, record after its edits have landed, or give each clip a few tries with `dolly record <project> <clip> --takes 3`.
