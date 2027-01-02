---
name: verify-poe-crafting-blueprint
description: "Drive and verify the PoE2 Crafting Route Planner (poe-crafting-blueprint) web UI end to end across Traditional Chinese and English: build and launch an isolated static server + headless Chrome CDP session with fixture/live/error /api/prices modes, run read-only doctor checks, exercise item/base/affix/pool/candidate/rune selection, cost modes, Magic and Rare starts, Web Worker MDP solving, route views, follow-along, paste/share/undo, limits, and FAQ, capture durable evidence, and tear down cleanly."
---

# Verify PoE2 Crafting Route Planner

Drive the built `poe-crafting-blueprint` web app in headless Chrome over CDP using Node.js 22+ built-ins only (no Playwright or extra npm packages). Every command runs via `.agents/skills/verify-poe-crafting-blueprint/scripts/verify-app.mjs`.

## Surfaces

- **Primary surface (web UI):** static React 19 + Vite multi-page app served from `dist/`:
  - `/` (Traditional Chinese planner) and `/en/` (English planner)
  - `/faq/` and `/en/faq/` (standalone Help & FAQ pages)
  - `404.html` (HTTP `404` missing-page screen with `data-state="missing"`)
- **Secondary surfaces (not driven by `verify-app.mjs` unless noted):**
  - `functions/api/prices.ts`: Cloudflare Pages Function proxying poe.ninja exchange data. The harness mounts `/api/prices` at this boundary with `fixture` (default), `live`, or `error` modes.
  - `functions/s/`: Cloudflare Pages D1 short-link endpoints. Intentionally unmounted in local verification so `POST /s` returns HTTP `404` and exercises the app's full-link copy fallback.
  - `npm run check:loading`: separate Chrome trace check verifying the loading screen does not flash and the canvas opens in place (`scripts/check-loading.mjs`).
  - `npm run sync-data`: live RePoE/poe2db dataset generator (`scripts/sync-repoe-weapons.mjs`).

## Launch

Build (when needed) and launch an isolated server + headless Chrome tab. `--run-id` defaults to `VERIFY_RUN_ID` or `default`; `--port 0` binds an ephemeral loopback port; `--prices fixture` serves `fixtures/prices.json` at `/api/prices`; `--locale zh` sets `localStorage.locale = 'zh'` once so macOS/English Chrome renders Traditional Chinese deterministically.

```bash
npm run build
node .agents/skills/verify-poe-crafting-blueprint/scripts/verify-app.mjs start \
  --run-id my-run \
  --prices fixture \
  --locale zh \
  --viewport 1440x900
```

Options:
- `--build`: run `npm run build` before starting (also runs automatically if `dist/index.html` is missing).
- `--port <N>`: bind a specific loopback port instead of ephemeral `0` (fails fast if already in use).
- `--dist <dir>`: serve an alternate build output folder (default `dist`).
- `--prices fixture|live|error`: control `/api/prices` (`fixture` serves `fixtures/prices.json` with a fresh `updatedAt`; `live` proxies poe.ninja with a 15-minute cache; `error` returns HTTP `502 { "error": "priceFetchFailed" }`).
- `--locale zh|en|fresh`: `zh` or `en` writes `localStorage.locale` once and navigates to `/` or `/en/`; `fresh` leaves `localStorage` empty to test default locale detection.
- `--viewport <WxH>`: exact viewport via CDP `Emulation.setDeviceMetricsOverride` (default `1440x900`).

Readiness means **usable**, not just listening: `start` waits for `/__verify/health`, verifies HTTP `200` on `/`, `/en/`, `/data/poe2-weapons.json`, `/faq/`, and `/en/faq/`, waits until `#boot` is removed from the DOM, and waits until `#hero h1` is non-empty (`想做哪件裝備？` in Chinese or `What do you want to craft?` in English).

### Isolation

Two verification runs can execute concurrently using distinct `--run-id` values: each gets an ephemeral port, a unique disposable Chrome `--user-data-dir` under `os.tmpdir()`, and its own `artifacts/verify-<run-id>/.runtime/` directory. `start` refuses to launch if `.runtime/state.json` already points to a live process for the same `--run-id`. Never drive an instance you did not start.

