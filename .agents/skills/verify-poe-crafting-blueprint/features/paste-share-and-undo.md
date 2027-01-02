# Paste, share, and undo

Desktop users can paste a PoE2 item copied in-game (`Ctrl+C` or `Ctrl+Alt+C`) to populate targets or a Rare start, hydrate plans from URL hashes, copy shareable links with graceful fallback when `/s` is unavailable, reset with `重新開始`, and step back with `復原`.

## Sub-features

- `paste-import` handles desktop (`!narrow`) `paste` events outside text inputs via `importItem`: Normal/Magic items load as targets (`#hero .want p[role="status"].ok` reads `已貼上，讀到 N 條詞綴。` with inline `復原`), and Rare items load as Rare starts (handling catalyst quality scaling and unread lines).
- `paste-reject-and-lock` rejects PoE1 items, Unique items, unidentified items, non-equipment, and unknown bases in `#hero .want p.bad:not([role="status"])`, while corrupted/mirrored/sanctified items import their modifiers as targets with an `itemLocked` warning.
- `hash-hydrate` restores `base`, `ilvl`, `mods`, `need`, `off`, `orb`, `blue`, `rare`, `runes`, `mode`, and `baseprice` from `location.hash`, warning on invalid links (`baseGone`, `affixesLost`).
- `share-copy` posts the `/` plan fragment to `POST /s` via `shortLink`; when `/s` returns HTTP `404` locally, it copies the full `/` URL to the clipboard and shows `暫時無法產生短網址，已複製完整連結。` in `#top p[role="status"]`.
- `reset-and-undo` clears the plan via `重新開始` (`onGo('', null)`), exposes `復原` in `#top` (and inline after paste), and restores the previous history entry via `history.back()` + `popstate` after clearing the pending 300 ms `replaceState` timer.

## How to get to it (user POV)

- On desktop empty state (`#hero .weapon.none`), press `Ctrl+V` (`⌘V` on macOS) anywhere outside editable text fields.
- In `#top`, click `複製連結`, `重新開始`, or `復原` (inside `#top-menu` on `<= 760px`).

## Driving it with verify-app.mjs

Preconditions:

- `verify-app.mjs start --run-id <id> --prices fixture --locale zh --viewport 1440x900` succeeded and `doctor` exited `0`.

- **Verify paste hint.** On empty `/`, confirm `snapshot` shows `Ctrl+V` or `⌘V` and `貼上裝備` inside `#hero .weapon.none`.
- **Test paste rejection.** Run `node .agents/skills/verify-poe-crafting-blueprint/scripts/verify-app.mjs paste --text $'Item Class: Helmets\nRarity: Unique\nStarlight Crown\n--------\nItem Level: 80' --run-id <id>`. Confirm `hero.badNotes` contains `傳奇裝備的詞綴是固定的，沒辦法做。`.
- **Test valid Rare paste & inline Undo.** Run `paste --text $'Item Class: Body Armours\nRarity: Rare\nDoom Shell\nScale Mail\n--------\nItem Level: 82\n--------\n+200 to maximum Life' --run-id <id>`. Confirm `hero.h1` updates, `hero.pasteStatus` reads `已貼上，讀到 ... 條詞綴。`, and `#top` shows `復原`. Click `復原` to restore the empty state and confirm `復原` disappears.
- **Test URL hash hydration & invalid base warning.** Run `goto "/#base=Items/Unknown/Missing&ilvl=82" --run-id <id>` and confirm `hero.badNotes` contains `找不到連結裡的底子，請重新選一個。`. Then navigate to a valid hash (e.g. `goto "/#base=Items/Weapons/TwoHandWeapons/Bows/FourBow6Endgame&ilvl=82&mods=LocalIncreasedPhysicalDamagePercent7&mode=steps" --run-id <id>`), wait `--solved`, and confirm it loads the bow and solves.
- **Test Copy link fallback (`POST /s` → `404`).** Click `複製連結` (`click --name "複製連結" --within "#top" --run-id <id>`). Confirm `top.toast` reads `暫時無法產生短網址，已複製完整連結。`, and `clipboard --run-id <id>` returns a full `http://127.0.0.1:<port>/#base=...` URL (using pathname `/` even from `/en/`).
- **Test `重新開始` & `復原`.** Click `重新開始` in `#top`; confirm `hero.h1` returns to `想做哪件裝備？` and `復原` appears. Click `復原`; confirm the bow plan and `hash` return and `復原` disappears.
- **Proof.** Capture `snapshot --out artifacts/verify-<id>/paste-share-undo.json`, `screenshot --out artifacts/verify-<id>/paste-share-undo.png`, and `console --run-id <id>` (disclosing the expected `POST /s` HTTP `404`).

## Gotchas

- `POST /s` is intentionally unmounted in `verify-app.mjs`; HTTP `404` on `/s` tests the local full-link fallback path, not Cloudflare D1 persistence.
- Paste listening is disabled on narrow viewports (`<= 760px`), and `.hero .weapon.none` hides the shortcut hint there.
- Scope paste confirmation to `#hero .want p[role="status"].ok` (`hero.pasteStatus` in `snapshot`) and copy toast to `#top p[role="status"]` (`top.toast`).
- `history.replaceState` runs on a 300 ms debounce; wait with `wait --hash` before navigating or asserting URL parameters.
- Short-link generation always strips `/en/` so shared links open in the recipient's own language.
