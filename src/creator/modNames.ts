import { WEAPON_ESSENCES } from '../data/essences';
import { parseWeaponDataset } from '../data/loader';
import type { AffixSide, WeaponDataset } from '../data/types';
import type { Locale } from '../i18n/locale';
import { nameEn, nameZh } from '../ui/affixes';

export interface ModName {
  readonly name: string;
  readonly side: AffixSide;
}

/** Modifiers only a Perfect essence adds. The game data does not list them. */
const essenceMods = WEAPON_ESSENCES.flatMap(({ side, grants }) => grants.flatMap(({ text, textZh }) => (text ? [{ side, text, textZh }] : [])));

/** Every modifier of every base, once per name, as the planner calls it. The ones with the most tiers and bases come first. */
export function modNames(mods: WeaponDataset['mods'], locale: Locale): readonly ModName[] {
  const seen = new Map<string, ModName & { count: number }>();
  for (const { side, text, textZh = text } of [...mods, ...essenceMods]) {
    const name = locale === 'zh' ? nameZh(textZh) : nameEn(text);
    // Braces would end the markup the name goes into.
    if (!name || /[{}]/.test(name)) continue;
    const key = `${side}${name}`;
    const known = seen.get(key);
    if (known) known.count++;
    else seen.set(key, { name, side, count: 1 });
  }
  return [...seen.values()].sort((a, b) => b.count - a.count);
}

/** Names with the text in them, then names that only have all its pieces: 附加攻擊 finds 攻擊附加火焰傷害, and "speed attack" finds "Attack Speed". */
export function searchNames<T extends { readonly name: string }>(all: readonly T[], query: string): readonly T[] {
  const q = query.replace(/\s+/g, '').toLowerCase();
  // Chinese has no spaces between words, and in English nearly every name has the same letters.
  const pieces = /\p{Script=Han}/u.test(q) ? [...q] : query.toLowerCase().split(/\s+/);
  const rank = (n: string) => (n === q ? 0 : n.startsWith(q) ? 1 : n.includes(q) ? 2 : pieces.every((c) => n.includes(c)) ? 3 : 4);
  return all.map((x) => ({ x, r: rank(x.name.replace(/\s+/g, '').toLowerCase()) })).filter(({ r }) => r < 4).sort((a, b) => a.r - b.r).map(({ x }) => x);
}

declare const __DATA_URL__: string;
let loading: Promise<readonly ModName[]> | null = null;
/** Downloaded once, when first needed; the page keeps one language until it reloads. A failed download is tried again the next time. */
export const loadModNames = (locale: Locale) =>
  (loading ??= fetch(__DATA_URL__)
    .then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    })
    .then((raw) => modNames(parseWeaponDataset(raw).mods, locale))
    .catch((e: unknown) => {
      loading = null;
      throw e;
    }));
