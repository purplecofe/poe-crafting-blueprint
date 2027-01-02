# Switch language and FAQ

Users can switch between Traditional Chinese and English on both the planner and FAQ pages without re-solving or losing follow-along progress, inspect the dataset version badge, read `/faq/` or `/en/faq/`, and return to their remembered plan.

## Sub-features

- `lang-default` selects locale in order: `localStorage.locale` → `/en/` path → crawler UA (`/` → `zh`) → `navigator.languages[0]` (`zh*` → `zh`, otherwise `en`).
- `lang-switch-and-keep` toggles all UI copy, `<html lang>` (`zh-Hant` ↔ `en`), `document.title`, `href` links, and planner path (`/` ↔ `/en/` after 300 ms debounce) while keeping picks, open panels, follow-along `trail`, and screen anchor without spawning a new Web Worker.
- `lang-narrow-layout` keeps `button.lang` visible outside `#top-menu` at `375×812` and displays each `.choices` panel cleanly without horizontal overflow.
- `data-version-badge` renders bottom-right `a.data-ver` (`PoE2 <version>` or `資料同步 <date>`) linking to `/faq/#data` or `/en/faq/#data`.
- `faq-pages` renders `#faq h1`, TOC `<nav>` (27 links), currency table (6 rows), missing/limitations table (11 rows), `#data` footer, synchronous `/faq/` ↔ `/en/faq/` switching, and remembered plan links via `sessionStorage` (`回到做裝` / `Back to planner`).

## How to get to it (user POV)

- Click `English` or `中文` (`button.lang`) in `#top` on either the planner or FAQ page.
- Open FAQ via `說明` (`#top a.btn`; inside `#top-menu` at `<= 760px`) or the bottom-right `a.data-ver` badge.

## Driving it with verify-app.mjs

Preconditions:

- `verify-app.mjs start --run-id <id> --prices fixture --locale zh` succeeded and `doctor` exited `0`.

- **Default locale precedence.** Clear `localStorage` (`storage --clear --run-id <id>`), run `goto "/en/" --run-id <id>`, wait `--pathname "/en/"`, and confirm `lang: "en"` and `hero.h1: "What do you want to craft?"`. Click `中文`, wait `--pathname "/"`, confirm `lang: "zh-Hant"`, then revisit `/en/` and wait `--pathname "/"` to confirm saved preference wins.
- **Switch while following along without re-solving.** On a solved plan with follow-along at `已做 1 手`, instrument `window.Worker` count via `eval --expr "(() => { const W = window.Worker; window.__w = 0; window.Worker = class extends W { constructor(...a) { window.__w++; super(...a); } }; return true; })()" --run-id <id>` (before triggering the switch), record `beforeTop` of `.situation.active .n`, click `English` (`click --name "English" --within "#top" --run-id <id>`). Immediately check `bar.status === "1 use done"`, `lang === "en"`, `eval --expr "window.__w"` is `0`, `|afterTop - beforeTop| <= 2`, and `document.body.innerText.replace('中文', '')` has no Han characters. Run `wait --pathname "/en/" --run-id <id>` and confirm `hash` is unchanged and `dataVersion.href === "/en/faq/#data"`.
- **Copy link from `/en/`.** Click `Copy link` in `#top` and confirm `clipboard --run-id <id>` contains pathname `/` (not `/en/`) with the same hash.
- **Check FAQ & synchronous language switch.** Verify `dataVersion.text` matches `PoE2 <version>` and click `Help` (`#top a.btn`). Confirm `snapshot` shows `page: "faq"`, `pathname: "/en/faq/"`, `faq.tocLinks === 27`, currency table has `6` rows, limitations table has `11` rows, `faq.dataFooter` lists PoE2 game version and source, and `faq.backHref` starts with `/en/#base=`. Click `中文` in `#top` and immediately verify `pathname === "/faq/"`, `lang === "zh-Hant"`, `faq.h1 === "使用說明與常見問題"`, and `faq.backHref` starts with `/#base=`. Click `回到做裝` to verify the plan restores.
- **Check narrow layout (`375×812`).** Run `viewport 375x812 --run-id <id>`. Confirm `button.lang` is directly visible outside `#top-menu`, open each `.choices` panel one by one in both Chinese and English, and assert `document.documentElement.scrollWidth <= window.innerWidth` via `eval`.
- **Proof.** Capture `screenshot --out artifacts/verify-<id>/en-follow.png`, `screenshot --out artifacts/verify-<id>/en-faq.png`, and `snapshot --out artifacts/verify-<id>/faq.json`.

## Gotchas

- On the planner, `/` ↔ `/en/` updates after a **300 ms debounce** (`linkTimer`); use `wait --pathname` instead of asserting immediately. On `/faq/`, `useLayoutEffect` updates `/faq/` ↔ `/en/faq/` **synchronously**.
- `localStorage.locale` overrides `/en/` on subsequent loads; clear `localStorage` before checking fresh first-visit behavior.
- `sessionStorage` stores the remembered plan hash only when clicking `說明` / `Help` or `a.data-ver`; navigating directly to `/faq/` clears no plan but has an empty return hash if none was stored in that tab.
- `.choices` panels are mutually exclusive on narrow screens; test them one at a time.
- When `public/data/poe2-weapons.json` has `fromCache: true`, `#data` prints an extra cache notice.
