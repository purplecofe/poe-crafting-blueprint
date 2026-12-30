# FAQ and data version

Users can inspect the synced PoE2 dataset version from the planner corner badge and open the standalone static FAQ page (`/faq/` or `/en/faq/`) for usage guides, supported currencies, known limitations, and dataset metadata while preserving their current plan.

## Sub-features

- `data-version-badge` displays `a.data-ver` (e.g. `PoE2 1.0.1.1.2` or sync date) in the bottom-right corner linking to `/faq/#data` (or `/en/faq/#data`).
- `faq-content` renders `#faq h1`, sticky TOC `<nav>`, start/read/accuracy/share sections, supported currencies table (`基礎通貨`, `精髓`, `預兆`, `深淵骨頭`, `熔爐標記`, `鮮血標記`), missing/limitations table (11 rows), and `#data` footer (`PoE2 遊戲版本`, `RePoE 上游更新`, `資料來源`).
- `faq-remember-plan` stores the current `location.hash` in `sessionStorage` when clicking `說明` or `a.data-ver`, so `回到做裝` (`Back to planner`) restores the player's plan.
- `faq-locale-switch` switches `/faq/` ↔ `/en/faq/` synchronously on `button.lang` click while updating `<html lang>`, `document.title`, and the return-to-planner link.

## How to get to it (user POV)

- Click `說明` (`#top a.btn`; inside `#top-menu` on `<= 760px`) or the bottom-right `a.data-ver` badge.

## Driving it with browser

Preconditions:

- App is ready at `http://127.0.0.1:4173/` in Traditional Chinese with a solved plan (so `location.hash` starts with `#base=`).

- **Check version badge.** Confirm bottom-right `a.data-ver` is visible with text matching `PoE2 <version>` (or `資料同步 <date>`) and `href="/faq/#data"`.
- **Open FAQ.** Click `#top a.btn` (`說明`). Confirm `location.pathname === '/faq/'`, `#faq h1` reads `使用說明與常見問題`, TOC nav links are present (22 links), table 1 lists all 6 currency kinds (`基礎通貨`, `精髓`, `預兆`, `深淵骨頭`, `熔爐標記`, `鮮血標記`), table 2 lists limitations (header + 11 rows), `#data` footer displays `PoE2 遊戲版本` and `資料來源`, and `#top a.btn` (`回到做裝`) `href` starts with `/#base=`.
- **Switch language synchronously.** Click `button.lang` (`English`) on `/faq/`. Without waiting 300 ms, confirm `location.pathname === '/en/faq/'`, `<html lang="en">`, `#faq h1` reads `Help and FAQ`, and `Back to planner` `href` starts with `/en/#base=`.
- **Return to planner.** Switch back to `中文` (`/faq/`) and click `回到做裝`. Confirm the planner opens with the remembered `#base=...` plan and `#hero h1` restored.
- **Proof.** Capture a screenshot of `/en/faq/` (or `/faq/`) and record the exact `#data` footer text and return link `href`.

## Gotchas

- Unlike the planner's 300 ms debounce, `FaqPage` updates `/faq/` ↔ `/en/faq/` **synchronously** inside `useLayoutEffect`.
- `sessionStorage` throws in restricted privacy contexts; `rememberPlan` / `rememberedPlan` swallow errors and fall back to `/` without a plan hash.
- When `public/data/poe2-weapons.json` was synced from a local cache (`fromCache: true`), `#data` displays an extra cache notice.
- `vite.config.ts` bakes `__DATA_META__` at build time, so rebuild (`npm run build`) before checking updated version badges in `vite preview`.
