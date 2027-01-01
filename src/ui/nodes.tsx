import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { getEssenceIconPath, getFallbackAssetUrl, getPrimaryAssetUrl } from '../data/assets';
import { chaosMinReqForEle } from '../data/pools';
import { requiredLevelOf, type AffixSide, type CraftingRuneMeta, type ResolvedMod, type WeaponBase } from '../data/types';
import { useWords, type Messages } from '../i18n';
import type { ModName, TargetName } from '../i18n/zh';
import { getEssenceNameZh, poolEssenceName, type EssenceTier } from '../rules/mechanicsRegistry';
import type { RouteOutcome, RouteSituation, RouteStep } from '../solver/routeMap';
import { accepted, defaultMinReq, essenceFor, lineCount, matchesSearch, rollChance, SOURCES_OF, type AffixKind, type ModSource, type Pick } from './affixes';

export const pct = (p: number) => {
  const v = p * 100;
  return `${v >= 99.95 ? 100 : v < 0.1 ? v.toFixed(2) : v.toFixed(1)}%`;
};
export const times = (n: number, m: Messages) =>
  n >= 1000 ? m.numberFormat.format(Math.round(n)) : n >= 10 ? n.toFixed(0) : n < 0.1 ? m.underTenth : n.toFixed(1);

const essence = (name: string) => ({ name, nameZh: getEssenceNameZh(name) });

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

const MARK: Readonly<Record<string, string>> = { '[': 'cur', '{': 'mod', '!': 'bad', '*': 'num' };

/** [currency] {modifier} !warning! *number* */
export function Rich({ text }: { text: string }) {
  return text.split(/(\[[^\]]+\]|\{[^}]+\}|![^!]+!|\*[^*]+\*)/).map((s, i) =>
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
  const { locale, m, nameOf } = useWords();
  const p = b.properties ?? {};
  const implicit = locale === 'zh' ? b.implicitZh : b.implicitEn;
  const isJewelNoReq = b.itemClass === 'Jewel' && !b.requirements?.level;
  return (
    <button className="basecard" aria-pressed={on} onClick={onPick}>
      <Img path={b.iconPath} />
      <span>
        <b>{nameOf(b)}</b>
        {!!p.physMax && p.physMax > 1 && <span>{m.physicalDamage(p.physMin ?? 0, p.physMax)}</span>}
        {!!p.aps && <span>{m.attacksPerSecond(p.aps.toFixed(2))}</span>}
        {!!p.armour && <span>{m.armour(p.armour)}</span>}
        {!!p.evasion && <span>{m.evasion(p.evasion)}</span>}
        {!!p.energyShield && <span>{m.energyShield(p.energyShield)}</span>}
        {!!p.block && <span>{m.block(p.block)}</span>}
        <span>{isJewelNoReq ? m.jewelBase : m.requiresLevel(requiredLevelOf(b))}</span>
        {implicit && <span className="im">{implicit}</span>}
      </span>
    </button>
  );
}

export function SideTag({ side }: { side: AffixSide }) {
  const { m } = useWords();
  return <i className={side === 'P' ? 'pre' : 'suf'}>{m.side[side]}</i>;
}

function AffixSearch({ side, value, onChange }: { side: AffixSide; value: string; onChange: (q: string) => void }) {
  const { m } = useWords();
  return (
    <input type="search" placeholder={m.findAffix(side)} aria-label={m.findAffix(side)} value={value} onChange={(e) => onChange(e.target.value)} />
  );
}

/** One button per tier, best first; nothing to choose when there is only one. */
function Tiers({ kind, label, isOn, isPressed, onPick }: {
  kind: AffixKind;
  label: string;
  isOn: (tier: ResolvedMod) => boolean;
  isPressed: (tier: ResolvedMod) => boolean;
  onPick: (tier: ResolvedMod) => void;
}) {
  const { textOf } = useWords();
  if (kind.tiers.length < 2) return null;
  return (
    <div className="tiers" role="group" aria-label={label}>
      {kind.tiers.map((t, i) => (
        <button key={t.id} className={isOn(t) ? 'on' : ''} aria-pressed={isPressed(t)} title={textOf(t)} onClick={() => onPick(t)}>
          T{i + 1}
        </button>
      ))}
    </div>
  );
}

const SOURCES = ['roll', 'essence', 'abyss', 'bloodmark'] as const;

