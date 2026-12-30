import { readFileSync } from 'node:fs';
import { en } from '../i18n/en';
import { zh } from '../i18n/zh';

/** The FAQ and the item library only differ in name and address, so each language has one page for both. Null for other pages. */
export function pageHtml(path: string): string | null {
  const [found, english, page] = /^\/(en\/)?(faq|items)\/index\.html$/.exec(path) ?? [];
  if (!found) return null;
  const m = english ? en : zh;
  const { title, description } = page === 'faq' ? m.faq : m.library;
  const words: Record<string, string> = { page, title, description };
  return readFileSync(`src/pages/${english ? 'en' : 'zh'}.html`, 'utf8').replace(/\{(page|title|description)\}/g, (_, key) => words[key]);
}
