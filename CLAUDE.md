# PoE2 Crafting Route Planner

Client-only React 19 + Vite app. The player picks a Path of Exile 2 weapon base, item level, target affixes and allowed methods; a web worker solves the crafting process as an MDP and the UI draws the optimal policy as a mind map (steps, odds, shopping list).

The objective is the expected number of **actions** (currency uses), not market cost. There is no price data.

## Commands

```bash
npm run dev          # Vite dev server
npm run typecheck    # fast; strict, with noUnusedLocals/noUnusedParameters
npm test             # full suite, ~45 s (50k-trial Monte Carlo backtests)
npm run build        # typecheck + vite build
npm run sync-data    # regenerate public/data/poe2-weapons.json (network)

npx vitest run tests/data-and-rules.test.ts            # rules only, under a second
npx vitest run tests/solver-and-mc.test.ts -t phys_bow_4
```

Set `ROUTE_DUMP=1` when running `tests/route-map.test.ts` to print the generated routes. There is no linter or formatter.

## Pipeline

`App.tsx` posts a `SOLVE` message to `solver/solver.worker.ts`, which runs:

1. `data/loader.ts` `resolveWeaponPool`: dataset + base + ilvl + weight overlay → rollable mods.
2. `rules/transitionEngine.ts` `resolveGoalContext`: targets, blockers, roll distributions.
3. `solver/mdpGraph.ts` `buildMdpGraph`: BFS over `enumerateActionsC`, capped at 120,000 states.
4. `solver/howardSolver.ts` `solveMdp`: policy iteration, falling back to value iteration.
5. `solver/routeMap.ts` `extractRouteMap`: policy → the steps, situations and outcomes the UI renders.

`App.tsx` starts a new worker for each change and terminates the old one. The worker also returns a `PolicyGraphModel` (`policyGraphExtractor.ts`) and handles `RUN_MC`; the current UI uses neither, but tests cover the extractor and the Monte Carlo code.

## Rules and state model

- `LevelCState` (`data/types.ts`) is a lossy abstraction of an item: a bitmask of held targets plus counts of low/high junk. `blk`, `fracId` and `desSlot` use numeric codes documented on the type; abyss junk codes go through `desJunkCode`/`desJunkOf`.
- Merging items that behave differently makes routes loop forever. This has happened with junk that shares a target's mod group, fractured junk and abyss junk. The "never get stuck" tests in `route-map.test.ts` guard it; add a case there for any similar bug.
- A new `LevelCState` field or code must also reach `stateKeyC`, and `packC`/`encodeFrac` in `monteCarlo.ts`, which have fixed ranges per field.
- `monteCarlo.ts` deliberately reimplements the rules on concrete mods to check the solver. Change both when a rule changes, and don't make it share transition code. If the gap grows, find the modelling error rather than loosening the test tolerance.
- Transition probabilities must sum to 1; `normalizeTransitions` throws otherwise.

Action names are strings: `CHAOS`, `CHAOS_PERFECT` (orb tier suffix), `ESSENCE_REGAL:2` (target index). Adding one means updating:

- `enumerateActionsC` in `transitionEngine.ts`
- `STATIC_ACTIONS` or `describeAction` in `mechanicsRegistry.ts` (and `TIERED_ACTION_BASES` if tiered)
- `encodeActionCode` and the simulation in `monteCarlo.ts`
- `STEP_TEXT` and `actionMaterials` in `routeMap.ts`

## Data

- `public/data/poe2-weapons.json` is generated and committed. Never edit it by hand; change `scripts/sync-repoe-weapons.mjs`.
- The sync script prefers a hard-coded local RePoE cache (`PROTO_CACHE_DIR`) over the network when it exists, so a re-sync can silently reuse old game data. Check the `Source:` line it prints.
- RePoE only exposes 0/1 spawn weights. Real weights are **community estimates** in `data/weightOverlay.ts`; don't present the resulting odds as exact.
- `data/essences.ts` is hand-maintained from poe2db.tw. Lesser, normal and greater essences turn Magic items Rare; perfect ones replace a mod on Rare items and grant mods that never roll.
- Verify game mechanics against poe2db.tw instead of memory. PoE1 rules often differ.

## UI conventions

- All user-facing text, including thrown errors shown in the UI, is Traditional Chinese using Taiwan-server game terms. Code, comments and commit messages are English.
- Route text uses `[currency] {modifier} !warning!` markup, parsed in `ui/nodes.tsx`.
- `ui/canvas.ts` draws wires from the DOM shape `.row > .n-wrap > .n` and `.row > .kids`; keep that structure. At 760px and below the same DOM becomes a plain scrolling outline.
- Icons load from the RePoE and poe2db CDNs via `data/assets.ts`.
