# Follow-along mode

Users can interactively step through the solved crafting route from situation to situation, tracking how many actions they have taken and going back when needed.

## Sub-features

- `follow-start` clicks `跟著做` to enter follow-along mode, dims non-active nodes, and displays `已做 0 手`.
- `follow-step` selects an outcome link to move to the next situation and increments the step counter.
- `follow-back` clicks `上一步` to return to the previous situation in the trail.
- `follow-exit` clicks `結束跟做` to exit follow-along mode and restore the full toolbar.

## How to get to it (user POV)

- After a route is solved, click `跟著做` in the bottom navigation bar (`nav[aria-label="移動畫面"]`).

## Driving it with browser

Preconditions:

- App is ready at `http://127.0.0.1:4173/`.
- A route has finished solving (`role="status"` shows `平均 ... 手做成`).

- **Start follow-along.** Click button `跟著做` inside `nav[aria-label="移動畫面"]`. `#world` gains class `dim`, and the nav bar displays `已做 0 手`, `上一步`, and `結束跟做`.
- **Advance (when interactive link exists).** Click an outcome jump button/link from the active situation (`#s-<id>`). The counter updates to `已做 1 手`.
- **Go back.** Click `上一步`. The counter decrements to `已做 0 手`.
- **Exit.** Click `結束跟做`. The nav bar restores `選裝備`, `看全圖`, `縮小`, `放大`, and `跟著做`, and `#world` no longer has class `dim`.
- **Proof.** Capture a screenshot showing follow-along mode active with `已做 <N> 手` visible in `#bar`.

## Gotchas

- Changing weapon, base, affixes, or limits resets the follow-along trail automatically.
- Clicking a step jump button (`button.s`) in the bottom nav exits follow-along mode and pans directly to that step.
