import { createContext, useContext, useLayoutEffect, useState } from 'react';
import { en } from './en';
import { HTML_LANG, initialLocale, saveLocale, type Locale } from './locale';
import { zh } from './zh';

/** Chinese defines what there is to say; a catalog that misses a message does not compile. */
export type Messages = typeof zh;

/** Game names and modifier text come from the data, which holds both languages side by side. */
export interface Words {
  readonly locale: Locale;
  readonly m: Messages;
  readonly nameOf: (x: { readonly name: string; readonly nameZh?: string }) => string;
  readonly textOf: (x: { readonly text: string; readonly textZh?: string }) => string;
}

export const WORDS: Readonly<Record<Locale, Words>> = {
  zh: { locale: 'zh', m: zh, nameOf: (x) => x.nameZh ?? x.name, textOf: (x) => x.textZh ?? x.text },
  en: { locale: 'en', m: en, nameOf: (x) => x.name, textOf: (x) => x.text },
};

const LocaleContext = createContext<Locale>('zh');
export const LocaleProvider = LocaleContext.Provider;
export const useWords = () => WORDS[useContext(LocaleContext)];

/** The language of a page and how to change it. Keeps the title in step, and the address of pages that give a `pathOf`. */
export function usePageLocale(titleOf: (m: Messages) => string, pathOf?: (locale: Locale) => string) {
  const [locale, setLocale] = useState(initialLocale);
  const title = titleOf(WORDS[locale].m);
  const path = pathOf?.(locale);
  useLayoutEffect(() => {
    document.documentElement.lang = HTML_LANG[locale];
    document.title = title;
    if (path) history.replaceState(null, '', path + location.search + location.hash);
  }, [locale, title, path]);
  const change = (next: Locale) => {
    saveLocale(next);
    setLocale(next);
  };
  return [locale, change] as const;
}
