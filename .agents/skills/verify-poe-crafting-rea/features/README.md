# PoE2 Crafting Route Planner verification map

This directory is the maintained source for verifying the user-facing behavior of PoE2 Crafting Route Planner. Read this index before driving the app, then follow the matching feature file.

## Baseline preconditions

- Production bundle built with `npm run build` and served at `http://127.0.0.1:4173` (or another dedicated port).
- Doctor check returns HTTP `200` for `/` and `/data/poe2-weapons.json`.
- The UI is in Traditional Chinese (see the language note in `SKILL.md`), so `#hero h1` reads `想做哪件裝備？`.
- Never drive a server instance that was not started by this verification run.

## Driving conventions

- Start each recipe from a fresh page load unless preconditions say otherwise.
- Prefer accessible roles, Traditional Chinese button names, `aria-expanded` / `aria-pressed`, and stable IDs (`#hero`, `#bar`, `#world`, `#wire`).
- Wait for `role="status"` to transition from `正在算做法` to `平均 ... 手做成` instead of using a fixed sleep.
- Capture evidence under `artifacts/verify-<run-id>/` and keep it after cleanup.

## Proof and skip reporting

- Capture both the action and the resulting state.
- UI proof includes a screenshot and DOM/status text showing the hero summary, shopping list (when solved), and absence of `role="alert"` errors.
- Record the feature ID used with each artifact.
- Report any unreachable path with the attempted action and unmet precondition.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior, followed by `Sub-features`, `How to get to it (user POV)`, `Driving it with browser`, and `Gotchas`.

## Features

- [Select weapon and affixes](./select-weapon-and-affixes.md) covers picking a weapon class, base, prefix/suffix affixes, and changing minimum tier.
- [Solve and read route](./solve-and-read-route.md) covers waiting for the Web Worker MDP solve, verifying hero odds, shopping list, and route step nodes.
- [Configure limits](./configure-limits.md) covers toggling crafting mechanisms, changing orb tier cap, and adjusting item level.
- [Switch language](./switch-language.md) covers changing between Traditional Chinese and English without losing the plan.
- [Follow-along mode](./follow-along-mode.md) covers stepping through crafting outcomes with `跟著做`, `上一步`, and `結束跟做`.
