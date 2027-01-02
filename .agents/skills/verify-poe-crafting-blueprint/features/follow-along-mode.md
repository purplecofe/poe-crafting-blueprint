# Follow-along mode

Users can step through a solved route interactively in `依做法` mode (`跟著做` / outcome buttons) or pick alternate branches in `一步一步` mode, while active tracking protects the current route from being silently replaced by better solutions or auto-arrived prices.

## Sub-features

- `follow-start` enters follow-along in `依做法` via `#bar button.go` (`跟著做`, showing `已做 0 手`) or by clicking any interactive `button.n.out` directly (showing `已做 1 手`).
- `follow-dim-and-focus` adds `.dim` to `#world`, highlights exactly one `.situation.active` (`#s-<id>`), pans to it, and expands hidden situations past `FIRST_SHOWN = 3`.
- `follow-step` advances on `next` (`接著「…」`), `repeat` (`再來一手`, same situation, count +1), or `restart` (returns to `restartSituationId`), while `goal` (`收工`) renders as a non-interactive `div.n.out.good`.
- `follow-back-and-exit` pops the trail via `上一步` (enabled at `已做 0 手`, where it exits follow-along), exits via `結束跟做`, or exits via any `#bar button.s` jump button.
- `path-picks` picks alternate outcomes inside `.path > .situation button.n.out` in `一步一步` view, updates the downstream chain, shows `回到最可能的走法` in `#bar`, and treats picks as `inRoute`.
- `in-route-protection` holds a refined/better route (`改看更準的做法`) and auto-arrived `/api/prices` updates until the user leaves follow-along or explicitly accepts.

## How to get to it (user POV)

- In `依做法` view after solving, click `跟著做` in `nav#bar[aria-label="移動畫面"]` or click any `button.n.out` outcome card directly.
- In `一步一步` view after solving, click any non-chosen `button.n.out` inside `.path > .situation`.

## Driving it with verify-app.mjs

Preconditions:

- `verify-app.mjs start --run-id <id> --prices fixture --locale zh` succeeded and `doctor` exited `0`.
- A route has finished solving (`wait --solved`).

- **Start via `跟著做` (`依做法` view).** Run `node .agents/skills/verify-poe-crafting-blueprint/scripts/verify-app.mjs click --name "跟著做" --within "#bar" --run-id <id>`. Confirm `snapshot` shows `route.worldDimmed: true`, non-null `route.activeSituationId`, and `bar.status: "已做 0 手"`.
- **Advance one use.** Click an interactive outcome inside `.situation.active` (`click --selector ".situation.active button.n.out" --index 0 --run-id <id>`). Confirm `bar.status` updates to `已做 1 手`. If a `收工` card appears, verify it is a `DIV`, not a `BUTTON`.
- **Step back and exit from 0 uses.** Click `上一步` inside `#bar` to confirm `已做 0 手`, then click `上一步` again to confirm `route.worldDimmed: false` and `跟著做` returns in `#bar`.
- **Direct outcome entry & `結束跟做`.** While not following, click any `button.n.out` (`click --selector ".kids.route button.n.out" --index 0 --run-id <id>`); confirm `bar.status: "已做 1 手"` and `route.worldDimmed: true`. Click `結束跟做` to exit.
- **Step jump exit.** Click `跟著做`, then click a `#bar button.s` (`click --selector "#bar button.s" --index 0 --run-id <id>`). Confirm `route.worldDimmed: false`.
- **Branch picks in `一步一步` view.** Switch to `一步一步` (`click --role button --name "一步一步" --within ".route-view" --run-id <id>`). Click a non-chosen outcome (`click --selector ".path .situation button.n.out:not(.chosen)" --index 0 --run-id <id>`). Confirm `回到最可能的走法` appears in `#bar`; click it to restore the likeliest path.
- **Proof.** Capture `snapshot --out artifacts/verify-<id>/follow.json` and `screenshot --out artifacts/verify-<id>/follow.png` while `#world.dim` and `已做 <N> 手` are visible.

## Gotchas

- `verify-app.mjs click` waits for `#world.glide` (460 ms) to settle before clicking, avoiding missed hits mid-pan.
- Always read follow-along progress from `#bar > span[role="status"]` (reported as `bar.status` in `snapshot`), never bare `role="status"`.
- Changing base, `ilvl`, targets, held mods, limits, or mode resets `trail` and `pathPicks`; switching language preserves them and anchors the active node via `hold()`.
- `上一步` is intentionally enabled at `已做 0 手` so clicking it exits follow-along cleanly.
- Switching between `依做法` and `一步一步` saves `poe2_route_view_v1` and clears any active trail/path picks.
