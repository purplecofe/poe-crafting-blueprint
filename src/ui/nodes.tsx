import { Fragment, useState, type ReactNode } from 'react';
import { getEssenceIconPath, getFallbackAssetUrl, getPrimaryAssetUrl } from '../data/assets';
import type { AffixSide, WeaponBase } from '../data/types';
import { getEssenceNameZh } from '../rules/mechanicsRegistry';
import type { RouteOutcome, RouteSituation, RouteStep } from '../solver/routeMap';
import { accepted, defaultMinReq, essenceFor, rollChance, type AffixKind, type Pick } from './affixes';

export const SIDE: Record<AffixSide, string> = { P: '前綴', S: '後綴' };

export const pct = (p: number) => {
  const v = p * 100;
  return `${v >= 99.95 ? 100 : v < 0.1 ? v.toFixed(2) : v.toFixed(1)}%`;
};
export const times = (n: number) =>
  n >= 1000 ? Math.round(n).toLocaleString() : n >= 10 ? n.toFixed(0) : n < 0.1 ? '不到 0.1' : n.toFixed(1);

export function Img({ path, alt = '', className }: { path: string; alt?: string; className?: string }) {
  return (
    <img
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

const MARK: Readonly<Record<string, string>> = { '[': 'cur', '{': 'mod', '!': 'bad' };

/** [currency] {modifier} !warning! */
function Rich({ text }: { text: string }) {
  return text.split(/(\[[^\]]+\]|\{[^}]+\}|![^!]+!)/).map((s, i) =>
    MARK[s[0]] && s.length > 2
      ? <b key={i} className={MARK[s[0]]}>{s.slice(1, -1)}</b>
      : <Fragment key={i}>{s}</Fragment>
  );
}

/** A node and what grows out of it. */
export function Branch({ node, children, className = '' }: { node: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <div className={`row ${className}`}>
      <div className="n-wrap">{node}</div>
      {children && <div className="kids">{children}</div>}
    </div>
  );
}

/* ---------- choosing ---------- */

export function BaseCard({ b, on, onPick }: { b: WeaponBase; on: boolean; onPick: () => void }) {
  const p = b.properties ?? {};
  const isJewelNoReq = b.itemClass === 'Jewel' && !b.requirements?.level;
  return (
    <button className="basecard" aria-pressed={on} onClick={onPick}>
      <Img path={b.iconPath} />
      <span>
        <b>{b.nameZh}</b>
        {!!p.physMax && p.physMax > 1 && <span>物理 {p.physMin}–{p.physMax}</span>}
        {!!p.aps && <span>每秒攻擊 {p.aps.toFixed(2)}</span>}
        {!!p.armour && <span>護甲 {p.armour}</span>}
        {!!p.evasion && <span>閃避 {p.evasion}</span>}
        {!!p.energyShield && <span>能量護盾 {p.energyShield}</span>}
        {!!p.block && <span>格擋 {p.block}%</span>}
        <span>{isJewelNoReq ? '珠寶基底' : `需求等級 ${b.requirements?.level ?? b.dropLevel}`}</span>
        {b.implicitZh && <span className="im">{b.implicitZh}</span>}
      </span>
    </button>
  );
}

const SOURCES = [['roll', '一般'], ['essence', '完美精髓'], ['abyss', '深淵']] as const;

export function AffixPicker({ kinds, side, chosen, blocked, itemClass, onAdd }: {
  kinds: readonly AffixKind[];
  side: AffixSide;
  chosen: readonly AffixKind[];
  blocked: (k: AffixKind) => string | null;
  itemClass: string;
  onAdd: (k: AffixKind) => void;
}) {
  const [q, setQ] = useState('');
  const [source, setSource] = useState<AffixKind['source']>('roll');
  const own = kinds.filter((k) => k.side === side);
  const list = own
    .filter((k) => k.source === source && !chosen.includes(k))
    .filter((k) => !q || k.label.includes(q))
    .map((k) => ({ k, chance: rollChance(k, defaultMinReq(k)), ess: essenceFor(k, defaultMinReq(k), itemClass) }))
    .sort((a, b) => b.chance - a.chance);
  return (
    <div className="n panel affixes">
      <div className="tools">
        {SOURCES.filter(([s]) => own.some((k) => k.source === s)).map(([s, name]) => (
          <button key={s} className="chip" aria-pressed={source === s} onClick={() => setSource(s)}>{name}</button>
        ))}
        <input type="search" placeholder={`找${SIDE[side]}`} aria-label={`找${SIDE[side]}`} value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <ul>
        {list.map(({ k, chance, ess }) => {
          const why = blocked(k);
          return (
            <li key={k.key}>
              <button disabled={!!why} onClick={() => onAdd(k)} title={k.tiers[0].textZh}>
                <span className="nm">{k.label}</span>
                {why && <small>{why}</small>}
                {!why && ess && <Img path={getEssenceIconPath(ess.name)} alt={`可用${getEssenceNameZh(ess.name)}`} />}
                {!why && k.source === 'roll' && <em>{pct(chance)}</em>}
              </button>
            </li>
          );
        })}
      </ul>
      {list.length === 0 && <p>沒有符合的{SIDE[side]}。</p>}
      {source === 'roll' && list.length > 0 && <p>百分比是隨機補一條{SIDE[side]}時，出到最高兩階的機率。</p>}
    </div>
  );
}

