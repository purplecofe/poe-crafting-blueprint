---
name: verify-poe-crafting-rea
description: "Drive and verify the PoE2 Crafting Route Planner web UI (React 19 + Vite, Traditional Chinese and English UI) end to end: build/serve on an isolated port, verify readiness, exercise item/base/affix/limit selection, Magic starts, item paste, Undo, FAQ, language switching, and follow-along mode in a real browser, capture durable screenshot evidence, and tear down cleanly. Use when verifying UI changes, route-map rendering, worker solving UX, or before shipping frontend changes in poe-crafting-rea."
---

# Verify PoE2 Crafting Route Planner

Use this skill to drive the real built app in a browser the way a player uses it.

The UI has two languages. The recipes quote the Traditional Chinese copy, so set the language first: an English browser opens `/` in English (`What do you want to craft?`, then rewrites the path to `/en/` after 300 ms). Click `中文` in the top bar, or run `localStorage.setItem('locale', 'zh')` and reload. English wording for every message is in `src/i18n/en.ts`.

## Launch

Build the production bundle and start an isolated `vite preview` server on a dedicated loopback port (`4173` by default; choose another free port if running concurrently):

```powershell
npm.cmd run build
$proc = Start-Process -FilePath "npx.cmd" -ArgumentList "vite","preview","--host","127.0.0.1","--port","4173","--strictPort" -PassThru -WindowStyle Hidden
$proc.Id | Set-Content -Path "artifacts/verify-server.pid"
```

> **Note for agent subshells:** Ephemeral Windows PowerShell tool calls tear down child processes when the command exits. In Antigravity, run `npx.cmd vite preview --host 127.0.0.1 --port 4173 --strictPort` with `IsDaemon: true` and stop that background task in Cleanup instead of using `Start-Process`.

Readiness means **usable**, not just that the port accepts TCP connections:
1. `http://127.0.0.1:4173/` returns HTTP `200`.
2. `http://127.0.0.1:4173/data/poe2-weapons.json` returns HTTP `200` and non-empty JSON.
3. In the browser, `#hero h1` renders `想做哪件裝備？` in Chinese (or `What do you want to craft?` when an English browser visits before `localStorage.locale` is set to `'zh'`), proving `fetch('/data/poe2-weapons.json')` succeeded and `parseWeaponDataset` mounted `<Planner>`.

For quick dev iteration you may swap `vite preview` for `npx.cmd vite --host 127.0.0.1 --port 4173 --strictPort`, but proof runs should verify `npm.cmd run build` + `vite preview`.

### Isolation

This app is client-only with no database, auth, or shared backend state (except the production `/s` short-link Pages Function, which is absent under `vite preview` and falls back cleanly to the full URL). Two verification instances can run side by side as long as each uses a distinct `--port` and writes its PID/evidence to a distinct subdirectory under `artifacts/verify-<run-id>/`. Never drive a server instance you did not start.

## Doctor

Run this read-only check before driving the app or whenever something looks off:

```powershell
$pidFile = "artifacts/verify-server.pid"
if (Test-Path $pidFile) {
  $srvPid = Get-Content $pidFile
  Get-Process -Id $srvPid -ErrorAction SilentlyContinue | Select-Object Id, ProcessName, StartTime
}
foreach ($u in @('http://127.0.0.1:4173/', 'http://127.0.0.1:4173/data/poe2-weapons.json', 'http://127.0.0.1:4173/faq/', 'http://127.0.0.1:4173/en/faq/')) {
  $r = Invoke-WebRequest -Uri $u -UseBasicParsing
  Write-Output "$u -> $($r.StatusCode) ($($r.RawContentLength) bytes)"
}
```

Require HTTP `200` responses and a live server matching the one you started. If the browser shows a `role="alert"` element containing `裝備資料載入失敗`, stop and check `public/data/poe2-weapons.json` and `dist/data/poe2-weapons.json`.

## Drive

Drive the UI with a real browser (Antigravity `browser` subagent or Chrome DevTools MCP). Prefer accessible roles/names, scoped status selectors, and stable IDs from `src/App.tsx`:

