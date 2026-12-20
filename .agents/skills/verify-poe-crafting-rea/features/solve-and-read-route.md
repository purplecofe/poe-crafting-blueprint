# Solve and read route

Once a base and at least one affix are selected, a Web Worker solves the crafting MDP and renders the optimal route map, expected step/base counts, and average shopping list.

## Sub-features

- `solve-trigger` starts the Web Worker after a 250ms debounce and shows `正在算做法`.
- `solve-complete` displays `平均 <X> 手做成，用掉 <Y> 把白底` in `role="status"`.
- `solve-shopping` renders `.shop` (`平均備料`) with base count and currency estimates >= 0.05.
- `solve-steps` renders `.kids.route` step nodes connected by SVG wires (`#wire`).
- `solve-error` shows an error message inside `role="status"` if the state count exceeds 120,000 or the worker fails.

## How to get to it (user POV)

- Complete weapon base + at least 1 affix selection; solving runs automatically.
- Use `看全圖` or step jump buttons inside `nav[aria-label="移動畫面"]` to pan to the route.

## Driving it with browser

Preconditions:

- App is ready at `http://127.0.0.1:4173/`.
- At least one base and one affix have been selected (see `select-weapon-and-affixes.md`).

- **Observe busy state.** Immediately after adding an affix, `role="status"` briefly shows `正在算做法` (250ms debounce before worker spawn).
- **Wait for completion.** Wait until `role="status"` contains `平均` and `手做成，用掉` and `把白底`.
- **Inspect shopping list.** Confirm `.shop h2` reads `平均備料` and lists at least `白底` plus one or more materials.
- **Inspect disclaimer.** Confirm `.shop small` states weights are community estimates (`機率用社群估算的權重計算`).
- **Inspect route.** Confirm `.kids.route` contains at least one rendered step (`[id^="step-"]`) and `#wire` contains SVG path/wire elements.
- **Zoom to fit.** Click `看全圖` in `nav[aria-label="移動畫面"]`.
- **Proof.** Capture a screenshot of the solved mind map and record the exact `role="status"` text in `artifacts/verify-<run-id>/`.

## Gotchas

- Complex 4–6 affix goals can take several seconds or hit the 120,000-state cap (`狀態數超過上限`). Use 1–2 common affixes for fast smoke verification.
- Changing any setting terminates the previous worker and starts a new one after 250ms; `.shop` and `.kids.route` receive the `.stale` class while recalculating.
- Currency icons load from external CDNs; offline/blocked environments may show broken images without affecting the solve result.