## Doctor

Run this strictly read-only check before driving or whenever anything looks off:

```bash
node .agents/skills/verify-poe-crafting-blueprint/scripts/verify-app.mjs doctor --run-id my-run
```

`doctor` exits `0` only when every check passes:
1. Both `serverPid` and `chromePid` from `.runtime/state.json` are alive.
2. `GET /__verify/health` confirms `runId` and `pid` match this run's owned server.
3. On-disk `dist/` hash matches the `buildHash` recorded when the server started (flags stale builds).
4. `/`, `/en/`, `/faq/`, `/en/faq/` return HTTP `200`; `/data/poe2-weapons.json` returns valid JSON with non-empty `bases`; `/__not_found__` returns HTTP `404` with `data-state="missing"`.
5. `/api/prices` matches the active mode (`200` + valid `PriceSnapshot` for `fixture`/`live`, `502` for `error`).
6. The live tab has an `h1` (`#hero h1` or `#faq h1`), no `[role="alert"]`, no `.status[data-state="failed"]`, and zero same-origin console errors, page exceptions, or HTTP `>= 400` responses (external CDN counts are reported separately).

## Drive

Prefer accessible roles, Traditional Chinese (or English) names, `aria-expanded` / `aria-pressed`, and stable IDs from `src/App.tsx`:

- **Choice column (`.kids.choices`):**
  - Category/Class tile (`武器`, `防具`, `副手`, `飾品`, `珠寶`; opens `.panel.classes` with `role="tablist"[aria-label="裝備大類"]`).
  - Base tile (`底子`; opens `.panel.bases` with `.basecard`, armour `role="tablist"[aria-label="防禦類型"]`, and `看全部 <N> <量詞>`).
  - Prefix / Suffix tiles (`前綴`, `後綴`; open `.panel.affixes` with source chips `一般`/`完美精髓`/`深淵`/`鮮血標記`, `input[type="search"][aria-label="找前綴"]`, `.n.picked` with `最低接受階級`, pool controls `需要條數`/`含混沌抗`, and `.n.need` `成品要幾條前綴`/`後綴`).
  - Limits tile (`做法`; opens `.panel.limits` with 6 `.lim-sec` sections / 46 `.cur-chip` toggles, `.lim-all`, `通貨最高用到`, and `物品等級` range slider `1`–`86`).
  - Mode & prices tile (`平衡` default / `省錢` / `省時` / `最少手數`; opens `.panel.mode-panel` with `模式與價格`, `花費顯示單位`, `#base-price-input`, `select[aria-label="底材價格單位"]`, `更新市價`).
- **Hero (`#hero`):** `#hero h1`, `#hero header span`, `起手裝備` (`白裝或藍裝` / `藍裝` vs `黃裝`), `符文插槽` (`.rune-chip`), `這件現在有的詞` (`.held`, `.unread`, `.slot`, `.magic-picker`), desktop empty-state paste hint (`.weapon.none`), wanted list (`#hero .want ul`).
- **Critical `role="status"` scoping:** Multiple `role="status"` elements coexist. Always scope explicitly:
  - Main solver summary/busy/error: `#hero .want p[role="status"]:not(.ok):not(.refined)`
  - Monte Carlo refinement: `#hero .want p.refined[role="status"]`
  - Paste confirmation: `#hero .want p[role="status"].ok`
  - Copy toast: `#top p[role="status"]`
  - Follow-along progress: `#bar > span[role="status"]`
- **Shopping list, starts, and route:** `.shop` (`平均備料`, `預估總花費`), `.starts` (`從半成品開始`), `.route-view` (`依做法` / `一步一步`), `.kids.route [id^="step-"]` / `.path > .situation`, `#wire path`, and `a.data-ver`.
- **Top bar (`#top`) & bottom nav (`nav#bar[aria-label="移動畫面"]`):** `button.item`, `button.copy`, `button.lang`, `復原`, `重新開始`, `說明` (`#top-menu` popover at `<= 760px`); `選裝備`, `看全圖`, `aria-label="縮小"`, `aria-label="放大"`, `跟著做`, `回到最可能的走法`, `上一步`, `結束跟做`, `button.s`.