- **Item class tile:** `button` whose label follows the active macro category (`武器`, `防具`, `副手`, `飾品`, or `珠寶`; `aria-expanded`). Opens `.panel.classes` with `role="tablist"[aria-label="裝備大類"]` and class buttons with `aria-pressed` (e.g. `雙手劍`, `弓`, `胸甲`, `珠寶`).
- **Base tile:** `button` with text starting `底子` (`disabled` until a class is chosen). Opens `.panel.bases` with `basecard` buttons, `role="tablist"[aria-label="防禦類型"]` on armour classes, and optional `看全部 <N> <量詞>` (`把`/`件`/`個`/`面`/`條`/`枚`/`顆`) toggle button.
- **Prefix / Suffix tiles:** `button` with text starting `前綴` or `後綴` (`disabled` until a base is chosen). Opens `.panel.affixes` with source filter chips (`一般`, `完美精髓`, `深淵`, `鮮血標記`), search input (`input[type="search"]`), and picked cards (`.n.picked`) with `.tiers[role="group"][aria-label="最低接受階級"]` and `button.x` removal. Side caps come from `profile.rareLimits` (`3` on most gear, `2` on jewels, shifted on special rings/amulets).
- **Limits tile:** `button` with text starting `做法` (`aria-expanded`). Opens `.panel.limits` with 6 currency groups (`.lim-sec`: `基礎通貨`, `預兆`, `精髓`, `深淵揭示`, `熔爐標記`, `鮮血標記`; 48 `.cur-chip` toggles with `aria-pressed`, each group header showing `.lim-count` and `全關`/`全開`), plus `.limits-foot` (`通貨最高用到` chips `一般`/`高階`/`完美` and `input[type="range"]` labeled `物品等級`, `1`–`86`).
- **Top bar (`#top`):** `button.item` (desktop jump to `#hero`), `button.copy` (`複製連結`), `button.lang` (`English` or `中文`, always visible including on narrow screens), `復原` (when `canUndo`), `重新開始`, and `說明` (`/faq/` or `/en/faq/`). At `<= 760px`, secondary actions collapse into `#top-menu` (`button[popovertarget="top-menu"]`, `選單`). Copy notifications live in `#top p[role="status"]`.
- **Hero & status (`#hero`):** Displays the base name (`h1`), `這件現在有的詞` (`.magic-picker`, `.held`) when the item can start Magic, desktop empty-state `Ctrl+V` / `⌘V` `貼上裝備` prompt (`.weapon.none`), selected affixes, and solver status. **Scope status queries** to `#hero .want p[role="status"]:not(.ok)` (`正在算做法` → `平均 <X> 手做成，用掉 <Y> <量詞>白底`, Magic-start summaries, or `.bad` error text); `#hero .want p[role="status"].ok` is item-paste confirmation, `#top p[role="status"]` is the copy toast, and `#bar > span[role="status"]` is follow-along progress.
- **Shopping list & route steps:** `.shop` displays `平均備料` (including `起手藍裝 1` when starting from a kept Magic item), white base count when `>= 0.05`, and currency counts. `.kids.route` renders steps (`#step-<id>`), folding situations beyond 3 behind `button.n.more` and folding outcomes beyond 8 behind `.more-filters`. Bottom-right `a.data-ver` links to `/faq/#data` (or `/en/faq/#data`).
- **Bottom nav (`nav#bar[aria-label="移動畫面"]`):** `選裝備`, desktop-only `看全圖`, `aria-label="縮小"` (`−`), `aria-label="放大"` (`＋`), `跟著做`, step jump buttons (`button.s`, text hidden at `<= 1700px` and kept visible during follow-along), and while following along: `已做 <N> 手`, `上一步`, `結束跟做`.

Follow the recipes in [`features/README.md`](features/README.md) for concrete user journeys.

## Evidence

Store all proof artifacts under `artifacts/verify-<run-id>/` (create it per run; never delete it in cleanup).

Proof standards:
- Exercise the real user path (click category → class → base → affix → wait for Web Worker solve). Do not mock the worker or inject state.
- Capture **both** the action outcome and the resulting state: at least one screenshot of the solved route (showing `#hero`, `.shop`, and `.kids.route`) plus text/DOM confirmation of `#hero .want p[role="status"]:not(.ok)` and zero console/page errors.
- Record which feature ID and entry point from `features/` were verified.
- Note that icons load from external RePoE/poe2db CDNs (`src/data/assets.ts`); a broken external icon CDN is distinct from an app failure—record it accurately if observed.
- Under `vite preview`, `POST /s` returns HTTP `404` because Cloudflare Pages Functions / D1 are not running locally; the app should fall back to copying the full URL cleanly.

## Cleanup

Stop only the PID tree started by this verification run (`npx.cmd` launches a child `node` process, so `/T` stops that child without touching any other node process) and remove the PID scratch file. Never kill by process name (e.g. do not run `taskkill /IM node.exe`). Leave `artifacts/verify-<run-id>/` intact.

```powershell
$pidFile = "artifacts/verify-server.pid"
if (Test-Path $pidFile) {
  $srvPid = (Get-Content $pidFile).Trim()
  if ($srvPid) { taskkill /PID $srvPid /T /F 2>$null | Out-Null }
  Remove-Item $pidFile -Force -ErrorAction SilentlyContinue
}
```

Confirm after cleanup that the evidence files in `artifacts/verify-<run-id>/` still exist.

## Helpers

No external helper scripts are required; the PowerShell launch/doctor/cleanup commands above run directly on Windows PowerShell 5.1.