export function Picked({ kind, pick, itemClass, onTier, onRemove }: {
  kind: AffixKind;
  pick: Pick;
  itemClass: string;
  onTier: (minReq: number) => void;
  onRemove: () => void;
}) {
  const ok = accepted(kind, pick.minReq);
  const ess = essenceFor(kind, pick.minReq, itemClass);
  return (
    <div className="n picked">
      <button className="x" onClick={onRemove} aria-label={`移除${kind.label}`}>✕</button>
      <b>{kind.label}</b>
      {kind.tiers.length > 1 && (
        <div className="tiers" role="group" aria-label="最低接受階級">
          {kind.tiers.map((t, i) => (
            <button
              key={t.id}
              className={t.requiredLevel >= pick.minReq ? 'on' : ''}
              aria-pressed={t.requiredLevel === pick.minReq}
              title={t.textZh}
              onClick={() => onTier(t.requiredLevel)}
            >
              T{i + 1}
            </button>
          ))}
        </div>
      )}
      <span className="range">{ok.length > 1 && '最低 '}{ok[ok.length - 1].textZh}</span>
      {ess && <span className="ess"><Img path={getEssenceIconPath(ess.name)} />{getEssenceNameZh(ess.name)}必出</span>}
    </div>
  );
}

/* ---------- route ---------- */

function Board({ s }: { s: RouteSituation }) {
  if (s.rarity === 0) return <div className="st">白底</div>;
  return (
    <div className="st">
      <small>{s.rarity === 1 ? '藍裝' : '黃裝'}</small>
      {[s.board.prefixes, s.board.suffixes].map((side, i) => (
        <Fragment key={i}>
          {i > 0 && <hr />}
          {side.map((x, j) => (
            <div key={j} className={x.kind}>{x.label}{x.kind.startsWith('locked') && <i>已鎖</i>}</div>
          ))}
        </Fragment>
      ))}
    </div>
  );
}

const TONE = { good: 'good', neutral: 'plain', loss: 'alt', brick: 'brick' } as const;

/** Below this many expected uses, most players finish without ever needing the move. */
const RARE_USES = 0.5;

function Outcome({ o, from, steps, onGo }: {
  o: RouteOutcome;
  from: string;
  steps: readonly RouteStep[];
  onGo: (to: string, from: string) => void;
}) {
  const next = o.kind === 'next' ? steps.find((s) => s.id === o.nextStepId) : undefined;
  const go = {
    goal: '收工',
    restart: '換下一件白底',
    repeat: '再來一手',
    next: `接著「${next?.name}」，平均再 ${times(o.remaining)} 手`,
  }[o.kind];
  const body = (
    <>
      <span className="pct">{pct(o.prob)}</span>
      <span><Rich text={o.label} />{o.note && <small>{o.note}</small>}<small>{go}</small></span>
      {next && <Img path={next.icons[next.icons.length - 1]} className="to" />}
    </>
  );
  const cls = `n out ${TONE[o.tone]}`;
  const to = { goal: null, restart: steps[0].situations[0].id, repeat: from, next: o.nextSituationId }[o.kind];
  return to ? <button className={cls} onClick={() => onGo(to, from)}>{body}</button> : <div className={cls}>{body}</div>;
}

function Situation({ s, steps, active, onGo }: {
  s: RouteSituation;
  steps: readonly RouteStep[];
  active: boolean;
  onGo: (to: string, from: string) => void;
}) {
  const use = s.materials.map((m) => `[${m.name}]`);
  const last = use[use.length - 1];
  const text = use.length > 1 ? `開 ${use.slice(0, -1).join('、')}，再用 ${last}` : `用一顆 ${last}`;
  return (
    <div className={`situation ${active ? 'active' : ''}`} id={`s-${s.id}`}>
      <Branch node={<div className="n"><Board s={s} />{s.hint && <p className="hint">{s.hint}</p>}</div>}>
        <Branch
          node={
            <div className="n do">
              <Rich text={text} />
              {s.stepId === 'ESSENCE_REGAL' && <small>藍裝上的雜詞若是同一種詞的低階版，精髓點不下去，直接換底</small>}
            </div>
          }
        >
          {s.outcomes.map((o) => <Branch key={o.id} node={<Outcome o={o} from={s.id} steps={steps} onGo={onGo} />} />)}
        </Branch>
      </Branch>
    </div>
  );
}

export function Step({ step, first, steps, shown, active, onMore, onGo }: {
  step: RouteStep;
  first: boolean;
  steps: readonly RouteStep[];
  shown: number;
  active: string | null;
  onMore: () => void;
  onGo: (to: string, from: string) => void;
}) {
  const list = step.situations.filter((s, i) => i < shown || s.id === active);
  const rare = !first && step.uses < RARE_USES;
  const rest = step.situations.filter((s) => !list.includes(s));
  return (
    <Branch
      className="step"
      node={
        <div className={`n tile ${rare ? 'rare' : ''}`} id={`step-${step.id}`}>
          <span>{first && <em>從這裡開始</em>}{step.name}</span>
          <span className={`pic ${step.icons.length > 1 ? 'two' : ''}`}>
            {step.icons.slice(-2).map((p) => <Img key={p} path={p} />)}
          </span>
          <small><Rich text={step.why} /></small>
          <small className="use">{rare ? '少數情況才用' : `平均用 ${times(step.uses)} 次`}</small>
        </div>
      }
    >
      {list.map((s) => <Situation key={s.id} s={s} steps={steps} active={s.id === active} onGo={onGo} />)}
      {rest.length > 0 && (
        <Branch
          node={
            <button className="n more" onClick={onMore}>
              再看 {Math.min(rest.length, 6)} 種情況
              <small>還有 {rest.length} 種，合計平均遇到 {times(rest.reduce((a, s) => a + s.visits, 0))} 次</small>
            </button>
          }
        />
      )}
    </Branch>
  );
}
