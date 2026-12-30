# Start from Magic

Users can enter modifiers already present on a Magic item so the planner computes the optimal route starting from that item, compares expected uses against a white base, or advises discarding it.

## Sub-features

- `magic-open-picker` opens `.magic-picker` from `#hero .now button.slot` (`前綴 沒有` or `後綴 沒有`).
- `magic-pick-sides` selects held prefix and suffix mods (grouped into `你的目標` and `其他詞`), auto-advances from the first side to the missing side, and adds class `.magic` to `#hero`.
- `magic-incomplete` prompts `再填上這件藍裝的前綴就能算。` or `後綴就能算。` in `#hero .want p[role="status"]:not(.ok)` until both sides are filled.
- `magic-tier-and-role` adjusts the exact held tier (`aria-label="藍裝詞綴階級"`) inside `.held` and shows role badges (`卡住目標同類詞`, `一般雜詞`, or `要換成 T<N> 以上`).
- `magic-nothing-to-make` shows `想要的詞這件都有了，再選還想加上的詞。` when every chosen target is already satisfied by the held Magic item.
- `magic-solve-summary` shows `從這件藍裝平均 ... 手做成，比白底省 ... 手`, `從這件藍裝平均 ... 手做成` (`solvedMagicOnly`, when no white-base route exists such as with `蛻變石` off), or `這件藍裝不值得留（省 0 手）...`, and lists `起手藍裝 1` in `.shop` when kept.
- `magic-hash` persists the held mods in `location.hash` under `blue=<prefixModId>,<suffixModId>`.

## How to get to it (user POV)

- Select any base that allows Magic starts (`canStartFromMagic`: both sides can hold and roll normal modifiers).
- In `#hero .now` under `這件現在有的詞`, click `前綴 沒有` or `後綴 沒有`.

## Driving it with browser

Preconditions:

- App is ready at `http://127.0.0.1:4173/` in Traditional Chinese with a base and 1–2 target affixes selected (for example a bow with `命中值` and `攻擊速度 %`).

- **Open picker.** Click `#hero .now button.slot` (`前綴 沒有`). Verify `.magic-picker` opens with `這件藍裝的前綴是？`, `關閉`, and `你的目標` / `其他詞` sections.
- **Pick prefix.** Click a prefix in `.magic-picker`. Verify `#hero` gains class `magic`, one `.held` card renders, `.magic-picker` advances to `這件藍裝的後綴是？`, and `#hero .want p[role="status"]:not(.ok)` reads `再填上這件藍裝的後綴就能算。`.
- **Pick suffix.** Click a suffix in `.magic-picker`. Wait 450 ms and confirm `location.hash` contains `blue=`. Wait for `#hero .want p[role="status"]:not(.ok)` to finish solving and confirm it displays `從這件藍裝平均 ... 手做成，比白底省 ... 手`, `從這件藍裝平均 ... 手做成` (`solvedMagicOnly`, when white bases cannot reach the goal), or `這件藍裝不值得留`. When kept, verify `.shop` includes `起手藍裝` with count `1`.
- **Adjust held tier.** Inside a `.held` card, click a lower tier in `.tiers[role="group"][aria-label="藍裝詞綴階級"]` and verify any role badge updates (for example `要換成 T1` when a target requires a higher tier than the held roll).
- **Remove held mod.** Click `button.x[aria-label^="移除"]` on one `.held` card; verify the status returns to `再填上這件藍裝的前綴就能算。` (or `後綴`).
- **Proof.** Capture a screenshot showing `#hero.magic`, both `.held` cards, the Magic-start summary in `#hero .want p[role="status"]:not(.ok)`, and `.shop`.

## Gotchas

- `location.hash` updates on a 300 ms debounce; wait at least 350–450 ms before reading `blue=`.
- When a target matches a held mod at the default tier, picking the held mod lets the target follow the held item's tier instead of pinning it separately.
- Choosing two held mods from the same mod group is blocked in `.magic-picker`.
- Restarting from a white base (`brick` / `換下一件白底` outcome) in follow-along mode jumps to the white-base start (`restartSituationId`), not back to the Magic item.
- Pressing `Escape` or clicking `關閉` closes `.magic-picker` without clearing already selected mods.
