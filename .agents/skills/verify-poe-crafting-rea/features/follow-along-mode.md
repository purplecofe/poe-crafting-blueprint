# Follow-along mode

Users can interactively step through the solved crafting route from situation to situation, tracking how many currency uses they have performed, stepping back, or returning to the full overview.

## Sub-features

- `follow-start` enters follow-along either via `#bar button.go` (`跟著做`, showing `已做 0 手`) or by clicking any interactive `<button class="n out">` directly while not following (showing `已做 1 手`).
- `follow-dim-and-focus` adds `.dim` to `#world`, highlights exactly one `.situation.active` (`#s-<id>`), pans/scrolls to it, automatically reveals hidden situations past the first 3 (`FIRST_SHOWN = 3`), and keeps `.situation.active .more` at `opacity: 1`.
- `follow-step` advances on `next` (`接著「…」`), `repeat` (`再來一手`, same situation, counter +1), or `restart` (`換下一件白底`, jumps to white-base `restartSituationId`), while `goal` (`收工`) renders as a non-interactive `<div class="n out good">`.
- `follow-back` clicks `上一步` to pop the trail; at `已做 0 手`, `上一步` is enabled and exits follow-along.
- `follow-exit` clicks `結束跟做` or any `#bar button.s` step jump button to remove `#world.dim` and restore the full toolbar.

## How to get to it (user POV)

- After a route is solved, click `跟著做` in `nav#bar[aria-label="移動畫面"]`, or click any interactive outcome button (`button.n.out`) directly on the route map.

## Driving it with browser

Preconditions:

- App is ready at `http://127.0.0.1:4173/` in Traditional Chinese.
- A route has finished solving (`#hero .want p[role="status"]:not(.ok)` shows `手做成`).

- **Start via `跟著做`.** Click `#bar button.go` (`跟著做`). Confirm `#world` has class `dim`, exactly 1 `.situation.active` exists, and `#bar > span[role="status"]` displays `已做 0 手` alongside `上一步`, `結束跟做`, and existing `button.s` jump buttons.
- **Advance one use.** Wait for the camera glide transition (~460 ms) to settle, then click an interactive `button.n.out` inside `.situation.active`. Confirm `#bar > span[role="status"]` updates to `已做 1 手`. If a `收工` goal card is visible, confirm its tag is `DIV` (not `BUTTON`).
- **Step back and exit from 0 uses.** Click `上一步` to confirm `已做 0 手`. Click `上一步` again and confirm follow-along exits (`#world` has no `.dim`, `#bar` restores `選裝備`, desktop `看全圖`/`aria-label="縮小"`/`aria-label="放大"`, and `跟著做`).
- **Direct outcome entry & `結束跟做`.** While not following, click any `button.n.out` directly; confirm `#world` gains `.dim` and `#bar > span[role="status"]` displays `已做 1 手`. Click `結束跟做` to exit.
- **Step jump exit.** Enter via `跟著做` again, then click any `#bar button.s`; confirm `#world` loses `.dim` and follow-along exits.
- **Proof.** Capture a screenshot showing `#world.dim`, the active `.situation.active` card, and `#bar > span[role="status"]` displaying `已做 <N> 手`.

## Gotchas

- Clicking an outcome button mid-glide immediately after pressing `跟著做` can miss or wait on the transition; let the pan settle before clicking.
- Always scope the progress counter to `#bar > span[role="status"]` rather than bare `role="status"`.
- Changing base, item level, targets, held Magic mods, or limits resets the trail immediately, but the old `.stale` route stays clickable during recalculation until the worker returns `SOLVED` or `ERROR` (which clears `trail` again). Switching only `itemClass` without picking a new base does **not** reset `trail`.
- Switching language preserves `trail` and anchors the active situation via `hold()`. Clicking `#top button.item` pans to `#hero` without exiting follow-along.
- `上一步` is intentionally **not** disabled at `已做 0 手`; pressing it exits follow-along.
- On viewports `<= 1700px`, `#bar button.s` labels are hidden (icon-only with `aria-label`/`title`), and at `<= 760px`, `看全圖`/`縮小`/`放大` are not rendered.
