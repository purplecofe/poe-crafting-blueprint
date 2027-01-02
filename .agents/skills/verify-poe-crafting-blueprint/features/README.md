# PoE2 Crafting Route Planner verification map

This directory is the maintained source for verifying the user-facing behavior of `poe-crafting-blueprint`. Read this index before driving the app, then follow the matching feature file.

## Baseline preconditions

- Production bundle built with `npm run build` (or `verify-app.mjs start --build`).
- Instance started via `node .agents/skills/verify-poe-crafting-blueprint/scripts/verify-app.mjs start --run-id <id> --prices fixture --locale zh` (or `--prices live` / `--prices error` / `--locale en` / `--locale fresh` when a recipe requires it).
- `verify-app.mjs doctor --run-id <id>` exits `0` with all checks green.
- Never drive an instance that was not started by this verification run.

## Driving conventions

- Start each recipe from a clean `/` state unless preconditions say otherwise.
- Prefer accessible roles, Traditional Chinese button names, `aria-expanded` / `aria-pressed`, and stable IDs (`#top`, `#hero`, `#bar`, `#world`, `#wire`).
- Scope status checks explicitly:
  - Solver summary: `#hero .want p[role="status"]:not(.ok):not(.refined)`
  - Monte Carlo refinement: `#hero .want p.refined[role="status"]`
  - Paste confirmation: `#hero .want p[role="status"].ok`
  - Copy toast: `#top p[role="status"]`
  - Follow-along progress: `#bar > span[role="status"]`
- Use `verify-app.mjs wait --solved` (and `--hash` / `--pathname` for debounced URL updates) instead of fixed sleeps.
- Capture evidence directly under `artifacts/verify-<run-id>/` and verify it survives `verify-app.mjs stop`.

## Proof and skip reporting

- Capture both the action result and resulting state (snapshot JSON + PNG screenshot + `console` output).
- Confirm zero same-origin console errors, page exceptions, or unexpected HTTP `>= 400` responses (disclose expected `POST /s` `404` or `--prices error` `502`, and separate external CDN failures).
- Record the feature ID and entry point exercised with every artifact.
- Report unreachable paths with the attempted command and concrete unmet precondition; do not claim a skipped entry point passed through another path.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior, followed by exactly four H2 sections in this order:

1. `Sub-features`
2. `How to get to it (user POV)`
3. `Driving it with verify-app.mjs` (starting with `Preconditions:`)
4. `Gotchas`

## Features

- [Select item and affixes](./select-item-and-affixes.md) covers the 5 macro categories, bases and armour defence filters, affixes/sources/tiers, flexible suffix pools, spare candidates, Warping Runes, and base-switch drop warnings.
- [Cost modes and prices](./cost-modes-and-prices.md) covers `平衡`/`省錢`/`省時`/`最少手數`, display units, base price input, `/api/prices` fixture/live/error fallback, `ownPriceMissing`, and `mode=`/`baseprice=` links.
- [Solve and route views](./solve-and-route-views.md) covers Web Worker MDP solving, two-stage drafts, Monte Carlo refinement, `.shop`, `.starts`, `依做法` vs `一步一步` views, folding, `#wire`, error states, and `#bar`.
- [Start from Magic and Rare](./start-from-magic-and-rare.md) covers Magic and Rare starts, held mods, `要留`, mod sources, unread lines, `RARE_ONLY_BASES`, `改從白底做一件一樣的`, and `nothingToMake`.
- [Configure limits](./configure-limits.md) covers the 6 currency groups (46 toggles), group `全關`/`全開`, jewel lockouts, orb tier cap, item level slider, summary labels, and hash persistence.
- [Follow-along mode](./follow-along-mode.md) covers `依做法` follow-along (`跟著做`, outcome steps, `上一步`, `結束跟做`), `一步一步` branch picks, and `inRoute` protection for better routes and auto-arrived prices.
- [Paste, share, and undo](./paste-share-and-undo.md) covers desktop item paste (Normal/Magic/Rare/locked/rejections), URL hash hydration, `複製連結` `/s` fallback, and `重新開始` / `復原`.
- [Switch language and FAQ](./switch-language-and-faq.md) covers `中文` ↔ `English` switching without re-solving, locale precedence, narrow `375×812` layout, `a.data-ver`, `/faq/` ↔ `/en/faq/`, tables, `#data`, and remembered plans.
