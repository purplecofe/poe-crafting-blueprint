# Configure limits

Users can restrict allowed crafting mechanisms, cap the maximum currency orb tier, and adjust item level; each change re-solves the route.

## Sub-features

- `limits-toggle-mech` toggles `精髓`, `預兆`, `破裂石`, and `深淵揭示`.
- `limits-orb-tier` switches `通貨最高用到` between `一般`, `高階`, and `完美`.
- `limits-ilvl` updates item level (`物品等級`, range `1` to `86`) and drops incompatible affixes if needed.
- `limits-tile-summary` updates the `做法` tile subtitle to `全部可用` or `不用<disabled...>`.

## How to get to it (user POV)

- Click the `做法` tile in the top choice row (`.kids.choices`).

## Driving it with browser

Preconditions:

- App is ready at `http://127.0.0.1:4173/`.
- For re-solve verification, a base and at least one affix are already selected and solved.

- **Open limits panel.** Click button `做法`. `.panel.limits` appears.
- **Toggle mechanism.** Click button `破裂石`. Its `aria-pressed` flips from `true` to `false`, and the `做法` tile subtitle shows `不用破裂石`.
- **Change orb tier.** Click button `一般`. Its `aria-pressed` becomes `true`, while `高階` and `完美` become `false`.
- **Adjust item level.** Set the `物品等級` range slider to a lower value (e.g. `60`). The displayed bold level changes to `60`, and any affix requiring a higher ilvl is dropped with a warning in `#hero p.bad`.
- **Verify re-solve.** Wait for `role="status"` to finish recalculating.
- **Proof.** Record the updated `做法` subtitle, `aria-pressed` states, and post-re-solve `role="status"` text with a screenshot.

## Gotchas

- Disabling `精髓` or `深淵揭示` blocks adding new essence-only or abyss affixes in the picker.
- Changing item level while no base is selected updates `ilvl` without triggering a worker solve.
