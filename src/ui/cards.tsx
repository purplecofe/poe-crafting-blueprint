import { Fragment } from 'react';
import { getFallbackAssetUrl, getPrimaryAssetUrl } from '../data/assets';
import { useWords } from '../i18n';
import type { RouteOutcome, RouteSituation, RouteSlot } from '../solver/routeMap';

/* The route's cards. They only show the text they are given, so the planner and the creator's board share them. */

export function Img({ path, alt = '', className, lazy }: { path: string; alt?: string; className?: string; /** For long lists: loads once scrolled near. */ lazy?: boolean }) {
  return (
    <img
      loading={lazy ? 'lazy' : undefined}
      src={getPrimaryAssetUrl(path)}
      alt={alt}
      className={className}
      draggable={false}
      onError={(e) => {
        const fallback = getFallbackAssetUrl(path);
        if (e.currentTarget.src !== fallback) e.currentTarget.src = fallback;
      }}
    />
  );
}

const MARK: Readonly<Record<string, string>> = { '[': 'cur', '{': 'mod', '!': 'bad', '*': 'num' };

/** [currency] {modifier} !warning! *number* */
export function Rich({ text }: { text: string }) {
  return text.split(/(\[[^\]]+\]|\{[^}]+\}|![^!]+!|\*[^*]+\*)/).map((s, i) =>
    MARK[s[0]] && s.length > 2
      ? <b key={i} className={MARK[s[0]]}>{s.slice(1, -1)}</b>
      : <Fragment key={i}>{s}</Fragment>
  );
}

export function StepCard({ id, rare, badge, badgeSub, title, icons, text, foot }: {
  id?: string;
  rare?: boolean;
  badge?: string | null;
  badgeSub?: boolean;
  title: string;
  icons: readonly string[];
  text: string;
  foot?: string | null;
}) {
  return (
    <div className={`n tile ${rare ? 'rare' : ''}`} id={id}>
      <span>{badge && <em className={badgeSub ? 'sub' : undefined}>{badge}</em>}{title}</span>
      <span className={`pic ${icons.length >= 3 ? 'three' : icons.length > 1 ? 'two' : ''}`}>
        {icons.slice(-3).map((p) => <Img key={p} path={p} />)}
      </span>
      <small><Rich text={text} /></small>
      {foot && <small className="use">{foot}</small>}
    </div>
  );
}

export interface ItemLine {
  readonly kind: RouteSlot['kind'];
  readonly text: string;
}

export function ItemCard({ rarity, emptyLabel, prefixes, suffixes, hint }: {
  rarity: RouteSituation['rarity'];
  emptyLabel?: string;
  prefixes: readonly ItemLine[];
  suffixes: readonly ItemLine[];
  hint?: string | null;
}) {
  const { m } = useWords();
  return (
    <div className="n">
      <div className="st">
        {rarity === 0 ? (emptyLabel ?? m.whiteBase) : <small>{m.rarity[rarity]}</small>}
        {rarity !== 0 && [prefixes, suffixes].filter((side) => side.length > 0).map((side, i) => (
          <Fragment key={i}>
            {i > 0 && <hr />}
            {side.map((x, j) => (
              <div key={j} className={x.kind}>{x.text}{x.kind.startsWith('locked') && <i>{m.locked}</i>}</div>
            ))}
          </Fragment>
        ))}
      </div>
      {hint && <p className="hint">{hint}</p>}
    </div>
  );
}

export function UseCard({ text, note }: { text: string; note?: string | null }) {
  return <div className="n do"><Rich text={text} />{note && <small>{note}</small>}</div>;
}

const TONE = { good: 'good', neutral: 'plain', loss: 'alt', brick: 'brick' } as const;

export function OutcomeCard({ tone, chance, text, note, next, icon, onClick }: {
  tone: RouteOutcome['tone'];
  chance: string | null;
  text: string;
  note?: string | readonly (string | false | null | undefined)[] | null;
  next?: string | null;
  icon?: string;
  onClick?: () => void;
}) {
  const notes = (Array.isArray(note) ? note : [note]).filter((x): x is string => Boolean(x));
  const body = (
    <>
      {chance !== null && <span className="pct">{chance}</span>}
      <span><Rich text={text} />{notes.map((n, i) => <small key={i}>{n}</small>)}{next && <small>{next}</small>}</span>
      {icon && <Img path={icon} className="to" />}
    </>
  );
  const cls = `n out ${TONE[tone]}`;
  return onClick ? <button className={cls} onClick={onClick}>{body}</button> : <div className={cls}>{body}</div>;
}
