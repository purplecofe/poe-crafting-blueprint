# Contributing to PoE Crafting Blueprint (流亡藍圖)

Thank you for considering contributing! This guide covers the essentials for working on the project.

## Local Setup

Requires **Node.js 22+** (see `.node-version`).

```bash
npm install
npm run dev
```

## Verification Commands

```bash
npm run typecheck                             # Strict TypeScript check
npx vitest run tests/data-and-rules.test.ts   # Fast rule unit tests (< 1s)
npm test                                      # Full suite incl. 50k-trial MC backtests (~45s)
npm run build                                 # Typecheck + Vite production build
```

## Key Conventions

- **Languages**:
  - The UI is in **Traditional Chinese** (Taiwan-server terminology) and **English** (English client terminology). Add every message to both `src/i18n/zh.ts` and `src/i18n/en.ts`; the typecheck fails if one is missing.
  - Code, comments, and commit messages are in **English**.
- **Generated Data**:
  - Never edit `public/data/poe2-weapons.json` by hand. Update `scripts/sync-repoe-weapons.mjs` and run `npm run sync-data`.
- **Crafting Rules & Solver Integrity**:
  - Verify PoE2 mechanics against [poe2db.tw](https://poe2db.tw/tw/) rather than PoE1 memory.
  - `src/solver/monteCarlo.ts` deliberately reimplements the crafting rules on concrete modifiers to cross-check the MDP solver. When changing a crafting rule, update both the solver transition model and `monteCarlo.ts`, and do not loosen backtest tolerances to hide modelling gaps.
  - Adding a new `LevelCState` field or code must also update `stateKeyC` and `packC`/`encodeFrac` in `src/solver/monteCarlo.ts`.
  - If you fix a state-merging loop or stuck route, add a regression test in `tests/route-map.test.ts`.

## Pull Requests

1. Fork the repository and create a branch from `master`.
2. Keep changes focused and run `npm run typecheck`, `npm test`, and `npm run build` before opening a PR.
3. Fill out the PR checklist and describe any rule or UI changes clearly.
