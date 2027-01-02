# PoE2 Crafting Route Planner

React 19 + Vite app; everything but short links runs in the browser. The player picks a Path of Exile 2 weapon base, item level, target affixes and allowed methods; a web worker solves the crafting process as an MDP and the UI draws the optimal policy as a mind map (steps, odds, shopping list).

The player picks what a route minimizes (`PlanMode` in `data/effort.ts`):

- `steps`: the expected number of **actions** (currency uses). It needs no prices.
- `thrifty`, `balanced`, `fast`: money plus time. Money is poe.ninja prices (`functions/api/prices`) and a base price the player enters; time is assumed seconds per use and per base, at a set number of Divine Orbs an hour. Never drop the time part: with money alone, routes throw away bases by the ten thousand (`tests/balanced-routes.test.ts`, `bench/cost-balance`).

## Commands

```bash
npm run dev          # Vite dev server
npm run typecheck    # fast; strict, with noUnusedLocals/noUnusedParameters
npm test                 # full suite, ~45 s (50k-trial Monte Carlo backtests)
npm run test:invariants  # MDP graph and solver invariants (~60 s)
npm run build            # typecheck + vite build
npm run check            # exact CI command: typecheck + test + test:invariants + build
npm run check:loading    # after a build: the loading screen does not flash, the canvas opens in place (needs Chrome, ~40 s)
npm run sync-data    # regenerate public/data/poe2-weapons.json (network)

npx vitest run tests/data-and-rules.test.ts            # rules only, under a second
npx vitest run tests/solver-and-mc.test.ts -t phys_bow_4
```

Set `ROUTE_DUMP=1` (Chinese) or `ROUTE_DUMP=en` when running `tests/route-map.test.ts` to print the generated routes. There is no linter or formatter.

## Pipeline

`App.tsx` posts a `SOLVE` message to `solver/solver.worker.ts`, which runs:

1. `data/loader.ts` `resolveWeaponPool`: dataset + base + ilvl + weight overlay → rollable mods.
2. `rules/transitionEngine.ts` `resolveGoalContext`: targets, blockers, roll distributions.
3. `solver/stagedSolve.ts` `solveStaged` runs steps 3 and 4. `mdpGraph.ts` `buildMdpGraph`: BFS over `enumerateActionsC`, capped at 150,000 states. Over the cap, or after 3 s of building, it first solves a draft without Omen of Whittling, which the page shows at once; then it finishes the exact graph, starting the search from the draft's costs. Over the cap the draft is the answer.
4. `solver/howardSolver.ts` `solveMdp`: policy iteration until the policy is proven within 0.1% of the best (`gap`). `converged` is false if that fails.
5. `solver/routeMap.ts` `extractRouteMap`: policy → the steps, situations and outcomes the UI renders. `solver/solveRoute.ts` `solvePolicy` runs step 4 for the goal's mode; use it instead of wiring the cost functions again.
6. `solver/refine.ts` `refineSteps`: after the route is on screen, measures the same policy on concrete items until the count is within 0.1% (99% interval), or 60 s pass.

`App.tsx` starts a new worker for each change and terminates the old one. The exception is a change of mode or price: a worker that is done stays for 60 s and gets `RESOLVE`, which solves the same graph again from its last policy. The worker posts `SOLVED` (for a draft with `improving`, followed by a second `SOLVED` or `DRAFT_KEPT`), then one `REFINED`, and is then idle. `STARTS` (`solver/startValues.ts`) lists what half-made items are worth as the start: with prices it follows each `SOLVED`, read off the same solution; in steps mode it follows `REFINED`, because each start takes its own solve. The page's 30 s limit (90 s from a Rare start or with spare candidates) only applies until the first route; after that nothing may turn it into an error. A better route never replaces one the player is following: it waits in `solved.better`. The 0.1% is against our own rules and weights: it does not make the weights exact or prove the route optimal, so never word it that way. The worker also returns a `PolicyGraphModel` (`policyGraphExtractor.ts`) and handles `RUN_MC`; the current UI uses neither, but tests cover the extractor and the Monte Carlo code.

## Rules and state model

