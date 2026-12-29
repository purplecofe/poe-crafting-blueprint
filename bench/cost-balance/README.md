# Cost balance experiment

Cost mode first charged market prices only, so white bases and the player's time were free and the solver spent them
without limit: `phys_bow_4` averages 72 Divine but 46,599 actions and 45,583 bases. This folder compares fixes.
The app now uses the recommended one (`src/data/effort.ts`), and `tests/balanced-routes.test.ts` guards it.

- `run.ts`: the experiment, with the app's own solver and the independent Monte Carlo.
- `prices.json`: the poe.ninja snapshot used (2026-12-29). The test above reads it too.
- `results.json`: what each policy spends on nine goals. `hours` assumes 5 s per action and 20 s per white base.
  Both are assumptions; no measured source was found.

```bash
npx esbuild bench/cost-balance/run.ts --bundle --platform=node --format=esm --outfile=/tmp/cost-balance.mjs
node /tmp/cost-balance.mjs list
node /tmp/cost-balance.mjs prices prices.json              # fetch a new snapshot
node /tmp/cost-balance.mjs phys_bow_4 prices.json out.json # about 1 to 8 minutes a goal
```

## Result

| `phys_bow_4` | Divine | Actions | Bases |
|---|---:|---:|---:|
| Fewest actions | 880 | 156 | 20 |
| Money only (before) | 72 | 46,599 | 45,583 |
| A: time costs 10 Divine per hour | 283 | 1,297 | 1,045 |
| **A: time costs 30 Divine per hour** | **410** | **447** | **155** |
| B: least time within +50% of the cheapest | 101 | 21,900 | 20,838 |
| C: Greater orbs or better only | 72 | 46,105 | 45,086 |
| C: Perfect orbs only | 277 | 3,493 | 3,116 |

- **A, the generalized cost, is the recommendation.** Per action it adds `income * 5 s`; per fresh base, its price plus
  `income * 20 s`. Perfect orbs and omens then appear where they pay off.
- **B fails** because the cheapest route it is measured from is itself the unrealistic one.
- **C fails** because jewels have no higher tiers, so their targets become unreachable.
- The Monte Carlo agrees within 1.2% on money and actions. With prices off by up to 30%, keeping the old route costs at
  most 11% more at 40 Divine per hour (18% at 10). The two largest goals were left out of that check.
- The `holdout_*` goals follow published examples. The openings match them (Perfect Transmutation and Augmentation). On
  the amulet we Regal nearly every base, while the guide discards one without the key modifier. This is unresolved, and
  the holdouts had been seen before the default was picked.
