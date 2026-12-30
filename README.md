# PoE Crafting Blueprint (流亡藍圖)

![PoE Blueprint](./public/og-image-en.jpg)

> **Language:** English | [繁體中文](./README.zh-TW.md)
> **Live Demo:** https://poeblueprint.com/en/

An interactive **Path of Exile 2** crafting route planner powered by an in-browser Markov Decision Process (MDP) solver. Pick an item base, item level, target modifiers, and allowed crafting methods — the app computes the optimal crafting policy and renders it as an interactive branching mind map with step-by-step odds and a material shopping list.

## Features

- **Full Item Coverage**: Supports Weapons, Armour (with defence archetype filters), Offhands, Accessories, and Jewels.
- **Tiered Currency & Mechanics**:
  - Core orbs (`Transmute`, `Augment`, `Regal`, `Exalt`, `Chaos`, `Annul`) across **Normal / Greater / Perfect** tiers
  - **Essences** (Lesser / Normal / Greater / Perfect)
  - **Omens**
  - **Fracturing Orbs**
  - **Abyssal Desecration** (Jawbone, Rib, Collarbone, Cranium)
- **Interactive Route Mind Map**: Visualizes every crafting state, branching outcome, hit probability, expected steps, and an aggregated currency shopping list. Automatically adapts to a scrolling outline on mobile viewports (`<= 760px`).
- **Follow-Along Mode**: Click through outcomes as you craft in-game to track your current state along the optimal policy.
- **Shareable Plan Links**: Encodes your base, item level, target affixes, and method limits in the URL hash for bookmarking. **Copy link** turns it into a short link, or copies the full link if the service is unavailable.
- **Saved Items and Builds**: Name an item, file it under a build, and keep it in your browser. A build can be shared as a whole, by link or with everyone; **Items** (`/items/`, `/en/items/`) searches the public ones by build, item, modifier or class. Items a game update has changed are marked before you open them.
- **Help and FAQ Page**: `/faq/` and `/en/faq/` explain the planner, its accuracy, and what is not supported yet.
- **Client-Side Solver**: Runs entirely in the browser via a Web Worker — no accounts or API keys required. Server code only handles short links and the builds players choose to share.

## How It Works

When you change any parameter, a dedicated Web Worker (`src/solver/solver.worker.ts`) runs the solving pipeline:

1. **Modifier Pool Resolution** (`src/data/loader.ts`): Combines the RePoE dataset (`public/data/poe2-weapons.json`), item base, item level, and weight overlay into rollable modifiers.
2. **Goal & Roll Context** (`src/rules/transitionEngine.ts`): Computes target masks, group blockers, and per-action transition distributions.
3. **MDP Graph Construction** (`src/solver/mdpGraph.ts`): Expands reachable abstract item states via BFS (capped at 150,000 states).
4. **Policy Optimization** (`src/solver/howardSolver.ts`): Solves for the minimum expected action count, or cost, using Howard policy iteration and proves the result is within 0.1% of the best possible.
5. **Route Extraction** (`src/solver/routeMap.ts`): Converts the optimal policy into steps, situations, outcomes, and material counts, which the UI words in the chosen language (`src/i18n/`).

Solver accuracy is cross-checked by an independent 50,000-trial Monte Carlo simulator (`src/solver/monteCarlo.ts`) operating on concrete item modifiers.

## Notes & Limitations

- **Optimization Objective**: *Fewest uses* minimizes the **expected number of crafting actions (currency uses)** and needs no prices. *Thrifty*, *Balanced* and *Fast* minimize money plus the player's time, with currency prices from poe.ninja and a base price the player enters. Time per use and per base is an assumption, not a measurement (`src/data/effort.ts`).
- **Estimated Weights**: RePoE only exposes binary (`0`/`1`) spawn eligibility. Relative modifier weights are **community estimates** (`src/data/weightOverlay.ts`), so all displayed probabilities and expected counts are for reference only.
- **UI Languages**: English and Traditional Chinese (Taiwan-server terminology). The first visit follows your browser language; the button in the top bar switches without losing your plan or follow-along progress.

## Local Development

Requires **Node.js 22+** (see `.node-version`).

```bash
# Install dependencies
npm install

# Start Vite dev server
npm run dev

# Type-check (strict TypeScript)
npm run typecheck

# Run test suite (includes 50k-trial Monte Carlo backtests, ~45s)
npm test

# Production build (typecheck + Vite build -> dist/)
npm run build
```

### Updating Game Data

`public/data/poe2-weapons.json` is generated from RePoE data and committed to the repository. To regenerate it:

```bash
npm run sync-data
```

## Deployment

The app is a static SPA for **Cloudflare Pages** (or any static host, without short links and shared builds):

- **Build command**: `npm run build`
- **Build output directory**: `dist`
- **Node version**: `22` (configured in `.node-version`)
- **Headers & caching**: configured in `public/_headers`
- **Short links and shared builds** (optional; without them, **Copy link** copies the full link and items can only be saved in the browser): `functions/` runs as Pages Functions with a D1 database.
  1. `npx wrangler d1 create poe-short-links`
  2. `npx wrangler d1 execute poe-short-links --remote --file functions/schema.sql`. Run it again before deploying a version that changes the file; it only adds what is missing and leaves existing links alone.
  3. In the Pages project, add a D1 binding named `LINKS` under **Settings > Bindings**, then redeploy.
  4. On your own domain, add a WAF rate limiting rule for `http.request.uri.path in {"/s" "/s/" "/api/sets" "/api/sets/"}`, for example 20 requests per 10 seconds per IP, so that nobody can use up the daily D1 quota, which short links and shared builds use together. The Free plan has one such rule, so edit the existing one if it only covers `/s`. Searching sends up to 3 requests a second while someone types. `*.pages.dev` addresses have no such rule, so they create no short links and share nothing.
  5. To take down a shared build, find the code after `?s=` in the reported link and run the following. Its owner cannot publish it again under that link.

     ```bash
     npx wrangler d1 execute poe-short-links --remote --command "DELETE FROM items WHERE set_id = (SELECT id FROM sets WHERE code = '<code>'); UPDATE sets SET visibility = 'removed', name = '', search = '' WHERE code = '<code>';"
     ```

GitHub Actions (`.github/workflows/ci.yml`) runs `typecheck`, `test`, and `build` automatically on pushes and pull requests.

## Tech Stack

- **Frontend**: React 19, TypeScript 5.7, Vite 6
- **Solver**: Custom TypeScript MDP engine running in an ES Web Worker
- **Testing**: Vitest + independent Monte Carlo verification
- **Data & Assets**: RePoE PoE2 data & poe2db.tw references

## License

This project's source code is licensed under the [GNU General Public License v3.0](./LICENSE).

*Path of Exile 2*, its game data, icons, and related trademarks are the property of Grinding Gear Games. This project is a fan-made tool and is not affiliated with or endorsed by Grinding Gear Games.
