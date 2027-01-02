# Select item and affixes

Users choose an item across 5 macro categories (`武器`, `防具`, `副手`, `飾品`, `珠寶`), pick a base (with armour defence filters when applicable), socket optional Warping Runes, and select target prefixes and suffixes with source filters, search, minimum tiers, flexible suffix pools, and spare candidates.

## Sub-features

- `select-macro-and-class` switches between the 5 item category tabs (`role="tablist"[aria-label="裝備大類"]`), picks a class, and enables the `底子` tile.
- `select-base` filters armour classes by defence archetype (`role="tablist"[aria-label="防禦類型"]`), expands short lists via `看全部 <N> <量詞>`, and updates `#hero h1`.
- `select-affix` filters affixes by source chip (`一般`, `完美精髓`, `深淵`, `鮮血標記`) and search (`input[type="search"]`), adds targets, adjusts tiers (`最低接受階級`), and removes picks (`button.x`).
- `select-pool` picks flexible suffix pools (`any_res` / `any_attr`), sets count (`×1`–`×3`) in `需要條數`, and toggles `含混沌抗`.
- `select-candidates` sets spare-candidate acceptance (`成品要幾條前綴` / `成品要幾條後綴`) in `.n.need` up to `MAX_CANDIDATES = 8`, updating tile summaries to `<offered> 條裡任 <need> 條`.
- `select-runes` toggles Warping Runes inside `#hero .rune-sec` (`符文插槽`) up to the class socket cap (`已選 <used> / <max> 孔`).
- `select-base-carry` switches bases and warns in `#hero .want p.bad:not([role="status"])` when incompatible picks are dropped.

## How to get to it (user POV)

- On initial load without a base, `.panel.classes` opens automatically in `.kids.choices`.
- Selecting a class opens `.panel.bases`; selecting a base opens `.panel.affixes` for `前綴`.
- Warping Runes appear under `符文插槽` inside `#hero` once a compatible base is picked.

## Driving it with verify-app.mjs

Preconditions:

- `verify-app.mjs start --run-id <id> --prices fixture --locale zh` succeeded and `doctor` exited `0`.
- Page is at `/` with `#hero h1` equal to `想做哪件裝備？` and `底子`, `前綴`, `後綴` disabled.

- **Switch category and pick class.** Run `node .agents/skills/verify-poe-crafting-blueprint/scripts/verify-app.mjs click --role tab --name "防具" --within '[aria-label="裝備大類"]' --run-id <id>` and `... click --name "胸甲" --within ".panel.classes" --run-id <id>`. `.panel.bases` opens and `底子` enables.
- **Filter and expand bases.** Run `... click --role tab --name "純護甲" --within '[aria-label="防禦類型"]' --run-id <id>`. If `看全部` appears, click it (`... click --name "看全部" --within ".panel.bases" --run-id <id>`) and confirm it flips to `只看高等底子`.
- **Pick a base.** Run `... click --selector ".panel.bases .basecard" --index 0 --run-id <id>`. `#hero h1` updates to the chosen base and `.panel.affixes` opens for `前綴` (`0 / 3`).
- **Search, add, and tier an affix.** Run `... fill --role searchbox --name "找前綴" --value "生命" --within ".panel.affixes" --run-id <id>`, click an enabled affix button in `.panel.affixes ul`, then click `T1` inside `.n.picked .tiers[role="group"][aria-label="最低接受階級"]`. Confirm `.n.picked` shows `aria-pressed="true"` on `T1` and `#hero .want ul` lists the target.
- **Configure spare candidates.** Add 2+ prefixes on the same side so `.n.need` appears. Click `1` inside `[aria-label="成品要幾條前綴"]`; confirm the `前綴` tile subtitle reads `<offered> 條裡任 1 條` and `#hero .want ul` shows `前綴任 1 條：`.
- **Configure flexible suffix pool (on gear with resistances/attributes).** Click the `後綴` tile, search for an aggregate resistance or attribute pool (e.g. `元素抗性`), add it, click `×2` inside `[aria-label="需要條數"]`, and toggle `含混沌抗` if present. Confirm `#hero .want ul` displays `×2`.
- **Toggle Warping Runes (when supported by base class).** Inside `#hero .rune-sec`, click a `.rune-chip` button and confirm `aria-pressed="true"` and `已選 1 / <max> 孔` (runes appear on gloves, boots, helmets, body armours, etc. per `syncConstants.json`).
- **Switch base & remove affix.** Open the class panel, click `珠寶` tab → `珠寶` class → first `.basecard`. Confirm side caps become `/ 2` and `#hero .want p.bad:not([role="status"])` displays the drop warning (`這個底子出不了或放不下「...」，已經拿掉`) if prior picks cannot fit. Click `button.x[aria-label^="移除"]` to remove a pick.
- **Proof.** Run `snapshot --out artifacts/verify-<id>/select.json` and `screenshot --out artifacts/verify-<id>/select.png`.

## Gotchas

- Per-side caps come from `profile.rareLimits`: `3` on standard gear, `2` on jewels, and shifted caps on certain Lake/Breach rings and amulets. Filling a side closes `.panel.affixes` automatically.
- Total target cap across both sides is `MAX_CANDIDATES = 8` (each side allows up to `rareLimits + 2`).
- Single-tier affixes hide `.tiers` inside `.n.picked`.
- Quantifiers in `看全部 <N> <量詞>` vary by class: `把` (weapons), `件` (armour), `個` (quivers/foci), `面` (shields), `條` (amulets/belts), `枚` (rings), `顆` (jewels).
- Exclusive sources (`深淵`, `完美精髓`, `鮮血標記`) allow at most one pick per item; disabled mechanisms or required currencies disable matching buttons with an explanation.