export function AffixPicker({ kinds, side, chosen, blocked, itemClass, runes, disabledEssenceTiers, onAdd }: {
  kinds: readonly AffixKind[];
  side: AffixSide;
  chosen: readonly AffixKind[];
  blocked: (k: AffixKind) => string | null;
  itemClass: string;
  runes?: readonly CraftingRuneMeta[];
  disabledEssenceTiers?: ReadonlySet<EssenceTier>;
  onAdd: (k: AffixKind) => void;
}) {
  const { locale, m, nameOf, textOf } = useWords();
  const [q, setQ] = useState('');
  const [source, setSource] = useState<AffixKind['source']>('roll');
  const own = kinds.filter((k) => k.side === side);
  const list = own
    .filter((k) => k.source === source && !chosen.includes(k))
    .filter((k) => matchesSearch(k, q, locale))
    .map((k) => ({ k, chance: rollChance(k, defaultMinReq(k)), ess: essenceFor(k, defaultMinReq(k), itemClass, disabledEssenceTiers) }))
    .sort((a, b) => b.chance - a.chance);
  return (
    <div className="n panel affixes">
      <div className="tools">
        {SOURCES.filter((s) => own.some((k) => k.source === s)).map((s) => (
          <button key={s} className="chip" aria-pressed={source === s} onClick={() => setSource(s)}>{m.sources[s]}</button>
        ))}
        <AffixSearch side={side} value={q} onChange={setQ} />
      </div>
      <ul>
        {list.map(({ k, chance, ess }) => {
          const why = blocked(k);
          const rune = k.runeId ? runes?.find((r) => r.id === k.runeId) : undefined;
          return (
            <li key={k.key}>
              <button disabled={!!why} onClick={() => onAdd(k)} title={textOf(k.tiers[0])}>
                <span className="nm">
                  {k.label[locale]}
                  {rune && <small className="rune-tag">{nameOf(rune)}</small>}
                  {lineCount(k) > 1 && <small>{m.oneModifier(lineCount(k))}</small>}
                </span>
                {why && <small>{why}</small>}
                {!why && ess && <Img path={getEssenceIconPath(ess.name)} alt={m.canUseEssence(nameOf(essence(ess.name)))} />}
                {!why && k.source === 'roll' && <em>{pct(chance)}</em>}
              </button>
            </li>
          );
        })}
      </ul>
      {list.length === 0 && <p>{m.noAffixFound(side)}</p>}
      {source === 'roll' && list.length > 0 && <p>{m.rollChanceNote(side)}</p>}
    </div>
  );
}

