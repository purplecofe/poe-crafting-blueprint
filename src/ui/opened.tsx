import { useMemo } from 'react';
import type { WeaponDataset } from '../data/types';
import { useWords, type Messages } from '../i18n';
import { itemsPathFor } from '../i18n/locale';
import { openPlan, staleness, type GearItem } from './gear';
import type { OpenSet } from './library';
import { Img } from './nodes';

export function staleText(m: Messages, stale: ReturnType<typeof staleness>): string | null {
  if (!stale) return null;
  if (stale.code === 'affixesLost') return m.library.stale.affixesLost(stale.count);
  return stale.code === 'baseGone' ? m.library.stale.baseGone : m.library.stale.changed;
}

/** What to show for saved plans, worked out from the plans themselves. */
export function useOpened<T extends GearItem>(data: WeaponDataset, items: readonly T[]) {
  return useMemo(
    () =>
      items.map((item) => {
        const opened = openPlan(data, item.plan);
        return { item, base: opened.plan.base, wants: opened.wants, stale: staleness(opened, item) };
      }),
    [data, items]
  );
}

/** Above the planner: the other items of the set this one was opened from. */
export function OpenedSet({ data, set, plan, onClose }: { data: WeaponDataset; set: OpenSet; plan: string; onClose: () => void }) {
  const { locale, m } = useWords();
  const { library } = m;
  const opened = useOpened(data, set.items);
  const here = opened.find((o) => o.item.plan === plan);
  if (!set.name && !here?.stale) return null;
  return (
    <nav id="set" aria-label={set.name || library.tab}>
      <a className="b" href={itemsPathFor(locale) + set.href}>‹ <bdi>{set.name || library.mine}</bdi></a>
      <span className="strip">
        {opened.map(({ item, base, stale }, i) => (
          <a key={i} href={`#${item.plan}`} title={item.name} aria-current={item.plan === plan ? 'true' : undefined} className={stale ? 'warn' : ''}>
            {base ? <Img path={base.iconPath} alt={item.name} /> : item.name.slice(0, 2)}
          </a>
        ))}
      </span>
      {here && <b><bdi>{here.item.name}</bdi></b>}
      {here?.stale && <span className="bad">{staleText(m, here.stale)}</span>}
      <button className="x" aria-label={library.leaveSet} title={library.leaveSet} onClick={onClose}>✕</button>
    </nav>
  );
}
