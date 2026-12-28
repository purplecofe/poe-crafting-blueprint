export type Locale = 'zh' | 'en';

export const HTML_LANG: Readonly<Record<Locale, string>> = { zh: 'zh-Hant', en: 'en' };

const EN_PATH = '/en/';
const STORAGE_KEY = 'locale';

/** Each language has its own static page, so crawlers and link previews get the right one without running scripts. */
export const pathFor = (locale: Locale) => (locale === 'en' ? EN_PATH : '/');
export const faqPathFor = (locale: Locale) => `${pathFor(locale)}faq/`;
export const itemsPathFor = (locale: Locale) => `${pathFor(locale)}items/`;
/** Without the language path, a link opens in the language of whoever receives it. */
export const sharedSetUrl = (code: string) => `${location.origin}${itemsPathFor('zh')}?s=${code}`;
export const REPO_URL = 'https://github.com/purplecofe/poe-crafting-blueprint';

export interface Visit {
  readonly saved: string | null;
  readonly path: string;
  readonly languages: readonly string[];
  readonly userAgent: string;
}

/** The player's own choice, then the page they opened, then their browser. */
export function pickLocale({ saved, path, languages, userAgent }: Visit): Locale {
  if (saved === 'zh' || saved === 'en') return saved;
  if (`${path}/`.startsWith(EN_PATH)) return 'en';
  // Crawlers report English whatever page they index, so `/` must stay Chinese for them.
  if (/bot|crawl|spider/i.test(userAgent)) return 'zh';
  return (languages[0] ?? 'zh').toLowerCase().startsWith('zh') ? 'zh' : 'en';
}

// Storage throws when the browser blocks site data; the choice then lasts until the page closes.
export function initialLocale(): Locale {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(STORAGE_KEY);
  } catch {}
  return pickLocale({ saved, path: location.pathname, languages: navigator.languages, userAgent: navigator.userAgent });
}

export function saveLocale(locale: Locale): void {
  try {
    localStorage.setItem(STORAGE_KEY, locale);
  } catch {}
}
