# Start from Magic and Rare

Users can enter modifiers already present on a starting Magic or Rare item (manually or via paste) so the planner computes routes starting from that exact item, restarts from identical copies instead of white bases, handles unread lines on Rare items, and protects `RARE_ONLY_BASES` from destructive actions.

## Sub-features

- `magic-start` opens `.magic-picker` from `#hero .now button.slot` (`沒有`), adds 1 or both held modifiers (grouped into `你的目標` and `其他詞`), sets `#hero.magic`, edits exact tiers (`裝備上的詞綴階級`), shows role badges (`卡住目標同類詞`, `一般雜詞`, `要換成 T<N> 以上`), solves from the held item (`solvedOwn` / `solvedCostOwn`), and writes `blue=` to `location.hash`.
- `rare-start` switches `起手裝備` to `黃裝` (`#hero.rare-item`), adds held modifiers with `要留` checkboxes (`input[type="checkbox"][aria-label^="留下"]`), tier `<select>`, and source `<select>` (`這條詞的來源`: `一般`, `破裂`, `深淵`, `工藝`), and writes `rare=` to `location.hash`.
- `rare-unread` blocks solving (`askUnread`) while `.unread` lines remain until the player resolves each via `選前綴`/`選後綴` or skips it via `button.x[aria-label="這不是詞綴，略過"]`.
- `rare-remake` converts a Rare start back into a fresh-base plan with the same kept modifiers via `改從白底做一件一樣的` (or `改從藍底做一件一樣的`).
- `rare-only-base` hides the `起手裝備` toggle on `RARE_ONLY_BASES`, displays the no-restart notice (`這個底子只有黃裝，做壞了沒有底子可以換，所以只列不會做壞的做法。`), and restricts routes to non-destructive actions.
- `nothing-to-make` shows `想要的詞這件都有了，再選還想加上的詞。` when the starting item already satisfies every chosen target.

## How to get to it (user POV)

- After choosing a base, `#hero .now` displays `起手裝備` (`白裝或藍裝` / `藍裝` vs `黃裝`) and `這件現在有的詞`.
- Click any `沒有` slot to open `.magic-picker`, or paste a Rare item on desktop (see `paste-share-and-undo.md`).

## Driving it with verify-app.mjs

Preconditions:

- `verify-app.mjs start --run-id <id> --prices fixture --locale zh` succeeded and `doctor` exited `0`.
- A standard weapon base (e.g. a bow) and 1–2 common target affixes are selected.

- **Magic start (1 held mod + solve).** Click `#hero .now button.slot` (`click --selector "#hero .now button.slot" --index 0 --run-id <id>`). Confirm `.magic-picker` opens with `這件藍裝的前綴是？`, `你的目標`, and `其他詞`. Click an affix in `.magic-picker ul`, then `wait --solved --hash "blue=" --run-id <id>`. Confirm `hero.classes` contains `magic`, `hero.heldMods.length === 1`, and `hero.solverStatus` starts with `從這件藍裝` (it solves with 1 or both sides filled).
- **Adjust Magic tier and check `nothingToMake`.** Inside `.held`, click a lower tier in `.tiers[role="group"][aria-label="裝備上的詞綴階級"]` and confirm role badge updates (`要換成 T...`). Remove held mod via `button.x[aria-label^="移除"]` to return to a white base.
- **Rare start.** Click `黃裝` inside `[aria-label="起手裝備"]` (`click --role button --name "黃裝" --within '[aria-label="起手裝備"]' --run-id <id>`). Confirm `#hero` has class `rare-item` and `#hero .want` prompts `先填上這件黃裝現有的詞。`. Click a `沒有` slot, pick a prefix and suffix, check `要留` (`click --selector '#hero .held input[type="checkbox"]' --index 0 --run-id <id>`), pick a target to add, and run `wait --solved --hash "rare=" --run-id <id>`. Confirm `hero.solverStatus` starts with `從這件黃裝` and `.shop` lists `起手黃裝 1`.
- **Change Rare source and tier.** Inside `.held`, run `select --name "這條詞的來源" --value "fractured" --within "#hero .held" --run-id <id>` and confirm `hash` updates to include `:f`.
- **Remake from fresh base.** Click `改從白底做一件一樣的` inside `#hero`; confirm `rare-item` clears and `hash` no longer contains `rare=`.
- **Check Rare-only base (optional).** Navigate to a Rare-only base (e.g. `Metadata/Items/Amulets/FourAmuletB1b` via `goto "/#base=Items/Amulets/FourAmuletB1b&ilvl=82"`). Confirm `#hero .now` displays `這個底子只有黃裝，做壞了沒有底子可以換，所以只列不會做壞的做法。` and no `起手裝備` group renders.
- **Proof.** Capture `snapshot --out artifacts/verify-<id>/magic-rare.json` and `screenshot --out artifacts/verify-<id>/magic-rare.png`.

## Gotchas

- Magic starts do **not** require both prefix and suffix slots to be filled before solving; even a single held mod triggers `magicSpec` and solves immediately.
- On a Rare start, held mods are **unchecked** (`要留`) by default; until at least one target is kept or added, solving stays idle (`勾選要留的詞，再選想加上的詞。`).
- In cost mode without an entered price on an own Magic/Rare start, `#hero .want .mode-hint` warns `還沒填同樣這件…的價格` with a `填價格` button whenever `bases >= 0.05`.
- At most one `fractured` and one `desecrated` modifier may be tagged across a Rare item, and never on the same modifier (`rareSourcesClash`).
- Pressing `Escape` or clicking `關閉` closes `.magic-picker` without clearing already chosen mods.
