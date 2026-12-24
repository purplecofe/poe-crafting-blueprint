# Configure limits

Users can toggle individual currencies or whole currency groups across 6 sections, cap the maximum currency tier (for orbs and tiered Forgemarks), and adjust item level (`1`–`86`); each change syncs to `location.hash` and re-solves the route.

## Sub-features

- `limits-currency-groups` renders 6 `.lim-sec` sections (48 `.cur-chip` toggles with `aria-pressed`): `基礎通貨` (7), `預兆` (19), `精髓` (4), `深淵揭示` (4), `熔爐標記` (10), and `鮮血標記` (4).
- `limits-group-toggle` displays `.lim-count` (`on/total`, `.partial` when partially enabled) and `.lim-all` (`全關` when all on, `全開` otherwise) per section.
- `limits-jewel-lockout` disables `精髓` (`珠寶不適用精髓`) and `鮮血標記` (`珠寶不適用鮮血標記`) at `0/4` on jewel bases without counting them in the `做法` tile summary.
- `limits-tile-summary` updates the `做法` subtitle: `全部可用`, `不用<機制...>` (whole groups and/or `破裂石`), `不用<通貨名...>` (1–2 individual items), or `已關閉 <N> 項通貨` (3+ individual items).
- `limits-orb-tier` switches `通貨最高用到` in `.limits-foot` between `一般`, `高階`, and `完美` (default).
- `limits-ilvl` adjusts `物品等級` (`1`–`86`, default `82`) in `.limits-foot`, updates `#hero header span`, lowers `minReq` when compatible tiers remain, and drops incompatible targets or held Magic mods with a warning.
- `limits-hash` persists `off=`, `orb=`, and `ilvl=` parameters in `location.hash` (300 ms debounce).

## How to get to it (user POV)

- Click the `做法` tile in the choice column (`.kids.choices`).

## Driving it with browser

Preconditions:

- App is ready at `http://127.0.0.1:4173/` in Traditional Chinese.
- For re-solve checks, a base and 1–2 common affixes are already selected and solved.

- **Open limits panel.** Click button `做法`. Confirm `.panel.limits` shows 6 `.lim-sec` groups: `基礎通貨 7/7`, `預兆 19/19`, `精髓 4/4`, `深淵揭示 4/4`, `熔爐標記 10/10`, `鮮血標記 4/4`, each with a `全關` button.
- **Toggle individual currencies (1–2 and 3+ thresholds).** Click `破裂石` `.cur-chip` inside `基礎通貨`; confirm `aria-pressed="false"`, count `6/7`, subtitle `不用破裂石`, and `location.hash` contains `off=fracture` after 450 ms. Click `大幅提升之兆` and `削切之兆` inside `預兆`; confirm `預兆 17/19` and subtitle `已關閉 3 項通貨`. Restore all 3.
- **Toggle a whole group.** Click `全關` in `精髓`; confirm `0/4`, all 4 chips `aria-pressed="false"`, subtitle `不用精髓`, and `off=essences` in `location.hash` after 450 ms. Click `全開` to restore `4/4` and `全部可用`.
- **Change orb tier.** Click `一般` in `.limits-foot`; confirm `aria-pressed="true"`, `orb=normal` in `location.hash` after 450 ms, and wait for `#hero .want p[role="status"]:not(.ok)` to finish re-solving. Restore `完美`.
- **Adjust item level.** Set the `物品等級` range slider to a low value (for example `10`). Verify the bold readout shows `10` and `#hero header span` updates to `物品等級 10`. Check whether affixes downgraded tiers or dropped with `#hero .want p.bad:not([role="status"])` (`這個底子出不了或放不下「...」，已經拿掉`). Restore `82`.
- **Check jewel lockout (optional).** On a jewel base, open `做法`; confirm `精髓` and `鮮血標記` show `0/4`, disabled `.lim-all` and `.cur-chip` (`aria-pressed="false"`), and the `做法` subtitle remains `全部可用`.
- **Proof.** Record the updated `做法` subtitle, group counts, `location.hash`, and post-re-solve `#hero .want p[role="status"]:not(.ok)` text with a screenshot.

## Gotchas

- `破裂石` is a `.cur-chip` inside `基礎通貨`; there are no standalone `精髓`/`預兆`/`深淵揭示` buttons outside their `.lim-sec` sections.
- Disabling an entire exclusive group or the required individual currency (`完美精髓`, the item's abyss bone, or all bloodvials for a bloodmark mod) blocks adding new matching affixes in `.panel.affixes`.
- Disabling currencies required by an **already selected** target does not remove that target; instead, the re-solve reports `unreachable` (`這組詞綴在目前允許的做法下做不出來...`) in `#hero .want p[role="status"].bad`.
- Lowering `ilvl` does not always drop an affix: if lower tiers exist at that level, `carryPicks` keeps the affix and shifts its accepted tier range.
- Changing item level with no base selected updates `ilvl` without spawning a worker.