export function Picked({ kind, pick, itemClass, held, follows, pool, disabledEssenceTiers, onTier, onPick, onRemove }: {
  kind: AffixKind;
  pick: Pick;
  itemClass: string;
  /** The tier of it already on the player's item. */
  held: ResolvedMod | null;
  /** Whether it is a target because the item has it, so that taking it off the item is what removes it. */
  follows: boolean;
  /** Extra state and controls for flexible suffix pools (`any_res` / `any_attr`). */
  pool?: {
    readonly maxCount: number;
    readonly heldCount: number;
    readonly chaosBlockedReason: string | null;
  };
  disabledEssenceTiers?: ReadonlySet<EssenceTier>;
  onTier: (minReq: number) => void;
  onPick?: (next: Pick) => void;
  onRemove: () => void;
}) {
  const { locale, m, nameOf, textOf } = useWords();
  const label = kind.label[locale];
  const ok = accepted(kind, pick.minReq);
  const lowest = textOf(ok[ok.length - 1]);
  const heldTier = held ? kind.tiers.findIndex((t) => t.id === held.id) + 1 : 0;
  const met = held !== null && held.requiredLevel >= pick.minReq;
  const ess = met ? null : essenceFor(kind, pick.minReq, itemClass, disabledEssenceTiers);
  const count = pick.count ?? 1;
  const chaosMin =
    kind.pool?.extraGroup && pick.includeChaos && kind.pool.extraTiers.length > 0
      ? chaosMinReqForEle(pick.minReq, kind.pool.extraTiers)
      : null;
  const chaosLowest = chaosMin !== null ? kind.pool!.extraTiers.find((t) => t.requiredLevel === chaosMin) ?? null : null;
  const essText = ess
    ? kind.pool?.id === 'any_res'
      ? poolEssenceName(ess.tier, locale)
      : m.essenceGuarantees(nameOf(essence(ess.name)))
    : null;
  return (
    <div className="n picked">
      {!follows && <button className="x" onClick={onRemove} aria-label={m.remove(label)}>✕</button>}
      <b>{label}{kind.pool ? ` ×${count}` : ''}</b>
      {held && (
        <span className={`role ${met ? 'hit' : 'blocker'}`}>{met ? m.onItem(heldTier) : m.onItemReplace(heldTier, ok.length)}</span>
      )}
      {kind.pool && pool && pool.heldCount > 0 && (
        <span className={`role ${pool.heldCount >= count ? 'hit' : 'blocker'}`}>
          {m.poolProgress(pool.heldCount, count)}
          {pool.heldCount < count ? ` · ${m.poolNeedMore(count - pool.heldCount)}` : ''}
        </span>
      )}
      {kind.pool && pool && onPick && (
        <div className="tools">
          <div className="tiers" role="group" aria-label={m.poolCount}>
            {Array.from({ length: Math.max(3, pool.maxCount) }, (_, i) => i + 1).map((n) => (
              <button
                key={n}
                type="button"
                className={count === n ? 'on' : ''}
                aria-pressed={count === n}
                disabled={n > pool.maxCount}
                onClick={() => onPick({ ...pick, count: n })}
              >
                ×{n}
              </button>
            ))}
          </div>
          {kind.pool.extraGroup && kind.pool.extraTiers.length > 0 && (
            <button
              type="button"
              className="chip"
              aria-pressed={Boolean(pick.includeChaos)}
              disabled={!pick.includeChaos && pool.chaosBlockedReason !== null}
              title={pool.chaosBlockedReason ?? undefined}
              onClick={() => onPick({ ...pick, includeChaos: !pick.includeChaos })}
            >
              {m.poolIncludeChaos}
            </button>
          )}
        </div>
      )}
      <Tiers
        kind={kind}
        label={m.lowestTier}
        isOn={(t) => t.requiredLevel >= pick.minReq}
        isPressed={(t) => t.requiredLevel === pick.minReq}
        onPick={(t) => onTier(t.requiredLevel)}
      />
      <span className="range">{ok.length > 1 ? m.atLeast(lowest) : lowest}</span>
      {chaosLowest && <span className="range">{m.poolChaosAlso(textOf(chaosLowest))}</span>}
      {ess && essText && <span className="ess"><Img path={getEssenceIconPath(ess.name)} />{essText}</span>}
    </div>
  );
}

/** Why a held modifier is in the way. `replaceWith` is the lowest tier wanted instead of the one held. */
export type MagicAffixRole = 'blocker' | 'junk' | { readonly replaceWith: number };

/** Picks a modifier the player's item already has. Targets come first: they are the usual reason to keep an item. */
export function HeldAffixPicker({ kinds, side, title, targets, blocked, onPick, onClose }: {
  /** What the item can have; a Magic one only has what rolls. */
  kinds: readonly AffixKind[];
  side: AffixSide;
  title: string;
  targets: readonly AffixKind[];
  blocked: (k: AffixKind) => string | null;
  onPick: (k: AffixKind) => void;
  onClose: () => void;
}) {
  const { locale, m, textOf } = useWords();
  const [q, setQ] = useState('');
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus({ preventScroll: true }), []);
  const list = kinds.filter((k) => k.side === side && matchesSearch(k, q, locale));
  const groups = [
    { title: m.yourTargets, list: list.filter((k) => targets.includes(k)) },
    { title: m.otherAffixes, list: list.filter((k) => !targets.includes(k)) },
  ].filter((g) => g.list.length > 0);
  return (
    <div
      className="magic-picker"
      ref={box}
      tabIndex={-1}
      role="group"
      aria-label={title}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      <div className="tools">
        <b>{title}</b>
        <AffixSearch side={side} value={q} onChange={setQ} />
        <button className="chip" onClick={onClose}>{m.close}</button>
      </div>
      {groups.map((g) => (
        <Fragment key={g.title}>
          <small>{g.title}</small>
          <ul>
            {g.list.map((k) => {
              const why = blocked(k);
              return (
                <li key={k.key}>
                  <button disabled={!!why} onClick={() => onPick(k)} title={textOf(k.tiers[0])}>
                    {k.label[locale]}
                    {lineCount(k) > 1 && <small>{m.oneModifier(lineCount(k))}</small>}
                    {(why || k.source !== 'roll') && <small>{why ?? m.sources[k.source]}</small>}
                  </button>
                </li>
              );
            })}
          </ul>
        </Fragment>
      ))}
      {groups.length === 0 && <p>{m.noAffixFound(side)}</p>}
    </div>
  );
}

