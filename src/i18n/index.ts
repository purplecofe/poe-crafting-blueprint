import { createContext, useContext } from 'react';
import { en } from './en';
import type { Locale } from './locale';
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
