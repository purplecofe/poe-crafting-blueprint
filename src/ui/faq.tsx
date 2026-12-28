import { useEffect, useLayoutEffect, useState } from 'react';
import { isoDateOf } from '../data/loader';
import { LocaleProvider, WORDS, useWords } from '../i18n';
import { faqPathFor, HTML_LANG, initialLocale, pathFor, saveLocale } from '../i18n/locale';
import type { FaqItem, FaqPart, FaqTable } from '../i18n/zh';
import { rememberedPlan } from './planLink';
import { LanguageButton } from './topbar';

export const REPO_URL = 'https://github.com/purplecofe/poe-crafting-blueprint';
const LINKS = {
  issues: { href: `${REPO_URL}/issues`, name: 'GitHub Issues' },
  source: { href: REPO_URL, name: 'GitHub' },
} as const;

export function FaqPage() {
  const [locale, setLocale] = useState(initialLocale);
  const { m } = WORDS[locale];
  const [plan] = useState(rememberedPlan);
  const planner = pathFor(locale) + plan;
  useLayoutEffect(() => {
    document.documentElement.lang = HTML_LANG[locale];
    document.title = m.faq.title;
    history.replaceState(null, '', faqPathFor(locale) + location.search + location.hash);
  }, [locale, m]);
  // The browser looks for the linked question before React has drawn it.
  useEffect(() => {
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }, []);

  return (
    <LocaleProvider value={locale}>
      <header id="top">
        <a className="site" href={planner}><img src="/favicon.svg" alt="" /><span>{m.site}</span></a>
        <div className="acts">
          <a className="btn" href={planner}>{m.faq.planner}</a>
          <LanguageButton
            onLocale={(next) => {
              saveLocale(next);
              setLocale(next);
            }}
          />
        </div>
      </header>
      <Faq />
    </LocaleProvider>
  );
}

function Faq() {
  const { faq } = useWords().m;
  const { start, read, accuracy, missing, data, share } = faq;
  const meta = __DATA_META__;
  const upstreamDate = isoDateOf(meta.upstreamUpdatedAt);
  const entries = (items: Readonly<Record<string, FaqItem>>) => Object.entries(items);
  const contents = (id: string, title: string, items: Readonly<Record<string, FaqItem>> = {}) => (
    <li>
      <a href={`#${id}`}>{title}</a>
      <ul>{entries(items).map(([key, { q }]) => <li key={key}><a href={`#${key}`}>{q}</a></li>)}</ul>
    </li>
  );
  const section = (id: string, title: string, items: Readonly<Record<string, FaqItem>>) => (
    <section id={id}>
      <h2>{title}</h2>
      {entries(items).map(([key, { q, a }]) => (
        <article key={key} id={key}>
          <h3>{q}</h3>
          {a.map((part, i) => <Part key={i} part={part} />)}
        </article>
      ))}
    </section>
  );
  return (
    <div id="faq">
      <nav aria-label={faq.contents}>
        <ul>
          {contents('start', start.title, start.items)}
          {contents('read', read.title, read.items)}
          {contents('accuracy', accuracy.title, accuracy.items)}
          {contents('missing', missing.title)}
          {contents('share', share.title, share.items)}
        </ul>
      </nav>
      <main>
        <h1>{faq.heading}</h1>
        {section('start', start.title, start.items)}
        {section('read', read.title, read.items)}
        {section('accuracy', accuracy.title, accuracy.items)}
        <section id="missing">
          <h2>{missing.title}</h2>
          <Table table={missing} />
        </section>
        {section('share', share.title, share.items)}
        <footer id="data" className="data-foot">
          <span>{data.gameVersion} <b>{meta.gameVersion ?? data.unknown}</b></span>
          {upstreamDate && <span>{data.upstreamUpdated} <b>{upstreamDate}</b></span>}
          <span>{data.source} <b>{meta.source}</b></span>
          {meta.fromCache && <span>{data.fromCache}</span>}
        </footer>
      </main>
    </div>
  );
}

function Table({ table }: { table: FaqTable }) {
  const [[head], ...cells] = Object.entries(table.columns);
  return (
    <table>
      <thead>
        <tr>{Object.entries(table.columns).map(([key, name]) => <th key={key} scope="col">{name}</th>)}</tr>
      </thead>
      <tbody>
        {Object.entries(table.rows).map(([id, row]) => (
          <tr key={id}>
            <th scope="row">{row[head]}</th>
            {cells.map(([key, name]) => <td key={key} data-label={name}>{row[key]}</td>)}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Part({ part }: { part: FaqPart }) {
  const { m } = useWords();
  if (typeof part === 'string') return <p>{part}</p>;
  if ('link' in part) {
    const { href, name } = LINKS[part.link];
    return <p>{part.before}<a href={href} target="_blank" rel="noreferrer">{name}</a>{part.after}</p>;
  }
  if ('rows' in part) return <Table table={part} />;
  return (
    <ul className="colours">
      {Object.entries(m.helpColourList).map(([tone, [colour, meaning]]) => (
        <li key={tone}><i className={tone}>{colour}</i>{meaning}</li>
      ))}
    </ul>
  );
}
