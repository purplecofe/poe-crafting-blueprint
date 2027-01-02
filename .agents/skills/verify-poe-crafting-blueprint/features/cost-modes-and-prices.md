# Cost modes and prices

Users choose between four optimization modes (`平衡` by default, `省錢`, `省時`, and `最少手數`), switch displayed currency units (`Ex`, `Div`, `C`), enter a trade-site base price, refresh poe.ninja prices, and automatically fall back to `最少手數` if `/api/prices` fails.

## Sub-features

- `mode-switch` switches between `最少手數`, `省錢`, `平衡`, and `省時` inside `role="group"][aria-label="模式與價格"]`, syncing `mode=` in `location.hash` (`平衡` omitted as default).
- `price-unit` switches `花費顯示單位` (`崇高石 (Ex)`, `神聖石 (Div)`, `混沌石 (C)`) and persists `poe2_price_unit_v1` in `localStorage`.
- `base-price` edits `#base-price-input` (`一件<base>價格`) and `select[aria-label="底材價格單位"]`, syncing `baseprice=` in `location.hash` (omitted when default `1` Ex on a fresh base).
- `price-refresh` triggers `GET /api/prices` via `更新市價` and displays league exchange rates (`<league>・1 Div = <ex> Ex = <c> C`).
- `price-fallback` automatically switches to `最少手數` when `/api/prices` returns HTTP `502` with no cached snapshot, showing `.mode-hint.fallback` and a `重試市價` button that recovers once prices succeed.
- `own-price-warning` displays `ownPriceMissing` (`還沒填同樣這件…的價格`) with a `填價格` button when solving an own Magic/Rare item in cost mode without an entered price and `bases >= 0.05`.

## How to get to it (user POV)

- Click the rightmost tile in `.kids.choices` (`平衡` by default; label matches the active mode).
- In `最少手數` mode, `.mode-hint` in `#hero` also offers `改用平衡模式` (or `重試市價` after fallback).
- On own Magic/Rare starts without an entered base price, `#hero .want .mode-hint` offers `填價格`.

## Driving it with verify-app.mjs

Preconditions:

- `verify-app.mjs start --run-id <id> --prices fixture --locale zh` succeeded and `doctor` exited `0`.
- A base and 1–2 common affixes are selected and solved (see `select-item-and-affixes.md`).

- **Verify default Balanced cost mode.** Run `node .agents/skills/verify-poe-crafting-blueprint/scripts/verify-app.mjs snapshot --run-id <id>`. Confirm the mode tile shows `平衡` and `Ex · Verify Fixture`, `hero.solverStatus` shows `平均花費`, and `shop.total` shows `預估總花費`.
- **Switch display unit.** Click the `平衡` tile (`click --name "平衡" --within ".choices" --run-id <id>`), then click `神聖石 (Div)` (`click --name "神聖石 (Div)" --within ".panel.mode-panel" --run-id <id>`). Confirm `hero.solverStatus` and `shop.total` switch to `Div` and `storage --get poe2_price_unit_v1` returns `"divine"`. Switch back to `崇高石 (Ex)`.
- **Edit base price and mode.** Run `fill --selector "#base-price-input" --value "50" --blur --run-id <id>`, select `混沌石 (C)` via `select --name "底材價格單位" --value "chaos" --run-id <id>`, and click `省錢` inside `[aria-label="模式與價格"]`. Wait for `wait --solved --hash "mode=thrifty" --run-id <id>` and confirm `hash` includes `baseprice=50c`.
- **Switch to Fewest uses (`steps`).** Click `最少手數` inside `[aria-label="模式與價格"]` and run `wait --solved --hash "mode=steps" --run-id <id>`. Confirm `hero.solverStatus` shows `平均 ... 手做成`, `.shop .shop-total` disappears, and `hero.modeHint` mentions `最少手數` with `改用平衡模式`.
- **Exercise `/api/prices` 502 fallback & recovery.** Clear `localStorage` (`storage --clear --run-id <id>`), switch harness mode (`prices --mode error --run-id <id>`), and `goto "/"` (wait ready, pick a base + affix). Confirm `hero.modeHint` shows `暫時無法載入 poe.ninja 市價，已自動改用「最少手數」模式` and `重試市價`. Switch back (`prices --mode fixture --run-id <id>`), click `重試市價`, and wait `--solved` to confirm recovery to `平衡` cost mode.
- **Proof.** Capture `snapshot --out artifacts/verify-<id>/cost-modes.json`, `screenshot --out artifacts/verify-<id>/cost-modes.png`, and `console --run-id <id>` (noting only the intentional `502` on `/api/prices` during the fallback check).

## Gotchas

- Under plain `vite preview` without this harness, `/api/prices` returns `404` and silently triggers fallback to `最少手數`. Always use `verify-app.mjs` with `--prices fixture` (or `--prices live`) when verifying cost mode.
- `poe2_prices_v1` stays fresh in `localStorage` for 30 minutes (`FRESH_MS`). Clear `localStorage` before testing the no-cache `502` fallback path.
- `fixtures/prices.json` covers all 131 canonical materials at the `/api/prices` boundary (`updatedAt` refreshed on every request). Use `--prices live` when testing real poe.ninja response parsing.
- `PriceInput` passes changes to the planner as valid numbers are typed and resets invalid/empty text on blur; pass `--blur` when filling `#base-price-input`.
- On `RARE_ONLY_BASES` or goals keeping a held-only modifier, `#base-price-input` is hidden because restarting is disabled.
