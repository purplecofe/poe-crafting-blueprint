# Configure limits

Users can toggle individual currencies or entire currency groups across 6 sections, cap the highest currency tier (`一般`, `高階`, `完美`), and adjust item level (`1`–`86`); every change syncs to `location.hash` and triggers a re-solve.

## Sub-features

- `limits-currency-groups` renders 6 `.lim-sec` sections (46 `.cur-chip` toggles with `aria-pressed`): `基礎通貨` (7), `預兆` (17), `精髓` (4), `深淵揭示` (4), `熔爐標記` (10), and `鮮血標記` (4).
- `limits-group-toggle` shows `.lim-count` (`on/total`, `.partial` when partially on) and `.lim-all` (`全關` when all usable items are on, `全開` otherwise).
- `limits-jewel-lockout` disables `蛻變石` (`基礎通貨 6/7`, `珠寶沒有白底，不適用蛻變石`), `精髓` (`0/4`, `珠寶不適用精髓`), and `鮮血標記` (`0/4`, `珠寶不適用鮮血標記`) on jewel bases without counting them as user-disabled in the `做法` summary.
- `limits-tile-summary` updates the `做法` subtitle: `全部可用`, `不用<機制...>` (whole groups or `破裂石`), `不用<通貨名...>` (1–2 individual items), or `已關閉 <N> 項通貨` (3+ items).
- `limits-orb-tier` switches `通貨最高用到` in `.limits-foot` between `一般`, `高階`, and `完美` (default), writing `orb=` to `location.hash`.
- `limits-ilvl` adjusts `物品等級` (`1`–`86`, default `82`), updating `#hero header span`, downgrading tiers when possible, or dropping incompatible picks with a warning in `#hero .want p.bad:not([role="status"])`.

## How to get to it (user POV)

- Click the `做法` tile in `.kids.choices`.

## Driving it with verify-app.mjs

Preconditions:

- `verify-app.mjs start --run-id <id> --prices fixture --locale zh` succeeded and `doctor` exited `0`.
- For re-solve assertions, a weapon base and 1–2 common affixes are already selected and solved.

- **Open limits panel.** Run `node .agents/skills/verify-poe-crafting-blueprint/scripts/verify-app.mjs click --name "做法" --within ".choices" --run-id <id>`. Confirm `.panel.limits` shows 6 `.lim-sec` sections: `基礎通貨 7/7`, `預兆 17/17`, `精髓 4/4`, `深淵揭示 4/4`, `熔爐標記 10/10`, `鮮血標記 4/4`.
- **Toggle 1 and 3+ individual currencies.** Click `破裂石` inside `.panel.limits`; confirm `aria-pressed="false"`, count `6/7`, subtitle `不用破裂石`, and `wait --hash "off=fracture" --run-id <id>`. Click `大幅提升之兆` and `削切之兆`; confirm `預兆 15/17` and subtitle `已關閉 3 項通貨`. Click all 3 again to restore `全部可用`.
- **Toggle a whole group.** Click `全關` in the `精髓` `.lim-sec`; confirm `0/4`, subtitle `不用精髓`, and `wait --hash "off=essences" --run-id <id>`. Click `全開` to restore `4/4` and `全部可用`.
- **Change orb tier.** Click `一般` inside `.limits-foot`; confirm `aria-pressed="true"`, `wait --solved --hash "orb=normal" --run-id <id>`. Restore `完美`.
- **Adjust item level.** Run `fill --name "物品等級" --value "10" --within ".limits-foot" --run-id <id>`. Confirm `.limits-foot b` shows `10`, `#hero header span` updates to `物品等級 10`, and `wait --hash "ilvl=10" --run-id <id>`. Check `#hero .want p.bad:not([role="status"])` for any dropped affixes. Restore `82`.
- **Check jewel lockout.** Switch to `珠寶` → `珠寶` → first base, open `做法`. Confirm `基礎通貨` is `6/7` (`蛻變石` disabled), `精髓` and `鮮血標記` are `0/4` with disabled `.lim-all` and chips, and the `做法` subtitle remains `全部可用`.
- **Proof.** Capture `snapshot --out artifacts/verify-<id>/limits.json` and `screenshot --out artifacts/verify-<id>/limits.png`.

## Gotchas

- `破裂石` lives as a `.cur-chip` inside `基礎通貨`, not in its own section.
- Turning off currencies required by an **already selected** target does not delete the target; instead, re-solving reports `unreachable` (`這組詞綴在目前允許的做法下做不出來...`) in `#hero .want p[role="status"].bad`.
- Lowering `ilvl` keeps affixes that still have lower valid tiers rather than dropping them.
- Adjusting `ilvl` with no base selected updates the slider without spawning a Web Worker.
- When `off=` disables most items in a large group, `planToHash` encodes compact `+item` exceptions (e.g. `off=omens,+omen_light`).
