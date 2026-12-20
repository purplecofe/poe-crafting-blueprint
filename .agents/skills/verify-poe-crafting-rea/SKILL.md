---
name: verify-poe-crafting-rea
description: "Drive and verify the PoE2 Crafting Route Planner web UI (React 19 + Vite, Traditional Chinese and English UI) end to end: build/serve on an isolated port, verify readiness, exercise weapon/base/affix/limit selection and follow-along mode in a real browser, capture durable screenshot evidence, and tear down cleanly. Use when verifying UI changes, route-map rendering, worker solving UX, or before shipping frontend changes in poe-crafting-rea."
---

# Verify PoE2 Crafting Route Planner

Use this skill to drive the real built app in a browser the way a player uses it.

The UI has two languages. The recipes quote the Traditional Chinese copy, so set the language first: an English browser opens `/` in English. Click `中文` in the top bar, or run `localStorage.setItem('locale', 'zh')` and reload. English wording for every message is in `src/i18n/en.ts`.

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
3. In the browser, `#hero h1` renders `想做哪件裝備？` (which proves `fetch('/data/poe2-weapons.json')` succeeded and `parseWeaponDataset` mounted `<Planner>`).

For quick dev iteration you may swap `vite preview` for `npx.cmd vite --host 127.0.0.1 --port 4173 --strictPort`, but proof runs should verify `npm.cmd run build` + `vite preview`.

### Isolation

This app is client-only with no database, auth, or shared backend state. Two verification instances can run side by side as long as each uses a distinct `--port` and writes its PID/evidence to a distinct subdirectory under `artifacts/verify-<run-id>/`. Never drive a server instance you did not start.

## Doctor

Run this read-only check before driving the app or whenever something looks off:

```powershell
$pidFile = "artifacts/verify-server.pid"
if (Test-Path $pidFile) {
  $srvPid = Get-Content $pidFile
  Get-Process -Id $srvPid -ErrorAction SilentlyContinue | Select-Object Id, ProcessName, StartTime
}
Invoke-WebRequest -Uri "http://127.0.0.1:4173/" -UseBasicParsing | Select-Object StatusCode
(Invoke-WebRequest -Uri "http://127.0.0.1:4173/data/poe2-weapons.json" -UseBasicParsing).StatusCode
```

Require both HTTP `200` responses and a live PID matching the one you started. If the browser shows a `role="alert"` element containing `裝備資料載入失敗`, stop and check `public/data/poe2-weapons.json` and `dist/data/poe2-weapons.json`.

## Drive

Drive the UI with a real browser (Antigravity `browser` subagent or Chrome DevTools MCP). Prefer accessible roles/names and stable IDs from `src/App.tsx`:

- **Weapon class tile:** `button` with text starting `武器` (`aria-expanded`). Opens `.panel.classes` containing buttons with `aria-pressed` (e.g. `雙手劍`, `弓`).
- **Base tile:** `button` with text starting `底子` (`disabled` until a class is chosen). Opens `.panel.bases` with base cards and optional `看全部 <N> 把` toggle button.
- **Prefix / Suffix tiles:** `button` with text starting `前綴` or `後綴` (`disabled` until a base is chosen). Opens the affix picker panel.
- **Limits tile:** `button` with text starting `做法` (`aria-expanded`). Opens `.panel.limits` with mechanism toggle buttons (`精髓`, `預兆`, `破裂石`, `深淵揭示`, `aria-pressed`), orb tier chips (`一般`, `高階`, `完美`, `aria-pressed`), and `input[type="range"]` labeled `物品等級`.
- **Language switch:** `button.lang` in the top bar, labelled in the other language (`English` or `中文`). See [`features/switch-language.md`](features/switch-language.md).
- **Hero & status:** `#hero` displays the weapon name (`h1`), selected affixes, and `role="status"` (`正在算做法` → `平均 <X> 手做成，用掉 <Y> 把白底`, or an error message).
- **Shopping list:** `.shop` displays `平均備料` with base count and currency counts.
- **Route steps:** `.kids.route` renders each step (`#step-<id>`).
- **Bottom nav (`nav[aria-label="移動畫面"]`):** `選裝備`, `看全圖`, `縮小`, `放大`, `跟著做`, step jump buttons, and while following along: `已做 <N> 手`, `上一步`, `結束跟做`.

Follow the recipes in [`features/README.md`](features/README.md) for concrete user journeys.

## Evidence

Store all proof artifacts under `artifacts/verify-<run-id>/` (create it per run; never delete it in cleanup).

Proof standards:
- Exercise the real user path (click weapon class → base → affix → wait for Web Worker solve). Do not mock the worker or inject state.
- Capture **both** the action outcome and the resulting state: at least one screenshot of the solved route (showing `#hero`, `.shop`, and `.kids.route`) plus text/DOM confirmation of `role="status"` and zero console/page errors.
- Record which feature ID and entry point from `features/` were verified.
- Note that icons load from external RePoE/poe2db CDNs (`src/data/assets.ts`); a broken external icon CDN is distinct from an app failure—record it accurately if observed.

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
