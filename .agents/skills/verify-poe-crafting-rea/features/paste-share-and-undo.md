# Paste, share, and undo

Desktop users can paste a PoE2 item copied in-game (`Ctrl+C` or `Ctrl+Alt+C`) to populate a crafting plan, copy a shareable plan link, hydrate plans from URL hashes, reset with `重新開始`, and step back with `復原`.

## Sub-features

- `paste-import` listens for desktop (`!narrow`) `paste` events outside text inputs, parses PoE2 items (`importItem`), loads base/ilvl/picks, and shows `已貼上，讀到 N 條詞綴。` with an inline `復原` button in `#hero .want p[role="status"].ok` (plus any skipped mod lines in `#hero .want p.bad:not([role="status"])`).
- `paste-reject` rejects PoE1 items, Unique items, non-equipment, and unknown bases with specific Traditional Chinese/English messages in `#hero .want p.bad:not([role="status"])`.
- `share-copy` calls `POST /s` via `shortLink` to copy `/s/<code>`; when unavailable (as under `vite preview`), it falls back to copying the full `/` URL and announces the result in `#top p[role="status"]`.
- `hash-hydrate` restores `base`, `ilvl`, `mods`, `off`, `orb`, and `blue` from `location.hash` via `planFromHash`, showing `baseGone` or `affixesLost` warnings if outdated links no longer match.
- `reset-and-undo` resets the planner via `重新開始` (`onGo('', null)`), exposes `復原` in `#top` (and inline after paste), and restores the replaced history entry via `history.back()` + `popstate` (clearing the pending 300 ms `replaceState` timer first).

## How to get to it (user POV)

- On desktop empty state (`#hero .weapon.none`), press `Ctrl+V` (`⌘V` on macOS) anywhere outside text inputs.
- In `#top`, click `複製連結`, `重新開始`, or `復原` (visible when `canUndo` is true; on `<= 760px`, `重新開始`/`復原` live inside `#top-menu`).

## Driving it with browser

Preconditions:

- App is ready at `http://127.0.0.1:4173/` in Traditional Chinese on desktop (`> 760px`).

- **Reset & Undo.** With a solved plan (including `blue=` or `mods=` in `location.hash`), click `#top` `重新開始`. Verify `#hero h1` returns to `想做哪件裝備？` and `復原` appears in `#top`. Click `復原`; verify the previous plan and hash are restored and `復原` disappears.
- **Verify paste hint.** Click `重新開始` again and confirm `#hero .weapon.none` displays `Ctrl+V` (or `⌘V`) and `貼上裝備` with `先在遊戲裡按 Ctrl+C 或 Ctrl+Alt+C 複製`.
- **Paste rejection & import (when DOM scripting is available).** Dispatch a synthetic `ClipboardEvent('paste')` with a Unique item (`Rarity: Unique`) and confirm `#hero .want p.bad:not([role="status"])` reads `傳奇裝備的詞綴是固定的，沒辦法做。`. Dispatch a valid PoE2 Rare item (e.g. `Scale Mail` with `+200 to maximum Life`) and confirm `#hero h1` updates, `#hero .want p[role="status"].ok` reads `已貼上，讀到 N 條詞綴。` with an inline `復原` button, and clicking `復原` restores the previous state.
- **Copy link fallback.** On a plan with a base selected, click `#top button.copy` (`複製連結`). Under `vite preview`, confirm `POST /s` returns HTTP `404` and `#top p[role="status"]` displays `暫時無法產生短網址，已複製完整連結。` (in English: `Short links are unavailable right now, so the full link was copied.`).
- **Proof.** Record the exact `#hero .weapon.none`, `#top p[role="status"]`, and Reset/Undo before-and-after states with a screenshot.

## Gotchas

- The `POST /s` D1 short-link endpoint exists only on Cloudflare Pages; under local `vite preview`, HTTP `404` on `/s` is expected and exercises the full-link fallback path.
- Paste listening is disabled on narrow viewports (`<= 760px`), and `.hero .weapon.none` hides the `Ctrl+V` hint there.
- Isolated browser sandboxes that forbid `page.evaluate` / `DataTransfer` cannot synthesize `ClipboardEvent('paste')`; in that environment, verify the hint live and rely on `tests/item-text.test.ts` for parser coverage.
- Always scope paste confirmation to `#hero .want p[role="status"].ok` and copy toast to `#top p[role="status"]`, separate from the solver status (`#hero .want p[role="status"]:not(.ok)`).
- Short-link API requests always send the `/` path fragment (without `/en/`) so shared links open in the recipient's language.
