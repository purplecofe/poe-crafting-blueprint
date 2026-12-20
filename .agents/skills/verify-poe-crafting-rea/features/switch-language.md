# Switch language

Users can switch between Traditional Chinese and English at any time. The plan, solved route, follow-along progress and place on screen stay as they are.

## Sub-features

- `lang-default` opens `/` in the browser language and `/en/` in English, unless a choice was saved before.
- `lang-switch` changes all text, `<html lang>`, `document.title` and the path (`/` or `/en/`).
- `lang-keep` keeps picks, expanded situations and the follow-along step, and does not solve again.
- `lang-link` copies a link on `/` in both languages, so it opens in the recipient's language.

## How to get to it (user POV)

- Click `English` or `中文` in the top bar. It is visible on narrow screens too.

## Driving it with browser

Preconditions:

- A route has finished solving and follow-along is at step 2 or later.

- **Count workers.** Wrap `window.Worker` before switching; the count must not change.
- **Switch.** Click `button.lang`. The top position of `.situation.active .n` moves by at most a pixel or two, and the step count in `#bar` is the same number.
- **Check the text.** In English, `document.body.innerText` contains no Chinese except `中文` on the switch itself.
- **Check the layout.** At 375px, `document.documentElement.scrollWidth` equals the viewport width with every picker open.
- **Proof.** Capture the same step in both languages, plus zero console errors.

## Gotchas

- The choice is saved in `localStorage.locale` and wins over the path. Clear it to test first visits.
- Wait for smooth scrolling to stop before measuring positions on narrow screens.
