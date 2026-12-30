# PoE2 Crafting Route Planner verification map

This directory is the maintained source for verifying the user-facing behavior of PoE2 Crafting Route Planner. Read this index before driving the app, then follow the matching feature file.

## Baseline preconditions

- Production bundle built with `npm run build` and served at `http://127.0.0.1:4173` (or another dedicated port).
- Doctor check returns HTTP `200` for `/`, `/data/poe2-weapons.json`, `/faq/`, and `/en/faq/`.
- The UI is in Traditional Chinese (see the language note in `SKILL.md`), so `#hero h1` reads `想做哪件裝備？`.
- Never drive a server instance that was not started by this verification run.

## Driving conventions

- Start each recipe from a fresh page load unless preconditions say otherwise.
- Prefer accessible roles, Traditional Chinese button names, `aria-expanded` / `aria-pressed`, and stable IDs (`#top`, `#hero`, `#bar`, `#world`, `#wire`).
- Scope solver status checks to `#hero .want p[role="status"]:not(.ok)` because `#top p[role="status"]` (copy toast), `#hero .want p[role="status"].ok` (item paste confirmation), and `#bar > span[role="status"]` (follow-along count) share `role="status"`.
- Wait for `#hero .want p[role="status"]:not(.ok)` to leave `正在算做法` instead of using a fixed sleep.
- Capture evidence under `artifacts/verify-<run-id>/` and keep it after cleanup.

## Proof and skip reporting

- Capture both the action and the resulting state.
- UI proof includes a screenshot and DOM/status text showing the hero summary, shopping list (when solved), and absence of `role="alert"` errors.
- Record the feature ID used with each artifact.
- Report any unreachable path with the attempted action and unmet precondition.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior, followed by `Sub-features`, `How to get to it (user POV)`, `Driving it with browser`, and `Gotchas`.

## Features

- [Select item and affixes](./select-weapon-and-affixes.md) covers switching the 5 item categories, picking a base (with armour defence filters and full-list toggle), searching/filtering affixes, setting minimum tiers, removing affixes, and base-switch carry warnings.
- [Start from Magic](./start-from-magic.md) covers setting held modifiers on a starting Magic item, exact tier selection, role badges, incomplete/nothing-to-make states, and Magic-start route summaries.
- [Solve and read route](./solve-and-read-route.md) covers the Web Worker MDP solve, hero summary, shopping list, step/situation/outcome folding, SVG wires, error states, and bottom navigation.
- [Configure limits](./configure-limits.md) covers toggling individual currencies and groups across all 6 currency sections, jewel lockouts, orb tier caps, item level adjustments, and tile summary text.
- [Follow-along mode](./follow-along-mode.md) covers entering follow-along via `跟著做` or an outcome button, advancing/repeating/restarting, stepping back (including exiting from 0 uses), and exiting.
- [Switch language](./switch-language.md) covers default locale selection, switching between Traditional Chinese and English without re-solving or losing scroll position, FAQ switching, `/` copy links, and narrow layouts.
- [Paste, share, and undo](./paste-share-and-undo.md) covers desktop `Ctrl+V` / `⌘V` item import and rejections, URL hash persistence, short/full copy-link behavior, and `重新開始` / `復原`.
- [FAQ and data version](./faq-and-data-version.md) covers the bottom-right data version link, `/faq/` and `/en/faq/` tables and `#data` footer, FAQ language switching, and returning to the remembered plan.
