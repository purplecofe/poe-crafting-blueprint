# Solve and read route

Once a base and at least one target affix are selected (and any starting Magic item has both sides filled with at least one unfulfilled target), a Web Worker solves the crafting MDP and renders the optimal route map, expected step/base counts, and average shopping list.

## Sub-features

- `solve-trigger` sets `正在算做法` synchronously in `#hero .want p[role="status"]:not(.ok)` and `#top .item small`, then spawns a Web Worker after a 250 ms debounce (terminating any prior worker).
- `solve-complete` displays the expected uses and base count using the class quantifier (`平均 <X> 手做成，用掉 <Y> <量詞>白底`), or the Magic-start summary variants (`solvedMagicOnly`, `solvedMagicNoWhite`, `solvedMagicWithWhite`, `solvedMagicDiscard`).
- `solve-shopping` renders `.shop` (`平均備料`) with `起手藍裝 1` (if kept), white base count (when `>= 0.05`), currency estimates `>= 0.05`, and the community-weights disclaimer.
- `solve-steps` renders the colour legend (`.center > .lg`), step nodes (`.kids.route [id^="step-"]`, first step marked `從這裡開始`, rare steps with `uses < 0.5` marked `.rare` / `少數情況才用`), situation pagination (`FIRST_SHOWN = 3`, `button.n.more` reveals +6), outcome folding (`> 8` outcomes → top 6 + `.more-filters`), and `#wire` SVG connector path on desktop.
- `solve-error` shows `.bad` errors inside `#hero .want p[role="status"]` (clearing `.shop` and `.kids.route` and showing `算不出做法` in `#top .item small`) for `tooManyStates` (150,000 cap), `solveTimedOut` (30 s cap), `unreachable`, or `workerCrashed`.

## How to get to it (user POV)

- Complete base + at least 1 affix selection; solving runs automatically.
- Use `看全圖` or step jump buttons (`button.s`) in `nav#bar[aria-label="移動畫面"]` to pan to the route.

## Driving it with browser

Preconditions:

- App is ready at `http://127.0.0.1:4173/` in Traditional Chinese.
- A base and 1–2 common affixes have been selected (see `select-weapon-and-affixes.md`).

- **Observe busy state.** Immediately after adding an affix, `#hero .want p[role="status"]:not(.ok)` shows `正在算做法` (and `.shop` / `.kids.route` gain `.stale` when recalculating an existing route).
- **Wait for completion.** Poll until `#hero .want p[role="status"]:not(.ok)` leaves `正在算做法` and contains `手做成` (for white-base weapons, `平均 <X> 手做成，用掉 <Y> 把白底`; non-weapon classes use `件`/`個`/`面`/`條`/`枚`/`顆`). Confirm `#top .item small` shows `平均 <X> 手` and has no `.bad` class.
- **Inspect shopping list.** Confirm `.shop h2` reads `平均備料`, lists `白底` (or `起手藍裝`) plus one or more currencies, and `.shop small` contains `機率用社群估算的權重計算`.
- **Inspect route and folding.** Confirm `.kids.route [id^="step-"]` has at least one step, the first step contains `從這裡開始`, and connector wires are visibly rendered on desktop. If `button.n.more` (`再看 <N> 種情況`) or `.more-filters` (`展開全部 <N> 種`) appears, click it to verify hidden situations/outcomes expand.
- **Verify navigation.** Click `看全圖` and a `#bar button.s` step jump button in `nav#bar[aria-label="移動畫面"]`.
- **Verify error state (optional smoke).** In `做法`, turn off all currency groups needed to reach the target from a white base; confirm `#hero .want p[role="status"].bad` contains `做不出來`, `.shop` is absent, and `#top .item small` reads `算不出做法`. Restore all groups afterward.
- **Proof.** Capture a screenshot of the solved mind map (showing `#hero`, `.shop`, `.kids.route`, `#bar`, and `a.data-ver`) and record the exact `#hero .want p[role="status"]:not(.ok)` text in `artifacts/verify-<run-id>/`.

## Gotchas

- Always scope status queries to `#hero .want p[role="status"]:not(.ok)`. Other `role="status"` elements exist in `#top`, `#hero .want .ok` (paste confirmation), and `#bar` (follow-along count).
- State cap is **150,000** (`狀態數超過上限 (150000)`), and the solve deadline is **30 seconds** (`計算超過 30 秒上限`). Use 1–2 common affixes for fast smoke verification.
- On desktop, `#wire` is sized `1px × 1px` with `overflow: visible`, containing a single merged `<path>`; some Playwright `isVisible()` checks can report it hidden even while the grey curves render visibly on screen. At `<= 760px`, `#wire` is cleared and set to `display: none`.
- On viewports `<= 1700px`, `#bar .s span` is hidden (icon-only buttons with `aria-label` and `title`). At `<= 760px`, `看全圖`, `縮小`, and `放大` are not rendered; `縮小`/`放大` expose their names via `aria-label` (visible glyphs `−`/`＋`).
- Currency icons load from external CDNs (`src/data/assets.ts`); offline/blocked environments may show broken images without affecting the solve result.