- `LevelCState` (`data/types.ts`) is a lossy abstraction of an item: a bitmask of held targets plus counts of low/high junk. `blk`, `fracId` and `desSlot` use numeric codes documented on the type; abyss junk codes go through `desJunkCode`/`desJunkOf`.
- Merging items that behave differently makes routes loop forever. This has happened with junk that shares a target's mod group, fractured junk and abyss junk. The "never get stuck" tests in `route-map.test.ts` guard it; add a case there for any similar bug.
- State 0 is the start, and every restart goes back to it: a fresh base, or another item identical to the player's own (`ctx.ownStart`), never a white base in place of a Magic or Rare one. The first own item is free; each restart pays `basePrice` and the runes for the next. The page keeps an entered price per starting item (`startKeyOf`), and warns while an own item has none.
- A Rare start (`goal.rareStart`) names the item's own junk: `known` is a bitmask over `ctx.known`, `kfrac` the locked one. The rest is forgotten once `FORGET_AFTER` pieces are gone. Over the state cap, `solveStaged` retries with 1 and then 0; a draft uses 0.
- An item whose locked junk rules the goal out (`isDeadItem`) can only be replaced, so `mergeDeadItem` gives all of them one state per kind of lock and rarity. `monteCarlo.ts` has its own version (`deadKindOf`).
- A goal can list more targets than it needs (`goal.need`, per side): any of them will do. `isGoalStateC` counts, and nothing else may assume that every target is wanted. Junk locked in a target's group only ends the item when the rest are not enough (`lockEnds`); otherwise `fracBlockCode` says which target it keeps out. `MAX_TARGETS` is what the state codes can hold; the page stops at `MAX_CANDIDATES`, because of the time.
- `whittleRefReq` comes from the best targets that are enough for the goal, not from all of them, so a low-level candidate does not spoil Omen of Whittling for the others. While such a candidate is held, the omen is off.
- Junk is split into low and high (`trackLow`) only while Omen of Whittling can be used, because it multiplies the states.
- Without a replacement (`canRestart` false: the bases in `RARE_ONLY_BASES`, or a kept Genesis Tree or Otherworldly target) the graph drops every action that could ruin the item.
- A new `LevelCState` field is enforced at compile time by `checkLevelCFields` across `stateKeyC`, `monteCarlo.ts`, `routeMap.ts`, and `stagedSolve.ts`; state-code disjointness, decoder round-trips, and `packC`/`encodeFrac` bit-packing bounds are enforced by `tests/state-codes.test.ts` and `npm run test:invariants`.
- `monteCarlo.ts` deliberately reimplements the rules on concrete mods to check the solver. Change both when a rule changes, and don't make it share transition code. If the gap grows, find the modelling error rather than loosening the test tolerance.
- In cost mode `sol.V` is what the solver minimizes (money and time). Show the player `costV` (money) and `stepV` (actions), never `V`. The Monte Carlo checks each of those two on its own.
- Transition probabilities must sum to 1; `normalizeTransitions` throws otherwise.

Action names are strings: `CHAOS`, `CHAOS_PERFECT` (orb tier suffix), `ESSENCE_REGAL:2` (target index). Adding or removing a `StepId` requires updating `enumerateActionsC` in `transitionEngine.ts`, and TypeScript exhaustiveness enforces `mechanicsRegistry.ts`, `routeMap.ts`, `monteCarlo.ts`, and both `i18n` catalogs (`TIERED_ACTION_BASES` still applies if tiered).

## Data

- `public/data/poe2-weapons.json` is generated and committed. Never edit it by hand; change `scripts/sync-repoe-weapons.mjs`.
- `scripts/sync-repoe-weapons.mjs` fetches live RePoE by default; local cache is opt-in via `--cache-dir=<path>` or `REPOE_CACHE_DIR=<path>`. Catalyst tags, Warping Rune IDs, and rune socket caps share one source of truth in `src/data/syncConstants.json`.
- RePoE only exposes 0/1 spawn weights. Real weights are **community estimates** in `data/weightOverlay.ts`; don't present the resulting odds as exact.
- Genesis Tree modifiers (domain `item` in `pool.heldOnlyMods`) can be on a ring, amulet or belt but have weight 0: nothing adds them, so they are only a target while the item has one. That they cannot roll is inferred from the spawn tags.
- Otherworldly desecrated modifiers (domain `desecrated` in the same list, RePoE tag `breach_desecration`) work the same way: only an Altered Collarbone adds them, and routes do not support it yet. They fill the item's one desecrated slot.
- `RARE_ONLY_BASES` in `data/baseRules.ts` is hand-maintained.
- `data/essences.ts` is hand-maintained from poe2db.tw. Lesser, normal and greater essences turn Magic items Rare; perfect ones replace a mod on Rare items and grant mods that never roll.
- Verify game mechanics against poe2db.tw instead of memory. PoE1 rules often differ.

## UI conventions

