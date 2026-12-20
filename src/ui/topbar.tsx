import { useEffect, useRef, useState, type MouseEvent, type RefObject } from 'react';
import { useWords } from '../i18n';
import { HTML_LANG, type Locale } from '../i18n/locale';
import { Img } from './nodes';

const HAS_POPOVER = 'popover' in HTMLElement.prototype;
const REPO_URL = 'https://github.com/purplecofe/poe-crafting-blueprint';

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
  const [other, otherName] = OTHER[locale];
  const help = useRef<HTMLDialogElement>(null);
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
      {canUndo && !item ? (
        <button onClick={onUndo}>{m.undo}</button>
      ) : (
        <button disabled={!item} onClick={onReset}>{m.startOver}</button>
      )}
      <button
        onClick={() => {
          if (HAS_POPOVER) menu.current?.hidePopover();
          help.current?.showModal();
        }}
      >
        {m.help}
      </button>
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
        <button className="lang" lang={HTML_LANG[other]} onClick={() => onLocale(other)}>{otherName}</button>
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
      <Help dialog={help} narrow={narrow} />
    </header>
  );
}

function Help({ dialog, narrow }: { dialog: RefObject<HTMLDialogElement | null>; narrow: boolean }) {
  const { m } = useWords();
  // Safari has no `closedby`, so close on backdrop clicks by hand there.
  const backdrop = (e: MouseEvent<HTMLDialogElement>) => {
    if ('closedBy' in HTMLDialogElement.prototype || e.target !== e.currentTarget) return;
    const r = e.currentTarget.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) e.currentTarget.close();
  };
  return (
    <dialog id="help" ref={dialog} closedby="any" aria-labelledby="help-title" onClick={backdrop}>
      <form method="dialog">
        <h2 id="help-title">{m.help}</h2>
        <button>{m.close}</button>
      </form>
      <h3>{m.helpHow}</h3>
      <p>{m.helpHowText}</p>
      {!narrow && <p>{m.helpCanvas}</p>}
      <h3>{m.helpColours}</h3>
      <ul>
        {Object.entries(m.helpColourList).map(([tone, [colour, meaning]]) => (
          <li key={tone}><i className={tone}>{colour}</i>{meaning}</li>
        ))}
      </ul>
      <h3>{m.helpOdds}</h3>
      <p>{m.disclaimer}</p>
      <p>{m.helpDisclaimer}</p>
      <h3>{m.helpSharing}</h3>
      <p>{m.helpSharingText}</p>
      <h3>{m.helpReport}</h3>
      <p>
        {m.helpReportText[0]}
        <a href={`${REPO_URL}/issues`} target="_blank" rel="noreferrer">GitHub Issues</a>
        {m.helpReportText[1]}
      </p>
      <p>
        {m.helpSource[0]}
        <a href={REPO_URL} target="_blank" rel="noreferrer">GitHub</a>
        {m.helpSource[1]}
      </p>
    </dialog>
  );
}
