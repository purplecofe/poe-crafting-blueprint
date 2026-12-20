import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseWeaponDataset, resolveWeaponPool } from '../src/data/loader';
import { ALL_MECHANISMS_ENABLED } from '../src/data/types';
import { DEFAULT_COMMUNITY_OVERLAY } from '../src/data/weightOverlay';
import { buildKinds, defaultMinReq } from '../src/ui/affixes';
import { DEFAULT_PLAN, planFromHash, planToHash, type Plan } from '../src/ui/planLink';

const data = parseWeaponDataset(JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'public/data/poe2-weapons.json'), 'utf8')));
const BOW = 'Weapons/TwoHandWeapons/Bows/FourBow6Endgame';
const kindsOf = (id: string, ilvl = 82) => buildKinds(resolveWeaponPool(data, id, ilvl, DEFAULT_COMMUNITY_OVERLAY));

describe('plan links', () => {
  it('restores every affix and tier of every item class', () => {
    for (const itemClass of data.weaponClasses) {
      const base = data.bases.find((b) => b.itemClass === itemClass);
      if (!base) continue;
      const kinds = kindsOf(base.id);
      for (const kind of kinds) {
        for (const minReq of new Set(kind.tiers.map((m) => m.requiredLevel))) {
          const plan: Plan = { ...DEFAULT_PLAN, base, picks: [{ key: kind.key, minReq }] };
          expect(planFromHash(data, planToHash(plan, kinds)), `${itemClass} ${kind.key}`).toEqual({ plan, note: null });
        }
      }
    }
  });

  it('restores item level and method limits', () => {
    const base = data.bases.find((b) => b.id.endsWith(BOW))!;
    const kinds = kindsOf(base.id, 70);
    const plan: Plan = {
      base,
      ilvl: 70,
      picks: ['P', 'S'].map((side) => kinds.find((k) => k.side === side)!).map((k) => ({ key: k.key, minReq: defaultMinReq(k) })),
      mechs: { ...ALL_MECHANISMS_ENABLED, omens: false, fracture: false },
      orbTier: 'greater',
    };
    expect(planFromHash(data, planToHash(plan, kinds))).toEqual({ plan, note: null });
  });

  it('drops what no longer fits and says so', () => {
    const phys = 'LocalIncreasedPhysicalDamagePercent7';
    const { plan, note } = planFromHash(data, `#base=Items/${BOW}&ilvl=999&mods=${phys},${phys},Gone&orb=x`);
    expect(plan.picks).toHaveLength(1);
    expect(plan.ilvl).toBe(82);
    expect(plan.orbTier).toBe('perfect');
    expect(note).toContain('2 條詞綴');
  });

  it('starts empty without a usable base', () => {
    expect(planToHash(DEFAULT_PLAN, [])).toBe('');
    expect(planFromHash(data, '')).toEqual({ plan: DEFAULT_PLAN, note: null });
    expect(planFromHash(data, '#base=Nope').plan).toEqual(DEFAULT_PLAN);
    expect(planFromHash(data, '#base=Nope').note).toBeTruthy();
  });
});
