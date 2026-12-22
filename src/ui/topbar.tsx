import { useEffect, useRef, useState } from 'react';
import { useWords } from '../i18n';
import { faqPathFor, HTML_LANG, type Locale } from '../i18n/locale';
import { Img } from './nodes';
import { rememberPlan } from './planLink';

const HAS_POPOVER = 'popover' in HTMLElement.prototype;

/** Offer the other language by its own name, so the button is readable to whoever needs it. */
const OTHER: Readonly<Record<Locale, readonly [Locale, string]>> = { zh: ['en', 'English'], en: ['zh', '中文'] };

/** Site-level bar: what is being made, the language, and sharing or resetting. Canvas controls stay in `#bar`. */
export function TopBar({ item, link, narrow, canUndo, onItem, onReset, onUndo, onLocale }: {
  item: { readonly name: string; readonly iconPath: string; readonly status: string } | null;
  /** URL of the current plan to send to others. */
  link: string;
  narrow: boolean;
  canUndo: boolean;
  onItem: () => void;
  onReset: () => void;
  onUndo: () => void;
  onLocale: (locale: Locale) => void;
}) {
  const { locale, m } = useWords();
  const menu = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState<{ link: string; ok: boolean } | null>(null);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(null), copied.ok ? 2000 : 6000);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied({ link, ok: true });
    } catch {
      // Clipboard access needs HTTPS and permission; the address bar always holds the same link.
      setCopied({ link, ok: false });
    }
  };
  const shown = copied?.link === link ? copied : null;

  const more = (
    <>
      {canUndo && <button onClick={onUndo}>{m.undo}</button>}
      {(item || !canUndo) && <button disabled={!item} onClick={onReset}>{m.startOver}</button>}
      <a className="btn" href={faqPathFor(locale)} onClick={() => rememberPlan(new URL(link).hash)}>{m.help}</a>
    </>
  );

  return (
    <header id="top">
      <b className="site"><img src="/favicon.svg" alt="" /><span>{m.site}</span></b>
      {!narrow && item && (
        <button className="item" title={m.toItem} onClick={onItem}>
          <Img path={item.iconPath} />
          <span>{item.name}</span>
          {item.status && <small>{item.status}</small>}
        </button>
      )}
      <div className="acts">
        <button className="copy" disabled={!item} onClick={copy}>{shown?.ok ? m.copied : m.copyLink}</button>
        <LanguageButton onLocale={onLocale} />
        {narrow && HAS_POPOVER ? (
          <>
            <button popoverTarget="top-menu">{m.menu}</button>
            <div id="top-menu" popover="auto" ref={menu}>{more}</div>
          </>
        ) : (
          more
        )}
      </div>
      <p role="status" className={shown && !shown.ok ? 'toast' : 'sr'}>
        {shown && (shown.ok ? m.linkCopied : m.copyBlocked)}
      </p>
    </header>
  );
}

export function LanguageButton({ onLocale }: { onLocale: (locale: Locale) => void }) {
  const [other, name] = OTHER[useWords().locale];
  return <button className="lang" lang={HTML_LANG[other]} onClick={() => onLocale(other)}>{name}</button>;
}