See [`features/README.md`](features/README.md) for the maintained feature map and step-by-step recipes.

## Evidence

Save proof artifacts directly inside `artifacts/verify-<run-id>/` (never inside `.runtime/`). Cleanup deletes `.runtime/` and the disposable Chrome profile, never the proof files.

Proof standards:
- Exercise the real user path through `verify-app.mjs` (clicks, fills, selects, paste, waiting on the real Web Worker). Never inject app state or bypass the worker.
- Capture **both** the action outcome and resulting state: JSON `snapshot --out ...`, PNG `screenshot --out ...`, and `console` output confirming zero same-origin errors/exceptions/HTTP `>= 400` responses (except intentional tests such as `POST /s` returning `404` or `--prices error` returning `502`).
- Verify side effects alongside visible UI: `location.hash`, `location.pathname`, `localStorage`/`sessionStorage`, and clipboard contents when testing links.
- Disclose verification boundaries honestly:
  - `--prices fixture` mocks only the `/api/prices` Pages Function boundary (`fixtures/prices.json`, 131 canonical materials + `Divine Orb`). Use `--prices live` when proving real poe.ninja parsing/network behavior.
  - `/s` is unmounted locally, so `POST /s` returning HTTP `404` proves the full-link fallback path, not D1 persistence.
  - Icons and Google Fonts load from external CDNs (`src/data/assets.ts`); record external HTTP/loading errors separately from app failures.
- Tag each artifact or report line with the feature ID and entry point exercised.

## Cleanup

Stop only the exact PIDs recorded in `artifacts/verify-<run-id>/.runtime/state.json` (SIGTERM then SIGKILL on POSIX; `taskkill /PID <pid> /T /F` on Windows — never kill by process name):

```bash
node .agents/skills/verify-poe-crafting-blueprint/scripts/verify-app.mjs stop --run-id my-run
```

`stop` shuts down Chrome and the HTTP server, removes the temp Chrome profile, deletes `artifacts/verify-<run-id>/.runtime/`, and leaves every proof file in `artifacts/verify-<run-id>/` intact. Run `stop` after failed iterations too so no ports or Chrome processes leak.

## Helpers

- **`.agents/skills/verify-poe-crafting-blueprint/scripts/verify-app.mjs`** (executable, Node 22+ built-ins only):
  - `start [--run-id id] [--port 0|N] [--dist dist] [--prices fixture|live|error] [--locale zh|en|fresh] [--viewport 1440x900] [--build]`
  - `doctor [--run-id id]`
  - `goto <path-or-url> [--wait-ready] [--run-id id]`, `reload`, `back`, `forward`, `viewport <WxH>`
  - `click (--selector css | [--role role] [--name text]) [--exact] [--within css] [--index n] [--run-id id]`
  - `fill (--selector css | [--role role] [--name text]) --value text [--within css] [--blur] [--run-id id]`
  - `select (--selector css | --name text) --value value-or-label [--within css] [--run-id id]`
  - `press --key Key [--run-id id]`
  - `paste (--text string | --file path) [--run-id id]`
  - `wait [--solved] [--refined] [--selector css] [--text substr] [--not-text substr] [--hash substr] [--pathname path] [--timeout ms] [--run-id id]`
  - `snapshot [--out file] [--run-id id]`
  - `screenshot --out path [--full] [--run-id id]`
  - `console [--clear] [--run-id id]`
  - `prices --mode fixture|live|error [--run-id id]`
  - `storage [--clear | --set k=v | --get k] [--session] [--run-id id]`
  - `clipboard [--run-id id]`
  - `eval --expr js [--run-id id]`
  - `stop [--run-id id]`
- **`.agents/skills/verify-poe-crafting-blueprint/fixtures/prices.json`**: Divine-denominated `PriceSnapshot` covering all 131 canonical consumable materials from `listPriceableMaterials(dataset.runes)` plus `Divine Orb` (`exalted: 400`, `chaos: 20`). Refresh it whenever `listPriceableMaterials` adds a currency or Warping Rune.