/** A modifier already on the player's item. `role` is null while it is good enough to stay. */
export function HeldMod({ side, kind, mod, role, rare, onTier, onRemove }: {
  side: AffixSide;
  kind: AffixKind;
  mod: ResolvedMod;
  role: MagicAffixRole | null;
  /** On a Rare item the player says what to keep and where each modifier comes from. */
  rare?: {
    readonly kept: boolean;
    /** Why it cannot be kept, if so. */
    readonly why: string | null;
    readonly source: ModSource;
    readonly taken: (source: ModSource) => boolean;
    readonly onKeep: (keep: boolean) => void;
    readonly onSource: (source: ModSource) => void;
  };
  onTier: (modId: string) => void;
  onRemove: () => void;
}) {
  const { locale, m, textOf } = useWords();
  const label = kind.label[locale];
  return (
    <div className="held">
      <button className="x" onClick={onRemove} aria-label={m.remove(label)}>✕</button>
      <SideTag side={side} />
      <b>{label}</b>
      {!rare && <Tiers kind={kind} label={m.exactTier} isOn={(t) => t.id === mod.id} isPressed={(t) => t.id === mod.id} onPick={(t) => onTier(t.id)} />}
      <span className="range">{textOf(mod)}</span>
      {rare && (
        <div className="rare-mod">
          <label>
            <input
              type="checkbox"
              checked={rare.kept}
              disabled={!rare.kept && rare.why !== null}
              aria-label={m.keepMod(label)}
              onChange={(e) => rare.onKeep(e.target.checked)}
            />
            {m.keep}
          </label>
          {/* Six modifiers with a row of tiers each would push the result off the screen. */}
          {kind.tiers.length > 1 && (
            <select aria-label={m.exactTier} value={mod.id} onChange={(e) => onTier(e.target.value)}>
              {kind.tiers.map((t, i) => <option key={t.id} value={t.id}>{`T${i + 1}`}</option>)}
            </select>
          )}
          <select aria-label={m.modSource} value={rare.source} disabled={SOURCES_OF[kind.source].length < 2} onChange={(e) => rare.onSource(e.target.value as ModSource)}>
            {SOURCES_OF[kind.source].map((s) => <option key={s} value={s} disabled={rare.taken(s)}>{m.modSources[s]}</option>)}
          </select>
          {!rare.kept && rare.why && <small>{rare.why}</small>}
        </div>
      )}
      {role && (
        <span className={`role ${typeof role === 'string' ? role : 'blocker'}`}>
          {typeof role === 'string' ? m.magicRole[role] : m.replaceWith(role.replaceWith)}
        </span>
      )}
    </div>
  );
}

/* ---------- route ---------- */

function Board({ s, name, modName }: { s: RouteSituation; name: TargetName; modName: ModName }) {
  const { m } = useWords();
  if (s.rarity === 0) return <div className="st">{s.stepId === 'NEW_MAGIC_BASE' ? m.freshMagicBase : m.whiteBase}</div>;
  return (
    <div className="st">
      <small>{m.rarity[s.rarity]}</small>
      {[s.board.prefixes, s.board.suffixes].filter((side) => side.length > 0).map((side, i) => (
        <Fragment key={i}>
          {i > 0 && <hr />}
          {side.map((x, j) => (
            <div key={j} className={x.kind}>{m.slot(x, name, modName)}{x.kind.startsWith('locked') && <i>{m.locked}</i>}</div>
          ))}
        </Fragment>
      ))}
    </div>
  );
}

const TONE = { good: 'good', neutral: 'plain', loss: 'alt', brick: 'brick' } as const;

/** Below this many expected uses, most players finish without ever needing the move. */
const RARE_USES = 0.5;

