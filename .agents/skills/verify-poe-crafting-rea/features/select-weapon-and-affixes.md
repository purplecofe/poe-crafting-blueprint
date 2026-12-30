# Select item and affixes

Users choose an item across 5 macro categories (`武器`, `防具`, `副手`, `飾品`, `珠寶`), pick a base (with armour defence filters when applicable), and select target prefixes and suffixes with source filters, search, and minimum tier requirements.

## Sub-features

- `select-macro-and-class` switches between the 5 item category tabs (`role="tablist"[aria-label="裝備大類"]`), picks a class, and enables the `底子` tile.
- `select-base` chooses a base from the short list or expanded full list (`看全部 <N> <量詞>`), filters armour by defence type (`role="tablist"[aria-label="防禦類型"]`), and updates `#hero h1`.
- `select-affix` filters affixes by source chip (`一般`, `完美精髓`, `深淵`, `鮮血標記`) and search (`input[type="search"]`), then adds a prefix or suffix target.
- `select-tier` adjusts the minimum accepted tier (`T1`, `T2`, …) inside `.n.picked`.
- `select-remove-affix` removes a picked affix via `button.x` and updates the count badge (`N / <maxSide>`).
- `select-base-carry` switches bases and displays the drop warning in `#hero .want p.bad:not([role="status"])` if previously selected affixes cannot roll or fit on the new base.

## How to get to it (user POV)

- On initial load without a base, `.panel.classes` is already open in the left-side choice column (`.kids.choices` on desktop; scrolling outline at `<= 760px`).
- The first tile label changes to match the active category (`武器`, `防具`, `副手`, `飾品`, or `珠寶`).
- After picking a class, `.panel.bases` opens automatically; after picking a base, `.panel.affixes` for `前綴` opens automatically.

## Driving it with browser

Preconditions:

- App is ready at `http://127.0.0.1:4173/` in Traditional Chinese with `#hero h1` equal to `想做哪件裝備？`.
- `底子`, `前綴`, and `後綴` buttons are initially `disabled`.

- **Switch category and pick class.** Only click the first tile if `.panel.classes` is closed. In `role="tablist"[aria-label="裝備大類"]`, click a category (for example `防具`); the first tile updates to `防具`. Click a class (for example `胸甲`). `底子` enables and `.panel.bases` opens.
- **Filter / expand bases (optional).** On armour classes, use `role="tablist"[aria-label="防禦類型"]` (`全部`, `純護甲`, `純閃避`, `純護盾`, etc.) to narrow bases. If present, click `看全部 <N> <量詞>` (`把`/`件`/`個`/`面`/`條`/`枚`/`顆`); more cards appear and the button changes to `只看高等底子`.
- **Pick base.** Click any `button.basecard` inside `.panel.bases`. `#hero h1` updates to the chosen base name, `#hero .now` shows `這件現在有的詞` (when Magic start is allowed), and `前綴` opens with `0 / <maxSide>`.
- **Search and add affix.** In `.panel.affixes`, optionally switch source chip (`一般`, `完美精髓`, `深淵`, `鮮血標記`) or type into `input[type="search"][aria-label="找前綴"]` (or `找後綴`). Click an unblocked affix; `.n.picked` appears, the tile badge updates to `1 / <maxSide>`, and `#hero ul` lists the target.
- **Adjust tier.** Inside `.n.picked`, click a tier button (for example `T1`) in `.tiers[role="group"][aria-label="最低接受階級"]` and confirm `aria-pressed="true"`. (Single-tier affixes hide `.tiers`.)
- **Switch base & remove affix.** Switch to `珠寶` → `珠寶` → a jewel base to confirm `/ 2` side limits and the drop warning (`這個底子出不了或放不下「...」，已經拿掉`) in `#hero .want p.bad:not([role="status"])`. Add a jewel affix, then click `button.x[aria-label^="移除"]` to confirm the badge returns to `0 / 2`.
- **Proof.** Capture a screenshot showing the chosen base name in `#hero h1`, selected targets in `#hero ul`, `.n.picked` with `.tiers`, and the updated `N / <maxSide>` badge.

## Gotchas

- Per-side caps come from `profile.rareLimits`: `3` on standard gear, `2` on jewels, and shifted caps (e.g. `4/2`, `5/1`, `2/3`) on certain special rings and amulets. Once a side is full (`mine.length >= maxSide`), `.panel.affixes` closes automatically instead of staying open.
- Blocked reasons in `.panel.affixes` include same mod-group conflicts, exclusive source limits (`一件只能有一條深淵詞`, `一件只能有一條完美精髓詞`, `一件只能有一條鮮血標記詞`), disabled mechanisms (`精髓`/`深淵揭示`/`鮮血標記`), and disabled individual currencies (`完美精髓`, the matching abyss bone, or all matching bloodvials).
- Item classes with no matching bases are filtered out before rendering `.panel.classes`.
- Quantifiers in `看全部 <N> <量詞>` vary by class: `把` (weapons), `件` (armour), `個` (quivers/foci), `面` (shields), `條` (amulets/belts), `枚` (rings), `顆` (jewels).
- At viewport widths of 760px and below, the canvas becomes a scrolling outline; desktop layout verification should use a viewport wider than 760px.
