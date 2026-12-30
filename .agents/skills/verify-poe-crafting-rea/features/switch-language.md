# Switch language

Users can switch between Traditional Chinese and English at any time on both the planner and FAQ pages. On the planner, the plan, solved route, open menus, follow-along progress, and on-screen anchor stay as they are without re-solving.

## Sub-features

- `lang-default` picks `localStorage.locale` first, then `/en/` path, then crawler UA (`/` → `zh`), then `navigator.languages[0]` (`zh*` → `zh`, otherwise `en`).
- `lang-switch` updates all copy, `<html lang>` (`zh-Hant` ↔ `en`), `document.title`, FAQ/version links (`/faq/` ↔ `/en/faq/`), and the URL path (`/` ↔ `/en/` after a 300 ms debounce on the planner).
- `lang-keep` preserves picks, held Magic mods, limits, open panels, expanded situations/filters, and follow-along progress (`trail`), anchoring `.situation.active .n` (or the nearest centered `.n`) without spawning a new worker.
- `lang-link` passes a `/` URL to `複製連結` / `Copy link` even while on `/en/`, so recipients open the link in their own language.
- `lang-faq` switches `/faq/` ↔ `/en/faq/` **synchronously** inside `useLayoutEffect`, keeping the remembered plan link (`/#...` ↔ `/en/#...`).

## How to get to it (user POV)

- Click `English` or `中文` (`button.lang`) in `#top`. It remains directly visible outside `#top-menu` on narrow screens (`<= 760px`).

## Driving it with browser

Preconditions:

- For `lang-keep`, a route has finished solving and follow-along is at `已做 1 手` (or later).

- **First-visit & preference check (`lang-default`).** Clear `localStorage.removeItem('locale')` (when script evaluation is available) and open `/en/` or `/`. Click `button.lang` (`中文`), wait 450 ms, verify `location.pathname === '/'`, `<html lang="zh-Hant">`, and `#hero h1` === `想做哪件裝備？`. Revisit `/en/` and wait 450 ms to verify the saved preference overrides `/en/`.
- **Switch while following along (`lang-switch`, `lang-keep`).** When allowed by the browser tool, wrap `window.Worker` to assert count does not increase, and record `beforeTop = document.querySelector('.situation.active .n').getBoundingClientRect().top`. Click `button.lang` (`English`). Immediately verify `|afterTop - beforeTop| <= 2`, `#bar > span[role="status"]` reads `1 use done`, `<html lang="en">`, `document.title === 'PoE Blueprint | PoE2 Crafting Route Planner'`, and `document.body.innerText.replace('中文', '')` contains no Han characters (`/[\p{Script=Han}]/u`). Wait 450 ms and verify `location.pathname === '/en/'`, `location.hash` is unchanged, and `#top a.btn` `href` ends with `/en/faq/`.
- **Copy link from `/en/` (`lang-link`).** Click `#top button.copy` (`Copy link`). On `vite preview` (no `/s` backend), `#top p[role="status"]` confirms fallback full-link copy (`Short links are unavailable right now, so the full link was copied.`). When clipboard spying is available, confirm the copied URL uses pathname `/` with the same hash.
- **FAQ language switch (`lang-faq`).** On `/faq/`, click `button.lang` (`English`) and immediately confirm `location.pathname === '/en/faq/'`, `<html lang="en">`, and `Back to planner` `href` starts with `/en/#`.
- **Narrow layout check.** At `375×812`, verify `button.lang` stays directly visible in `#top`, open each mutually exclusive `.choices` panel (`class`, `base`, `P`, `S`, `limits`) one by one in both Chinese and English, and confirm no horizontal overflow.
- **Proof.** Capture the same follow-along step in both languages, plus zero console errors.

## Gotchas

- On the planner, `history.replaceState` for `/` ↔ `/en/` runs inside a **300 ms debounce** (`linkTimer`). Reading `location.pathname` immediately after clicking `button.lang` shows the old path; wait ~350–450 ms. `<html lang>` and `document.title` update right away, and `/faq/` ↔ `/en/faq/` updates pathname synchronously in `useLayoutEffect`.
- `localStorage.locale` overrides the URL path on subsequent visits; clear it to test fresh visits.
- `.choices` pickers are mutually exclusive (only one of `class`, `base`, `P`, `S`, `limits` can be open at a time), so test them sequentially at 375 px.
- Wait for smooth scrolling or glide transitions to settle before measuring `.situation.active .n` top position.
- Some isolated browser sandboxes forbid `page.evaluate` / `localStorage` / `window.Worker` wrapping; in that case report those assertions as sandbox-limited and verify all observable DOM/URL/layout checks directly.