- The UI is in Traditional Chinese (Taiwan-server game terms) and English (English client terms). Code, comments and commit messages are English.
- Every sentence lives in `i18n/zh.ts` and `i18n/en.ts`. `en` is typed by `zh`, so a message missing from either fails the typecheck. Components read them with `useWords()`.
- Data, rules, solver and worker never produce sentences. `routeMap.ts` returns `OutcomeText`/`RouteSlot`/`StepId`, errors are `AppError` codes (`errors.ts`), and targets are referred to by index. Ids and affix keys contain no display text. A language switch must not start a worker.
- Game names and modifier text are stored as pairs in the data (`name`/`nameZh`, `text`/`textZh`, `implicitEn`/`implicitZh`). Take English from RePoE or poe2db.tw/us, never by translating.
- `/` is the Chinese page and `/en/` the English one (`en/index.html`); keep their meta tags in step. The FAQ (`src/faq.tsx`, `ui/faq.tsx`) has its own pair, `/faq/` and `/en/faq/`; update its text when a feature it calls missing is added. `i18n/locale.ts` picks the language: saved choice, then `/en/`, then the browser. Copied links always use `/`, so they open in the recipient's language.
- `ui/itemText.ts` never guesses about a Rare start: a line it cannot read, or whose header disagrees, goes to `unread` and blocks solving until the player picks the modifier or dismisses the line. Items from before 1.0 often have such lines.
- Catalyst quality ("Quality (Mana Modifiers): +20%") is already in the numbers of a Ctrl+C copy but not in those of Ctrl+Alt+C. `ui/itemText.ts` scales the ranges of modifiers with the matching tag for the first only.
- "Copy link" sends the plan fragment to `functions/s/` (Pages Functions + D1), which stores it under a short code and redirects `/s/<code>` to `/#<plan>`. It copies the full link when that fails, as it does under `npm run dev`. `src/planHashParams.ts` is the single source of truth for optional plan parameters shared by `src/ui/planLink.ts` and `functions/s/index.ts`.
- Loading, error and 404 screens share `ui/blueprint.svg` and `styles/status.css`. `vite.config.ts` inlines both into every page, because they must work when nothing under `/assets/` loads. The `#boot` markup in the HTML files must match `ui/status.tsx`; `bootGuard.js` fills in its texts. The loading state stays hidden for its first 400 ms, so that a fast load never flashes it; error states show at once. Run `npm run check:loading` after changing any of this.
- Route text uses `[currency] {modifier} !warning!` markup, parsed in `ui/nodes.tsx`.
- `ui/canvas.ts` draws wires from the DOM shape `.row > .n-wrap > .n` and `.row > .kids`; keep that structure. The first camera placement runs in a layout effect without the glide; later or animated, the page visibly jumps in from the left (`npm run check:loading`). At 760px and below the same DOM becomes a plain scrolling outline.
- The route has two views (`ui/routeView.ts`, saved in the browser, never in links): by method (`Step`), and one path step by step (`ui/path.ts`, `.path > .situation`). Picks on the path count as following, so a better route waits for them too.
- Icons load from the RePoE and poe2db CDNs via `data/assets.ts`.

## Rule enforcement

| Rule | Enforced by |
|---|---|
| URL plan parameters match the short-link allowlist | Architecture + Typecheck + Test: `src/planHashParams.ts` shared by `src/ui/planLink.ts` and `functions/s/index.ts`, `tests/short-link.test.ts` |
| Every `LevelCState` field is handled in keys, packing, route look-alikes, and drafts; codes stay disjoint and inside MC bit widths | Typecheck + Test: `checkLevelCFields` in `transitionEngine.ts`, `monteCarlo.ts`, `routeMap.ts`, `stagedSolve.ts`; `tests/state-codes.test.ts`; `npm run test:invariants` |
| Adding or removing a `StepId` updates action metadata, materials, MC codes, and both languages | Typecheck + Test: exhaustive `switch` / `Record` in `mechanicsRegistry.ts`, `routeMap.ts`, `monteCarlo.ts`, `i18n/*`; `npm run test:invariants` |
| Worker deadlines, follow-along protection, and automatic price updates cannot race or interrupt active routes | Architecture + Typecheck + Test: `src/ui/plannerLifecycle.ts` (exhaustive `WorkerResponse`), `tests/planner-lifecycle.test.ts`, and `verify-planner-lifecycle` TLA+ models |
| MDP graph invariants, Bellman optimality, cost/base/time accounting, and single-currency toggles hold | CI: `npm run check` runs `npm run test:invariants`; `tests/solver-accuracy.test.ts` checks accuracy |
| Cost mode always includes player time and never displays solver `V` | Architecture + Test: `solvePolicy` (`src/solver/solveRoute.ts`), `RouteMap` exposes only `expectedCost`/`expectedSteps`, `tests/balanced-routes.test.ts` |
| Concrete-item rules stay in parity with the solver abstraction | Test: independent Monte Carlo in `tests/solver-and-mc.test.ts`, `tests/rare-start.test.ts`, `tests/candidates.test.ts` |
| Bilingual UI has no missing messages or CJK leakage outside data/catalogs | Typecheck + Test: `en` typed by `zh`, `tests/i18n.test.ts` |
| Sync-script constants (catalyst tags, rune IDs, socket caps) stay synced and dataset comes from live RePoE | Architecture + Typecheck + Test: `src/data/syncConstants.json`, startup check in `scripts/sync-repoe-weapons.mjs`, `tests/data-and-rules.test.ts` (`fromCache === undefined`) |
| Loading screen does not flash and canvas opens in place across locales | Script: `npm run check:loading` (uses `data-act="reset"` instead of localized text; not in CI) |
| Verify PoE2 game mechanics against poe2db.tw; never hand-edit `public/data/poe2-weapons.json` | Judgment call |
