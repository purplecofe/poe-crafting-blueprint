import { useEffect, useState } from 'react';
import { useWords } from '../i18n';
import { faqPathFor, HTML_LANG, itemsPathFor, pathFor, type Locale } from '../i18n/locale';
import { rememberedPlan, rememberPlan } from './planLink';
import { shortLink } from './shortLink';

const HAS_POPOVER = 'popover' in HTMLElement.prototype;

/** Offer the other language by its own name, so the button is readable to whoever needs it. */
const OTHER: Readonly<Record<Locale, readonly [Locale, string]>> = { zh: ['en', 'English'], en: ['zh', '中文'] };

/** What the bar can do while a route is on screen. */
interface PlannerActions {
  /** Full URL of the current plan. Copying shortens it. */
  readonly link: string;
  readonly hasItem: boolean;
  readonly canUndo: boolean;
  readonly onItem: () => void;
  readonly onSave: () => void;
  readonly onReset: () => void;
  readonly onUndo: () => void;
}

/**
 * Site-level bar: the two places of the site and the one main action. Everything else goes into the menu, so that the
 * bar stays the same width as features are added. Canvas controls stay in `#bar`.
 */
export function TopBar({ planner, onLocale }: { planner?: PlannerActions; onLocale: (locale: Locale) => void }) {
  const { locale, m } = useWords();
  const [copied, setCopied] = useState<{ link: string; result: 'short' | 'full' | 'blocked' } | null>(null);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(null), copied.result === 'short' ? 2000 : 6000);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = async (link: string) => {
    try {
      const short = shortLink(link);
      const text = short.then((s) => new Blob([s ?? link], { type: 'text/plain' }));
      // Started inside the click with a promise: Safari refuses a write that begins after a slow reply.
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': text })]);
      setCopied({ link, result: (await short) ? 'short' : 'full' });
    } catch {
      // Clipboard access needs HTTPS and permission; the address bar always holds the full link.
      setCopied({ link, result: 'blocked' });
    }
  };
  const shown = planner && copied?.link === planner.link ? copied.result : null;
  const leave = () => planner && rememberPlan(new URL(planner.link).hash);

  const more = (
    <>
      {planner && (
        <>
          <button disabled={!planner.hasItem} onClick={() => copy(planner.link)}>{shown && shown !== 'blocked' ? m.copied : m.copyLink}</button>
          <button disabled={!planner.hasItem} onClick={planner.onReset}>{m.startOver}</button>
        </>
      )}
      <LanguageButton onLocale={onLocale} />
      <a className="btn" href={faqPathFor(locale)} onClick={leave}>{m.help}</a>
    </>
  );

  return (
    <header id="top">
      <img className="logo" src="/favicon.svg" alt={m.site} />
      <nav className="tabs">
        {planner ? (
          <>
            <button aria-current="page" title={m.toItem} onClick={planner.onItem}>{m.library.routeTab}</button>
            <a href={itemsPathFor(locale)} onClick={leave}>{m.library.tab}</a>
          </>
        ) : (
          <>
            <a href={pathFor(locale) + rememberedPlan()}>{m.library.routeTab}</a>
            <a aria-current="page" href={itemsPathFor(locale)}>{m.library.tab}</a>
          </>
        )}
      </nav>
      <div className="acts">
        {planner?.canUndo && <button onClick={planner.onUndo}>{m.undo}</button>}
        {planner && <button className="save" disabled={!planner.hasItem} onClick={planner.onSave}>{m.library.save}</button>}
        {HAS_POPOVER ? (
          <>
            <button className="dots" popoverTarget="top-menu" aria-label={m.menu} title={m.menu}>⋯</button>
            <div id="top-menu" popover="auto">{more}</div>
          </>
        ) : (
          more
        )}
      </div>
      <p role="status" className={shown && shown !== 'short' ? 'toast' : 'sr'}>
        {shown && { short: m.linkCopied, full: m.fullLinkCopied, blocked: m.copyBlocked }[shown]}
      </p>
    </header>
  );
}

export function LanguageButton({ onLocale }: { onLocale: (locale: Locale) => void }) {
  const [other, name] = OTHER[useWords().locale];
  return <button className="lang" lang={HTML_LANG[other]} onClick={() => onLocale(other)}>{name}</button>;
}
