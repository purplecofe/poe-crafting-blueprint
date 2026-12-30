# PoE2 Crafting Route Planner

React 19 + Vite app; everything but short links and shared builds runs in the browser. The player picks a Path of Exile 2 weapon base, item level, target affixes and allowed methods; a web worker solves the crafting process as an MDP and the UI draws the optimal policy as a mind map (steps, odds, shopping list).

The player picks what a route minimizes (`PlanMode` in `data/effort.ts`):

- `steps`: the expected number of **actions** (currency uses). It needs no prices.
- `thrifty`, `balanced`, `fast`: money plus time. Money is poe.ninja prices (`functions/api/prices`) and a base price the player enters; time is assumed seconds per use and per base, at a set number of Divine Orbs an hour. Never drop the time part: with money alone, routes throw away bases by the ten thousand (`tests/balanced-routes.test.ts`, `bench/cost-balance`).

## Commands

```bash
npm run dev          # Vite dev server
npm run typecheck    # fast; strict, with noUnusedLocals/noUnusedParameters
npm test             # full suite, ~45 s (50k-trial Monte Carlo backtests)
npm run build        # typecheck + vite build
npm run check:loading  # after a build: the loading screen does not flash, the canvas opens in place (needs Chrome, ~40 s)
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
5. `solver/routeMap.ts` `extractRouteMap`: policy → the steps, situations and outcomes the UI renders. `solver/solveRoute.ts` (`solvePolicy`, `routeOf`) runs steps 4 and 5 for the goal's mode; use it instead of wiring the cost functions again.
6. `solver/refine.ts` `refineSteps`: after the route is on screen, measures the same policy on concrete items until the count is within 0.1% (99% interval), or 60 s pass.

`App.tsx` starts a new worker for each change and terminates the old one. The exception is a change of mode or price: a worker that is done stays for 60 s and gets `RESOLVE`, which solves the same graph again from its last policy. The worker posts `SOLVED` (for a draft with `improving`, followed by a second `SOLVED` or `DRAFT_KEPT`), then one or two `REFINED`, and is idle at `done`. The page's 30 s limit (90 s from a Rare start) only applies until the first route; after that nothing may turn it into an error. A better route never replaces one the player is following: it waits in `solved.better`. The 0.1% is against our own rules and weights: it does not make the weights exact or prove the route optimal, so never word it that way. The worker also returns a `PolicyGraphModel` (`policyGraphExtractor.ts`) and handles `RUN_MC`; the current UI uses neither, but tests cover the extractor and the Monte Carlo code.

## Rules and state model

- `LevelCState` (`data/types.ts`) is a lossy abstraction of an item: a bitmask of held targets plus counts of low/high junk. `blk`, `fracId` and `desSlot` use numeric codes documented on the type; abyss junk codes go through `desJunkCode`/`desJunkOf`.
- Merging items that behave differently makes routes loop forever. This has happened with junk that shares a target's mod group, fractured junk and abyss junk. The "never get stuck" tests in `route-map.test.ts` guard it; add a case there for any similar bug.
- A Rare start (`goal.rareStart`) names the item's own junk: `known` is a bitmask over `ctx.known`, `kfrac` the locked one. The rest is forgotten once `FORGET_AFTER` pieces are gone. Over the state cap, `solveStaged` retries with 1 and then 0; a draft uses 0.
- An item whose locked junk rules the goal out (`isDeadItem`) can only be replaced, so `mergeDeadItem` gives all of them one state per kind of lock and rarity. `monteCarlo.ts` has its own version (`deadKindOf`).
- Junk is split into low and high (`trackLow`) only while Omen of Whittling can be used, because it multiplies the states.
- Without a replacement base (`canRestart` false: the bases in `RARE_ONLY_BASES`, or a kept Genesis Tree or Otherworldly target) the graph drops every action that could ruin the item.
- A new `LevelCState` field or code must also reach `stateKeyC`, and `packC`/`encodeFrac` in `monteCarlo.ts`, which have fixed ranges per field.
- `monteCarlo.ts` deliberately reimplements the rules on concrete mods to check the solver. Change both when a rule changes, and don't make it share transition code. If the gap grows, find the modelling error rather than loosening the test tolerance.
- In cost mode `sol.V` is what the solver minimizes (money and time). Show the player `costV` (money) and `stepV` (actions), never `V`. The Monte Carlo checks each of those two on its own.
- Transition probabilities must sum to 1; `normalizeTransitions` throws otherwise.

Action names are strings: `CHAOS`, `CHAOS_PERFECT` (orb tier suffix), `ESSENCE_REGAL:2` (target index). Adding one means updating:

- `enumerateActionsC` in `transitionEngine.ts`
- `STEP_IDS`, and `STATIC_ACTIONS` or `describeAction`, in `mechanicsRegistry.ts` (and `TIERED_ACTION_BASES` if tiered)
- `ACTION_CODES` and the simulation in `monteCarlo.ts`
- `actionMaterials` in `routeMap.ts`, and `steps` in both `i18n` catalogs

## Data

- `public/data/poe2-weapons.json` is generated and committed. Never edit it by hand; change `scripts/sync-repoe-weapons.mjs`.
- The sync script prefers a hard-coded local RePoE cache (`PROTO_CACHE_DIR`) over the network when it exists, so a re-sync can silently reuse old game data. Check the `Source:` line it prints.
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
- `/` is the Chinese page and `/en/` the English one (`en/index.html`); keep their meta tags in step. The FAQ (`src/faq.tsx`, `ui/faq.tsx`) has its own pair, `/faq/` and `/en/faq/`, whose HTML comes with that of `/items/` from `src/pages/{zh,en}.html` (the `index.html` files are stubs); update its text when a feature it calls missing is added. `i18n/locale.ts` picks the language: saved choice, then `/en/`, then the browser. Copied links always use `/`, so they open in the recipient's language.
- `ui/itemText.ts` never guesses about a Rare start: a line it cannot read, or whose header disagrees, goes to `unread` and blocks solving until the player picks the modifier or dismisses the line. Items from before 1.0 often have such lines.
- "Copy link" sends the plan fragment to `functions/s/` (Pages Functions + D1), which stores it under a short code and redirects `/s/<code>` to `/#<plan>`. It copies the full link when that fails, as it does under `npm run dev`. A new `planToHash` parameter must be added to `PLAN` in `functions/s/index.ts`, or every plan that uses it falls back and cannot be shared in a build.
- `/items/` and `/en/items/` (`src/items.tsx`, `ui/items.tsx`) are the item library. Saved items live in `localStorage` (`ui/library.ts`); only sharing a set sends them to `functions/api/sets.ts`, always as a whole. The key in the browser is the only proof of ownership, and the public code is derived from it. Only `visibility = 'all'` may ever be searched; short links in `links` never are. `tests/library.test.ts` guards both on a real SQLite database (`tests/d1.ts`).
- The server trusts only the plan: class and search text come from `openPlan` (`ui/gear.ts`), and names go through `cleanName`. Shared plans outlive data syncs, so each keeps a `stamp` of what its modifiers said; `staleness` marks an item whose plan or stamp no longer matches. Changing how `planToHash` writes a plan or what the stamp covers marks every saved item as changed.
- `functions/schema.sql` runs again on a live database, so it may only add things, with `IF NOT EXISTS`.
- Loading, error and 404 screens share `ui/blueprint.svg` and `styles/status.css`. `vite.config.ts` inlines both into every page, because they must work when nothing under `/assets/` loads. The `#boot` markup in the HTML files must match `ui/status.tsx`; `bootGuard.js` fills in its texts. The loading state stays hidden for its first 400 ms, so that a fast load never flashes it; error states show at once. Run `npm run check:loading` after changing any of this.
- Route text uses `[currency] {modifier} !warning!` markup, parsed in `ui/nodes.tsx`.
- `ui/canvas.ts` draws wires from the DOM shape `.row > .n-wrap > .n` and `.row > .kids`; keep that structure. The first camera placement runs in a layout effect without the glide; later or animated, the page visibly jumps in from the left (`npm run check:loading`). At 760px and below the same DOM becomes a plain scrolling outline.
- Icons load from the RePoE and poe2db CDNs via `data/assets.ts`.
