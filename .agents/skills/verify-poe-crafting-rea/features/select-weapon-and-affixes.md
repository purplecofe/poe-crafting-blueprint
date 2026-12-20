# Select weapon and affixes

Users choose a weapon class, a weapon base, and up to 3 prefix and 3 suffix target affixes (with minimum tier requirements) to define their crafting goal.

## Sub-features

- `select-class` opens the weapon class panel and enables the base tile.
- `select-base` chooses a weapon base (from top bases or expanded full list) and updates `#hero h1`.
- `select-affix` adds a prefix or suffix target affix from the picker panel.
- `select-remove-affix` removes a picked affix and updates the count badge (`N / 3`).
- `select-base-carry` switches bases and displays the drop warning if a previously selected affix cannot roll on the new base.

## How to get to it (user POV)

- Click the `武器 選一種` tile in the top choice row (`.kids.choices`).
- After picking a class, the `底子` tile opens automatically; it can also be reopened by clicking the `底子` tile.
- After picking a base, the `前綴` tile opens automatically; `後綴` can be opened by clicking its tile.

## Driving it with browser

Preconditions:

- App is ready at `http://127.0.0.1:4173/` with `#hero h1` equal to `想做哪把武器？`.
- `底子`, `前綴`, and `後綴` buttons are initially disabled.

- **Open classes.** On initial load, `.panel.classes` is already expanded by default (`open === 'class'`). Only click `武器 選一種` if `.panel.classes` is not visible; otherwise clicking it toggles the panel closed.
- **Pick class.** Click a class button (for example `雙手劍` or `弓`). `底子` becomes enabled and `.panel.bases` opens.
- **Expand bases (optional).** Click `看全部 <N> 把` if present. More base cards appear and the button changes to `只看高等底子`.
- **Pick base.** Click any base card inside `.panel.bases`. `#hero h1` updates to the chosen base's Chinese name, and `前綴` opens.
- **Add affix.** Inside the affix picker panel, click an unblocked affix. `#hero ul` lists the chosen affix and the `前綴` tile updates to `1 / 3`.
- **Proof.** Capture a screenshot showing the chosen weapon name in `#hero h1`, the selected affix listed under `#hero ul`, and the updated `1 / 3` badge.

## Gotchas

- Affixes that conflict with an already chosen affix, exceed 3 per side, or require a disabled mechanism (`精髓` / `深淵揭示`) are blocked in the picker with a Traditional Chinese reason.
- Selecting a weapon class with no matching bases is filtered out automatically.
- At viewport widths of 760px and below, the canvas switches to a scrolling outline layout; desktop verification should use a viewport wider than 760px.