function Outcome({ o, on, name, modName, from, steps, restartTo, restartText, formatRemaining, onGo }: {
  o: RouteOutcome;
  on?: OnPath;
  name: TargetName;
  modName: ModName;
  from: string;
  steps: readonly RouteStep[];
  restartTo: string | null;
  restartText: string;
  formatRemaining?: (v: number) => string;
  onGo: (to: string, from: string) => void;
}) {
  const { m } = useWords();
  const next = o.kind === 'next' ? steps.find((s) => s.id === o.nextStepId) : undefined;
  const go = {
    goal: m.done,
    restart: restartText,
    repeat: m.again,
    next: next
      ? formatRemaining
        ? m.thenCost(m.steps[next.id][0], formatRemaining(o.remaining))
        : m.then(m.steps[next.id][0], times(o.remaining, m))
      : '',
  }[o.kind];
  const body = (
    <>
      <span className="pct">{pct(o.prob)}</span>
      <span><Rich text={m.outcome(o.text, name)} />{o.desecrated && <small>{m.desecratedLeft[o.desecrated]}</small>}{o.note && <small>{m.lowJunk(o.note)}</small>}{o.removed && <small>{m.removedOwn(o.removed.map(modName))}</small>}<small>{go}</small></span>
      {next && <Img path={next.icons[next.icons.length - 1]} className="to" />}
    </>
  );
  const cls = `n out ${TONE[o.tone]}`;
  if (on) {
    const back = on.stepOf(o);
    const text = <>{body}{back !== null && <small className="back">{m.backToStep(back)}</small>}</>;
    return o.kind === 'goal'
      ? <div className={`${cls} ${on.chosen === o.id ? 'chosen' : ''}`}>{text}</div>
      : <button className={`${cls} ${on.chosen === o.id ? 'chosen' : ''}`} aria-pressed={on.chosen === o.id} onClick={() => on.onPick(o)}>{text}</button>;
  }
  const to = {
    goal: null,
    restart: restartTo ?? steps[0]?.situations[0]?.id ?? null,
    repeat: from,
    next: o.nextSituationId,
  }[o.kind];
  return to ? <button className={cls} onClick={() => onGo(to, from)}>{body}</button> : <div className={cls}>{body}</div>;
}

/** How a situation takes part in the step-by-step view, where one of its outcomes leads on to the next step. */
export interface OnPath {
  /** Counted from 1. */
  readonly number: number;
  readonly chosen: string | null;
  /** The step an outcome goes back to, or null when it does not. */
  readonly stepOf: (o: RouteOutcome) => number | null;
  readonly onPick: (o: RouteOutcome) => void;
}

const FIRST_OUTCOMES = 6;
const FOLD_OUTCOMES_OVER = 8;

export function Situation({ s, on, name, modName, steps, restartTo, restartText, active, formatRemaining, onGo }: {
  s: RouteSituation;
  on?: OnPath;
  name: TargetName;
  modName: ModName;
  steps: readonly RouteStep[];
  restartTo: string | null;
  restartText: string;
  active: boolean;
  formatRemaining?: (v: number) => string;
  onGo: (to: string, from: string) => void;
}) {
  const { m, nameOf } = useWords();
  const [filter, setFilter] = useState<'fold' | 'all' | 'good' | 'loss'>('fold');
  const foldable = s.outcomes.length > FOLD_OUTCOMES_OVER;
  const byProb = foldable ? [...s.outcomes].sort((a, b) => b.prob - a.prob) : s.outcomes;
  const rest = foldable ? byProb.slice(FIRST_OUTCOMES) : [];
  const restProb = rest.reduce((a, o) => a + o.prob, 0);
  const goodRest = rest.filter((o) => o.tone === 'good').length;
  const lossRest = rest.filter((o) => o.tone === 'loss').length;
  const goodAll = byProb.filter((o) => o.tone === 'good').length;
  const lossAll = byProb.filter((o) => o.tone === 'loss').length;
  const shownOutcomes = !foldable
    ? s.outcomes
    : filter === 'fold'
    ? byProb.filter((o, i) => i < FIRST_OUTCOMES || o.id === on?.chosen)
    : filter === 'good'
    ? byProb.filter((o) => o.tone === 'good')
    : filter === 'loss'
    ? byProb.filter((o) => o.tone === 'loss')
    : byProb;

  return (
    <div className={`situation ${active ? 'active' : ''}`} id={on ? `path-${on.number - 1}` : `s-${s.id}`}>
      <Branch node={<div className="n"><Board s={s} name={name} modName={modName} />{s.hint && <p className="hint">{m.lowJunk(s.hint)}</p>}</div>}>
        <Branch
          node={
            <div className="n do">
              {on && <StepName number={on.number} step={steps.find((x) => x.id === s.stepId)!} />}
              <Rich text={s.materials.length > 0 ? m.use(s.materials.map(nameOf)) : m.useNewMagicBase} />
              {s.stepId === 'ESSENCE_REGAL' && <small>{m.essenceCaveat}</small>}
            </div>
          }
        >
          {shownOutcomes.map((o) => (
            <Branch
              key={o.id}
              node={<Outcome o={o} on={on} name={name} modName={modName} from={s.id} steps={steps} restartTo={restartTo} restartText={restartText} formatRemaining={formatRemaining} onGo={onGo} />}
            />
          ))}
          {foldable && (
            <Branch
              node={
                <div className="n more">
                  {filter === 'fold' ? (
                    <>
                      <div className="more-head">{m.moreOutcomes(rest.length)}</div>
                      <small>{m.hiddenOutcomes(pct(restProb), FIRST_OUTCOMES, pct(1 - restProb))}</small>
                      <div className="more-filters">
                        <button type="button" aria-pressed="false" onClick={() => setFilter('all')}>{m.showAllOutcomes(rest.length)}</button>
                        {goodRest > 0 && (
                          <button type="button" aria-pressed="false" onClick={() => setFilter('good')}>{m.onlyGoodOutcomes(goodRest)}</button>
                        )}
                        {lossRest > 0 && (
                          <button type="button" aria-pressed="false" onClick={() => setFilter('loss')}>{m.onlyBlockedOutcomes(lossRest)}</button>
                        )}
                      </div>
                    </>
                  ) : (
                    <div className="more-filters">
                      <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>{m.showAllOutcomes(byProb.length)}</button>
                      {goodAll > 0 && (
                        <button type="button" aria-pressed={filter === 'good'} onClick={() => setFilter('good')}>{m.onlyGoodOutcomes(goodAll)}</button>
                      )}
                      {lossAll > 0 && (
                        <button type="button" aria-pressed={filter === 'loss'} onClick={() => setFilter('loss')}>{m.onlyBlockedOutcomes(lossAll)}</button>
                      )}
                      <button type="button" onClick={() => setFilter('fold')}>{m.foldOutcomes}</button>
                    </div>
                  )}
                </div>
              }
            />
          )}
        </Branch>
      </Branch>
    </div>
  );
}

