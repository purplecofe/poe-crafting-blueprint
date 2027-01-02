# Solve and route views

Once a valid base and at least one target affix are selected, a Web Worker solves the crafting MDP, optionally refines the estimate via Monte Carlo simulation, and renders the shopping list, worthwhile half-made starts, connector wires, and two switchable route views (`依做法` and `一步一步`).

## Sub-features

- `solve-trigger` sets `正在算做法` synchronously in `#hero .want p[role="status"]:not(.ok):not(.refined)` and `#top .item small`, marking existing `.shop` / `.kids.route` as `.stale` during the 250 ms debounce and solve.
- `solve-complete` displays expected cost and base counts in cost mode (`平均花費 *...*，用掉 *...*`) or uses and base counts in steps mode (`平均 *...* 手做成，用掉 *...*`).
- `solve-draft-and-refine` shows a quick draft without `削切之兆` when building exceeds the time threshold (`improving` → `改看更準的做法`), and updates `#hero .want p.refined[role="status"]` from `正在用模擬校正…` to `±<pct>%`.
- `solve-shopping-and-starts` renders `.shop` (`平均備料`, base/currency counts `>= 0.05`, `預估總花費` in cost mode, disclaimer) and `.starts` (`從半成品開始`, rarity groups, `再看 <N> 種`, click-to-start-with).
- `solve-route-views` toggles `.route-view` between `依做法` (`.kids.route [id^="step-"]`, `從這裡開始`, `.rare` / `少數情況才用`, situation pagination via `button.n.more`, outcome folding `> 8` via `.more-filters`) and `一步一步` (`.path > .situation` numbered steps).
- `solve-error` renders `.bad` errors inside `#hero .want p[role="status"]:not(.ok):not(.refined)` (clearing `.shop` and `.kids.route` and showing `算不出做法` in `#top .item small`) for `unreachable`, `tooManyStates` (150,000 cap), `solveTimedOut` (30 s / 90 s), or `workerCrashed`.

## How to get to it (user POV)

- Complete base + at least 1 target affix selection; solving starts automatically.
- Switch views using `.route-view` (`依做法` / `一步一步`) above the route.
- Pan/zoom using `看全圖`, `縮小`, `放大`, or step jump buttons (`button.s`) in `nav#bar[aria-label="移動畫面"]`.

## Driving it with verify-app.mjs

Preconditions:

- `verify-app.mjs start --run-id <id> --prices fixture --locale zh` succeeded and `doctor` exited `0`.
- A base and 1–2 common affixes are selected (for example `武器` → `弓` → first base → 1 prefix + 1 suffix).

- **Wait for solve.** Run `node .agents/skills/verify-poe-crafting-blueprint/scripts/verify-app.mjs wait --solved --run-id <id>`. Confirm `snapshot` reports `hero.solverError: false`, `hero.solverStatus` matching `平均花費` (or `平均 ... 手做成` in `steps` mode), and `#top .item` shows the average summary.
- **Wait for Monte Carlo refinement (optional).** Run `wait --refined --timeout 65000 --run-id <id>` and confirm `hero.refinedStatus` contains `次模擬校正` and `±`.
- **Inspect shopping list & starts.** In `snapshot`, confirm `shop.title` is `平均備料`, `shop.rows.length >= 2`, `shop.total` starts with `預估總花費` (cost mode), and `shop.disclaimer` is present. If `starts` is rendered, verify `starts.title` is `從半成品開始` (and click `再看` if more than 4 exist per rarity).
- **Inspect `依做法` steps, folding, and wires.** Confirm `route.stepCount >= 1`, first step includes `從這裡開始`, and `route.wirePathLength > 0` on desktop (`> 760px`). If `button.n.more` (`再看 <N> 種情況`) or `.more-filters` (`展開全部 <N> 種`) appears, click it and verify hidden items expand.
- **Switch to `一步一步`.** Run `click --role button --name "一步一步" --within ".route-view" --run-id <id>`. Confirm `route.pathStepCount >= 1`, `route.stepCount === 0`, and `storage --get poe2_route_view_v1` returns `"path"`. Switch back to `依做法` when done.
- **Test bottom nav.** Click `看全圖` and a `#bar button.s` jump button; confirm no errors.
- **Test unreachable error (smoke).** Open `做法`, turn off all currency groups needed from a white base (`基礎通貨` `全關` and `精髓` `全關` etc.), run `wait --solved --run-id <id>`, confirm `hero.solverError: true`, `hero.solverStatus` contains `做不出來`, `shop` is `null`, and `#top .item` reads `算不出做法`.
- **Proof.** Capture `snapshot --out artifacts/verify-<id>/solved-steps.json`, `screenshot --out artifacts/verify-<id>/solved-steps.png`, `screenshot --out artifacts/verify-<id>/solved-path.png`, and `console --run-id <id>` showing zero same-origin errors.

## Gotchas

- Three separate `role="status"` elements can exist inside `#hero .want`: solver status (`p[role="status"]:not(.ok):not(.refined)`), refinement (`p.refined[role="status"]`), and paste (`p[role="status"].ok`). Always scope selectors cleanly.
- `poe2_route_view_v1` persists in `localStorage` across reloads and is never encoded in URL hashes.
- The state cap is `150,000` (`狀態數超過上限 (150000)`). Normal solves time out at `30 s`; Rare starts and spare-candidate goals get `90 s`.
- On desktop, `#wire` is `1px × 1px` with `overflow: visible`; check `route.wirePathLength > 0` in `snapshot` rather than element bounding-box size. At `<= 760px`, `#wire` is cleared.
- On viewports `<= 1700px`, `#bar .s span` labels hide (icon-only buttons with `aria-label` and `title`).