function StepName({ number, step }: { number: number; step: RouteStep }) {
  const { m } = useWords();
  return (
    <span className="step-name">
      <em>{m.stepNumber(number)}</em>
      <span>{step.icons.slice(-3).map((p) => <Img key={p} path={p} />)}</span>
      {m.steps[step.id][0]}
    </span>
  );
}

export function Step({ step, name, modName, first, steps, restartTo, restartText, shown, active, formatRemaining, onMore, onGo }: {
  step: RouteStep;
  name: TargetName;
  modName: ModName;
  first: boolean;
  steps: readonly RouteStep[];
  restartTo: string | null;
  restartText: string;
  shown: number;
  active: string | null;
  formatRemaining?: (v: number) => string;
  onMore: () => void;
  onGo: (to: string, from: string) => void;
}) {
  const { m } = useWords();
  const [title, why] = m.steps[step.id];
  const list = step.situations.filter((s, i) => i < shown || s.id === active);
  const rare = !first && step.uses < RARE_USES;
  const rest = step.situations.filter((s) => !list.includes(s));
  return (
    <Branch
      className="step"
      node={
        <div className={`n tile ${rare ? 'rare' : ''}`} id={`step-${step.id}`}>
          <span>
            {first && <em>{m.startHere}</em>}
            {title}
          </span>
          <span className={`pic ${step.icons.length >= 3 ? 'three' : step.icons.length > 1 ? 'two' : ''}`}>
            {step.icons.slice(-3).map((p) => <Img key={p} path={p} />)}
          </span>
          <small><Rich text={why} /></small>
          <small className="use">{rare ? m.rarelyUsed : m.usedTimes(times(step.uses, m))}</small>
        </div>
      }
    >
      {list.map((s) => (
        <Situation
          key={s.id}
          s={s}
          name={name}
          modName={modName}
          steps={steps}
          restartTo={restartTo}
          restartText={restartText}
          active={s.id === active}
          formatRemaining={formatRemaining}
          onGo={onGo}
        />
      ))}
      {rest.length > 0 && (
        <Branch
          node={
            <button className="n more" onClick={onMore}>
              {m.moreSituations(Math.min(rest.length, 6))}
              <small>{m.hiddenSituations(rest.length, times(rest.reduce((a, s) => a + s.visits, 0), m))}</small>
            </button>
          }
        />
      )}
    </Branch>
  );
}
