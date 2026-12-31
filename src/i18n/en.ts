import type { AffixSide, CurrencyTier, DefenceArchetype, MacroCategory } from '../data/types';
import { DIVINE_PER_HOUR, SECONDS_PER_BASE, SECONDS_PER_USE } from '../data/effort';
import type { ErrorDetail } from '../errors';
import type { CurrencyGroupId, EssenceTier } from '../rules/mechanicsRegistry';
import type { LowJunk, OutcomeText, RouteSlot, StepId, TargetRef } from '../solver/routeMap';
import type { AffixSource, ModSource } from '../ui/affixes';
import type { Messages } from './index';
import { countRuns, faq, type Method, type ModName, type TargetName } from './zh';

const refName = (ref: TargetRef, name: TargetName) => (typeof ref === 'number' ? name(ref) : name(ref.target, ref.variant));

const SIDE: Readonly<Record<AffixSide, string>> = { P: 'prefix', S: 'suffix' };
const and = new Intl.ListFormat('en', { type: 'conjunction' });
const or = new Intl.ListFormat('en', { type: 'disjunction' });
const range = ({ min, max }: LowJunk) => (min === max ? `${min}` : `${min}–${max}`);
/** Only a bare "1" is singular: English says "1.0 uses". */
const noun = (n: string | number, one: string) => (String(n) === '1' ? one : one.endsWith('x') ? `${one}es` : `${one}s`);
const count = (n: string | number, one: string) => `${n} ${noun(n, one)}`;

const sideCount = (counts: readonly number[], side: AffixSide) => {
  const n = countRuns(counts).join(' or ');
  return count(n, SIDE[side]);
};

const steps: Readonly<Record<StepId, readonly [name: string, why: string]>> = {
  NEW_BASE_TRANSMUTE: ['Transmute a base', 'Gives a white base one random modifier. What you get decides the next move.'],
  NEW_MAGIC_BASE: ['New Magic base', 'Start with a fresh random Magic base (1 prefix, 1 suffix), counted as 1 use.'],
  AUGMENT: ['Augment', 'Adds one more modifier to a Magic item, on a side that still has room.'],
  REGAL: ['Regal', 'Turns the Magic item Rare. It keeps its modifiers and gains a random one.'],
  EXALT: ['Exalt', 'Adds one random modifier, prefix or suffix.'],
  OMEN_SINISTRAL_EXALT: ['Exalt a prefix', 'The omen makes sure this adds a prefix.'],
  OMEN_DEXTRAL_EXALT: ['Exalt a suffix', 'The omen makes sure this adds a suffix.'],
  OMEN_GREATER_EXALT: ['Exalt two modifiers', 'The omen makes this Exalted Orb add two random modifiers, prefix or suffix.'],
  OMEN_SINISTRAL_GREATER_EXALT: ['Exalt two prefixes', 'Both omens together make this Exalted Orb add two prefixes at once.'],
  OMEN_DEXTRAL_GREATER_EXALT: ['Exalt two suffixes', 'Both omens together make this Exalted Orb add two suffixes at once.'],
  CHAOS: ['Chaos', 'Removes a random modifier, then adds a random one.'],
  OMEN_SINISTRAL_ERASURE_CHAOS: ['Chaos a prefix', 'Only removes a prefix. If suffixes are full, the new modifier is a prefix too.'],
  OMEN_DEXTRAL_ERASURE_CHAOS: ['Chaos a suffix', 'Only removes a suffix. If prefixes are full, the new modifier is a suffix too.'],
  OMEN_WHITTLING_CHAOS: ['Whittle the lowest', 'Always removes the lowest level modifier, then adds a random one.'],
  ANNUL: ['Annul', 'Removes a random modifier to open a slot.'],
  OMEN_SINISTRAL_ANNUL: ['Annul a prefix', 'Only removes a prefix. Suffixes are safe.'],
  OMEN_DEXTRAL_ANNUL: ['Annul a suffix', 'Only removes a suffix. Prefixes are safe.'],
  OMEN_LIGHT_ANNUL: ['Annul the desecrated modifier', 'Only removes the desecrated modifier. The rest are safe.'],
  FRACTURE: ['Fracture', 'Locks one random modifier for good. If it picks the right one, you can never lose it.'],
  FORGEMARK_P: ['Forgemark a prefix', 'Sacrifices a junk prefix to roll and lock a new prefix, keeping the rarity.'],
  FORGEMARK_S: ['Forgemark a suffix', 'Sacrifices a junk suffix to roll and lock a new suffix, keeping the rarity.'],
  BLOODMARK: ['Bloodmark a suffix', 'Sacrifices a junk suffix to roll and lock a Bloodvial suffix, keeping the rarity.'],
  ESSENCE_REGAL: ['Use an essence', 'Turns the Magic item Rare with a guaranteed modifier. !It does not work on Rare items.!'],
  ESSENCE_PERFECT: ['Use a Perfect Essence', 'Swaps a random modifier for a guaranteed one. Rare items only.'],
  ESSENCE_SINISTRAL_CRYST: ['Essence over a prefix', 'The omen makes the Perfect Essence remove only a prefix.'],
  ESSENCE_DEXTRAL_CRYST: ['Essence over a suffix', 'The omen makes the Perfect Essence remove only a suffix.'],
  DESECRATE_SINISTRAL: ['Desecrate a prefix', 'Reveals three modifiers to choose from. Yours may be one of them.'],
  DESECRATE_DEXTRAL: ['Desecrate a suffix', 'Reveals three modifiers to choose from. Yours may be one of them.'],
  DESECRATE_SINISTRAL_ECHOES: ['Desecrate a prefix', 'Reveals three modifiers. If yours is missing, reroll them once.'],
  DESECRATE_DEXTRAL_ECHOES: ['Desecrate a suffix', 'Reveals three modifiers. If yours is missing, reroll them once.'],
  DESECRATE_SINISTRAL_LICH: ['Desecrate a Lich prefix', 'The omen guarantees the first choice is from the target Lich.'],
  DESECRATE_DEXTRAL_LICH: ['Desecrate a Lich suffix', 'The omen guarantees the first choice is from the target Lich.'],
  DESECRATE_SINISTRAL_LICH_ECHOES: ['Desecrate a Lich prefix', 'Guarantees the target Lich on the first choice, with one reroll.'],
  DESECRATE_DEXTRAL_LICH_ECHOES: ['Desecrate a Lich suffix', 'Guarantees the target Lich on the first choice, with one reroll.'],
};

function missed(o: Extract<OutcomeText, { type: 'abyssMissed' }>, name: TargetName): string {
  if (o.poolJam) {
    if (o.poolJam.kind === 'extra') return `Missed, and the junk you have to take blocks {${name(o.poolJam.target, 'extra')}}`;
    if (o.poolJam.kind === 'extra2') return `Missed, and the junk you have to take blocks {${name(o.poolJam.target, 'extra2')}}`;
    if (o.poolJam.kind === 'sym1_extra') {
      return `Missed, and the junk you have to take blocks {${name(o.poolJam.target, 'sym')}} and {${name(o.poolJam.target, 'extra')}}`;
    }
    return o.poolJam.kind === 'sym2'
      ? `Missed, and the junk you have to take blocks 2 {${name(o.poolJam.target, 'sym')}}`
      : `Missed, and the junk you have to take blocks {${name(o.poolJam.target, 'sym')}}`;
  }
  return o.blocks === null
    ? 'Missed, so you have to take a junk desecrated modifier'
    : `Missed, and the junk you have to take blocks {${refName(o.blocks, name)}}`;
}

function outcome(o: OutcomeText, name: TargetName): string {
  const names = (targets: readonly TargetRef[]) => and.format(targets.map((t) => `{${refName(t, name)}}`));
  const replacing = (side: AffixSide | null, freed?: readonly TargetRef[]) =>
    freed ? `, replacing the modifier blocking ${names(freed)}` : side ? `, replacing a junk ${SIDE[side]}` : '';
  switch (o.type) {
    case 'lockedBlocker': return 'Locked a modifier that keeps a target out';
    case 'lockedPoolBlocker': return `Locked a related modifier blocking ${names([o.target])}`;
    case 'lockedTarget': return `Locked ${names([o.target])}`;
    case 'lockedJunk': return `Locked a junk ${SIDE[o.side]}`;
    case 'gainedAndLost': return `Hit ${names(o.gained)}, but lost ${names(o.lost)}`;
    case 'gainedAndBlocked': return `Hit ${names(o.gained)}, but also rolled a related modifier blocking ${names(o.blocked)}`;
    case 'gained': {
      const verb = { roll: 'Hit', essence: 'Guaranteed', abyss: 'Revealed', forgemark: 'Forgemarked', bloodmark: 'Bloodmarked' }[o.via];
      return `${verb} ${names(o.gained)}${replacing(o.replaced, o.freed)}${o.junk ? ` and a junk ${SIDE[o.junk]}` : ''}`;
    }
    case 'lostToBlocker': return `Lost ${names(o.lost)} and rolled a related modifier blocking ${names(o.blocked)}`;
    case 'blocked': return `Rolled a related modifier that does not count and blocks ${names(o.targets)}${replacing(o.replaced, o.freed)}${o.junk ? `, plus a junk ${SIDE[o.junk]}` : ''}`;
    case 'unblocked': return `Removed the modifier blocking ${names(o.targets)}${o.added ? ` and rolled a junk ${SIDE[o.added]}` : ''}`;
    case 'lost': return `Lost ${names(o.lost)}${o.added ? ` and rolled a junk ${SIDE[o.added]}` : ''}`;
    case 'abyssMissed': {
      const went = o.lost ? `. Lost ${names(o.lost)}` : o.freed ? `. Removed the modifier blocking ${names(o.freed)}` : '';
      return missed(o, name) + went;
    }
    case 'removedJunk': return `Removed a junk ${o.side ? SIDE[o.side] : 'modifier'}`;
    case 'swappedJunk': return `Swapped a junk ${SIDE[o.removed]} for a junk ${SIDE[o.added]}`;
    case 'addedTwoJunk':
      return o.p === 2 ? 'Rolled two junk prefixes' : o.s === 2 ? 'Rolled two junk suffixes' : 'Rolled a junk prefix and a junk suffix';
    case 'addedJunk': return `Rolled a junk ${SIDE[o.side]}`;
    case 'becameMagicEmpty': return 'Became an empty Magic item';
    case 'stillJunk': return 'Still junk';
  }
}

function slot(s: RouteSlot, name: TargetName, modName: ModName): string {
  switch (s.kind) {
    case 'hit': return s.desecrated ? `${name(s.target, s.variant)} (Desecrated)` : name(s.target, s.variant);
    case 'locked': return name(s.target, s.variant);
    case 'blocker':
    case 'lockedBlocker': return `Blocks ${name(s.target, s.variant)}`;
    case 'junk':
    case 'lockedJunk': return `Junk ${SIDE[s.side]}`;
    case 'empty': return `Open ${SIDE[s.side]}`;
    case 'ownJunk':
    case 'lockedOwnJunk': return modName(s.modId);
    case 'abyssJunk':
      if (s.poolJam) {
        if (s.poolJam.kind === 'extra') return `Desecrated junk, blocks ${name(s.poolJam.target, 'extra')}`;
        if (s.poolJam.kind === 'extra2') return `Desecrated junk, blocks ${name(s.poolJam.target, 'extra2')}`;
        if (s.poolJam.kind === 'sym1_extra') {
          return `Desecrated junk, blocks ${name(s.poolJam.target, 'sym')} and ${name(s.poolJam.target, 'extra')}`;
        }
        return s.poolJam.kind === 'sym2'
          ? `Desecrated junk, blocks 2 ${name(s.poolJam.target, 'sym')}`
          : `Desecrated junk, blocks ${name(s.poolJam.target, 'sym')}`;
      }
      return s.blocks === null ? 'Desecrated junk' : `Desecrated junk, blocks ${name(s.blocks)}`;
  }
}

function error(e: ErrorDetail, name: TargetName): string {
  switch (e.code) {
    case 'badDataset': return `Invalid data: ${e.field}`;
    case 'datasetIncomplete': return 'The data file is missing its bases, mods or weaponClasses list.';
    case 'unknownBase': return `Unknown base: ${e.baseId}`;
    case 'noTargets': return 'Pick at least one modifier.';
    case 'tooManyTargets': return `Pick at most ${e.max} modifiers (${e.maxP} prefixes and ${e.maxS} suffixes).`;
    case 'sidesOverfull': return `Too many modifiers: prefixes ${e.used.P}/${e.maxP}, suffixes ${e.used.S}/${e.maxS}.`;
    case 'targetNotInPool':
      return `"${name(e.target)}" cannot appear on ${e.baseName} at item level ${e.ilvl}. The base may exclude it, or the item level is too low.`;
    case 'magicModNotInPool':
      return `The starting Magic ${SIDE[e.side]} cannot appear on ${e.baseName} at item level ${e.ilvl}.`;
    case 'magicModsClash':
      return 'Two modifiers on the starting item belong to the same modifier group and cannot appear together.';
    case 'rareModNotOnBase':
      return `Modifier ${e.mod + 1} of the starting Rare item cannot appear on ${e.baseName} at item level ${e.ilvl}.`;
    case 'rareModsOverfull':
      return `The starting Rare item has no modifiers or too many: prefixes ${e.used.P}/${e.maxP}, suffixes ${e.used.S}/${e.maxS}.`;
    case 'rareSourcesClash': return 'A Rare item has at most one fractured and one desecrated modifier, and they cannot be the same one.';
    case 'tooManyStates': return `This goal is too complex to solve (over ${e.max} states). Pick fewer modifiers.`;
    case 'unreachable': return 'The allowed methods cannot make this combination. Allow more methods or change a modifier.';
    case 'noSafeRoute':
      return 'No route can finish this item without the risk of ruining it, and this base cannot be replaced. A locked junk modifier may be taking the place of a target. Change a target or allow more methods.';
    case 'badProbabilities': return `Transition odds add up to ${e.sum} instead of 1.`;
    case 'missingPrice': return `Missing price for ${e.item}.`;
    case 'priceFetchFailed': return 'Could not fetch poe.ninja prices right now. Try again later.';
    case 'notSolvedYet': return 'Solve a route before running the Monte Carlo check.';
    case 'solveTimedOut': return `Solving took more than ${e.seconds} seconds and was stopped. Pick fewer modifiers or simplify your limits.`;
    case 'workerCrashed': return 'The solver stopped responding. Reload the page and try again.';
    case 'unexpected': return e.message;
  }
}

const macros: Readonly<Record<MacroCategory, string>> = {
  weapon: 'Weapon',
  armour: 'Armour',
  offhand: 'Off-hand',
  accessory: 'Jewellery',
  jewel: 'Jewel',
};
const defences: Readonly<Record<DefenceArchetype, string>> = {
  str: 'Armour',
  dex: 'Evasion',
  int: 'Energy Shield',
  str_dex: 'Armour / Evasion',
  str_int: 'Armour / Energy Shield',
  dex_int: 'Evasion / Energy Shield',
  str_dex_int: 'All three',
};
const methods: Readonly<Record<Method, string>> = {
  essences: 'Essences',
  omens: 'Omens',
  fracture: 'Fracturing Orb',
  desecration: 'Desecration',
  forgemark: 'Forgemarks',
  bloodmark: 'Bloodmarks',
};
const currencyGroups: Readonly<Record<CurrencyGroupId, string>> = {
  orbs: 'Basic orbs',
  omens: 'Omens',
  essences: 'Essences',
  desecration: 'Desecration',
  forgemark: 'Forgemarks',
  bloodmark: 'Bloodvials',
};
const essenceTiers: Readonly<Record<EssenceTier, string>> = {
  lesser: 'Lesser Essences',
  normal: 'Regular Essences',
  greater: 'Greater Essences',
  perfect: 'Perfect Essences',
};
const orbTiers: Readonly<Record<CurrencyTier, string>> = { normal: 'Normal', greater: 'Greater', perfect: 'Perfect' };
const sources: Readonly<Record<AffixSource, string>> = { roll: 'Rolled', essence: 'Perfect Essence', abyss: 'Desecrated', bloodmark: 'Bloodmark', genesis: 'Genesis Tree', otherworldly: 'Otherworldly' };
const modSources: Readonly<Record<ModSource, string>> = { plain: 'Rolled', fractured: 'Fractured', desecrated: 'Desecrated', crafted: 'Crafted' };

export const en: Messages = {
  title: 'PoE Blueprint | PoE2 Crafting Route Planner',
  site: 'PoE Blueprint',
  side: { P: 'Prefix', S: 'Suffix' },
  macros,
  defences,
  methods,
  currencyGroups,
  essenceTiers,
  orbTiers,
  sources,
  modSources,
  numberFormat: new Intl.NumberFormat('en'),
  underTenth: 'under 0.1',

  steps,
  outcome,
  slot,
  error,
  desecratedLeft: { kept: 'The desecrated modifier is still there', gone: 'The desecrated modifier is gone' },
  lowJunk: (j) =>
    `Unlocked junk modifiers below level ${j.below}: ${
      j.sides
        ? j.sides.map((x) => `${sideCount(x.prefixes, 'P')} and ${sideCount(x.suffixes, 'S')}`).join(', or ')
        : range(j)
    }`,
  loading: 'Loading…',
  loadingSlow: 'This is taking longer than usual',
  loadingSlowNote: 'If nothing appears, reload the page.',
  crashed: 'Something went wrong',
  reload: 'Reload',
  loadFailed: 'Could not load the item data',
  reloadBecause: (reason) => `Reload the page. Reason: ${reason}`,

  solving: 'Finding the best route',
  unsolvable: 'No route found',
  averageUses: (n) => `${count(n, 'use')} on average`,
  averageCost: (cost) => `${cost} on average`,
  costAndUses: (cost, uses) => `${cost} (${uses} ${noun(uses, 'use')})`,
  solved: (uses, bases, _unit, baseRarity = 0) =>
    `Takes *${uses}* currency ${noun(uses, 'use')} and *${bases}* ${baseRarity === 1 ? 'Magic' : 'white'} ${noun(bases, 'base')} on average`,
  solvedCost: (cost, bases, _unit, baseRarity = 0) =>
    `Costs *${cost}* and *${bases}* ${baseRarity === 1 ? 'Magic' : 'white'} ${noun(bases, 'base')} on average`,
  solvedMagicOnly: (uses) => `From this Magic item, takes *${uses}* currency ${noun(uses, 'use')} on average`,
  solvedCostMagicOnly: (cost) => `From this Magic item, costs *${cost}* on average`,
  solvedMagicNoFresh: (uses, saved, baseRarity = 0) =>
    `From this Magic item, takes *${uses}* currency ${noun(uses, 'use')} on average, saving *${saved}* over a ${baseRarity === 1 ? 'Magic' : 'white'} base`,
  solvedCostMagicNoFresh: (cost, fresh, baseRarity = 0) =>
    `From this Magic item, costs *${cost}* on average, or *${fresh}* from a ${baseRarity === 1 ? 'Magic' : 'white'} base`,
  solvedMagicWithFresh: (uses, saved, bases, _unit, baseRarity = 0) =>
    `From this Magic item, takes *${uses}* currency ${noun(uses, 'use')} on average, saving *${saved}* over a ${baseRarity === 1 ? 'Magic' : 'white'} base, plus *${bases}* backup ${baseRarity === 1 ? 'Magic' : 'white'} ${noun(bases, 'base')}`,
  solvedCostMagicWithFresh: (cost, fresh, bases, _unit, baseRarity = 0) =>
    `From this Magic item, costs *${cost}* on average, or *${fresh}* from a ${baseRarity === 1 ? 'Magic' : 'white'} base. Expect *${bases}* backup ${baseRarity === 1 ? 'Magic' : 'white'} ${noun(bases, 'base')}`,
  solvedMagicDiscard: (uses, bases, _unit, baseRarity = 0) =>
    `!Not worth keeping (saves 0 uses)! Start from a ${baseRarity === 1 ? 'Magic' : 'white'} base instead for *${uses}* currency ${noun(uses, 'use')} and *${bases}* ${baseRarity === 1 ? 'Magic' : 'white'} ${noun(bases, 'base')} on average`,
  solvedCostMagicDiscard: (cost, bases, _unit, baseRarity = 0) =>
    `!Not worth keeping! Start from a ${baseRarity === 1 ? 'Magic' : 'white'} base instead for *${cost}* and *${bases}* ${baseRarity === 1 ? 'Magic' : 'white'} ${noun(bases, 'base')} on average`,

  solvedRareOnly: (uses) => `From this Rare item, takes *${uses}* currency ${noun(uses, 'use')} on average`,
  solvedCostRareOnly: (cost) => `From this Rare item, costs *${cost}* on average`,
  solvedRare: (uses, fresh, bases, _unit, baseRarity = 0) => {
    const base = baseRarity === 1 ? 'Magic' : 'white';
    return `From this Rare item, takes *${uses}* currency ${noun(uses, 'use')} on average, or *${fresh}* from a ${base} base${bases === null ? '' : `. Expect *${bases}* backup ${base} ${noun(bases, 'base')}`}`;
  },
  solvedCostRare: (cost, fresh, bases, _unit, baseRarity = 0) => {
    const base = baseRarity === 1 ? 'Magic' : 'white';
    return `From this Rare item, costs *${cost}* on average, or *${fresh}* from a ${base} base${bases === null ? '' : `. Expect *${bases}* backup ${base} ${noun(bases, 'base')}`}`;
  },
  solvedRareDiscard: (fresh, keep, bases, _unit, baseRarity = 0) => {
    const base = baseRarity === 1 ? 'Magic' : 'white';
    return `!This Rare item is not worth keeping!: ${keep === null ? 'it cannot be finished' : `working on it takes about *${keep}* ${noun(keep, 'use')}`}. A ${base} base takes *${fresh}* currency ${noun(fresh, 'use')} and *${bases}* ${noun(bases, 'base')} on average`;
  },
  solvedCostRareDiscard: (fresh, keep, bases, _unit, baseRarity = 0) => {
    const base = baseRarity === 1 ? 'Magic' : 'white';
    return `!This Rare item is not worth keeping!: ${keep === null ? 'it cannot be finished' : `working on it costs about *${keep}*`}. A ${base} base costs *${fresh}* and *${bases}* ${base} ${noun(bases, 'base')} on average`;
  },
  solvedRareClose: (fresh, keep, bases, _unit, baseRarity = 0) => {
    const base = baseRarity === 1 ? 'Magic' : 'white';
    return `Keeping this Rare item or not makes little difference: working on it takes about *${keep}* ${noun(keep, 'use')}, while a ${base} base takes *${fresh}* currency ${noun(fresh, 'use')} and *${bases}* ${noun(bases, 'base')} on average. The route starts from a ${base} base`;
  },
  solvedCostRareClose: (fresh, keep, bases, _unit, baseRarity = 0) => {
    const base = baseRarity === 1 ? 'Magic' : 'white';
    return `Keeping this Rare item or not makes little difference: working on it costs about *${keep}*, while a ${base} base costs *${fresh}* and *${bases}* ${base} ${noun(bases, 'base')} on average. The route starts from a ${base} base`;
  },
  aboutEqual: 'Both take about the same number of uses, so keeping it is up to you.',
  aboutEqualCost: 'Counting time, both cost about the same, so keeping it is up to you.',
  improving: (omen) =>
    `This is a quick first route${omen ? ` that leaves out ${omen}` : ''}. A more exact one is being worked out and will replace it, but not while you follow along.`,
  skippedOmen: (omen) => `This goal is too big to plan around ${omen}. A route with it may take fewer uses, for some goals far fewer.`,
  skippedOmenCost: (omen) => `This goal is too big to plan around ${omen}. A route with it may cost less, for some goals far less.`,
  refining: 'Sharpening the count with a simulation…',
  refiningCost: 'Sharpening the cost with a simulation…',
  refined: (trials, percent) =>
    `Count checked with ${trials} simulated crafts, to within ±${percent}%. The weights are estimates, and that error is not included.`,
  refinedCost: (trials, percent) =>
    `Cost checked with ${trials} simulated crafts, to within ±${percent}%. Weight estimates and market swings are not included.`,

  pickClass: 'Pick a type',
  classGroups: 'Item categories',
  base: 'Base',
  pickBase: () => 'Pick a base',
  pickClassFirst: () => 'Pick a type first',
  pickBaseFirst: 'Pick a base first',
  defenceTypes: 'Defence types',
  all: 'All',
  showAllBases: (n) => `Show all ${n}`,
  showTopBases: 'Show top bases only',
  physicalDamage: (min, max) => `Physical Damage ${min}–${max}`,
  attacksPerSecond: (n) => `Attacks per Second ${n}`,
  armour: (n) => `Armour ${n}`,
  evasion: (n) => `Evasion ${n}`,
  energyShield: (n) => `Energy Shield ${n}`,
  block: (n) => `Block ${n}%`,
  jewelBase: 'Jewel base',
  requiresLevel: (n) => `Requires Level ${n}`,

  findAffix: (side) => `Find a ${SIDE[side]}`,
  noAffixFound: (side) => `No matching ${SIDE[side]}.`,
  rollChanceNote: (side) => `Percentages show the chance to hit one of the top two tiers when adding a random ${SIDE[side]}.`,
  canUseEssence: (essence) => `${essence} works`,
  essenceGuarantees: (essence) => `Guaranteed by ${essence}`,
  remove: (affix) => `Remove ${affix}`,
  lowestTier: 'Lowest tier to accept',
  atLeast: (affix) => `At least ${affix}`,
  oneModifier: (lines) => `One modifier, shown on ${lines} lines in game`,
  poolCount: 'Count',
  poolIncludeChaos: 'Include Chaos',
  poolProgress: (have, need) => `${have} / ${need} on item`,
  poolNeedMore: (n) => `${n} more`,
  poolChaosAlso: (text) => `Chaos min: ${text}`,
  poolEleName: 'Elemental Resistance',
  poolChaosName: 'Chaos Resistance',
  poolGroupName: {
    FireResistance: 'Fire Res',
    ColdResistance: 'Cold Res',
    LightningResistance: 'Lightning Res',
    ChaosResistance: 'Chaos Res',
    Strength: 'Str',
    Dexterity: 'Dex',
    Intelligence: 'Int',
  },
  poolAttrShort: { Strength: 'Str', Dexterity: 'Dex', Intelligence: 'Int' },
  poolAttrName: 'Attribute',
  sideFull: (side) => `No open ${SIDE[side]}`,
  sameGroup: (other) => `Cannot be combined with ${other}`,
  oneAbyss: 'Only one desecrated modifier per item',
  oneEssence: 'Only one Perfect Essence modifier per item',
  oneBloodmark: 'Only one Bloodmark modifier per item',
  methodOff: (method) => `${methods[method]} turned off`,
  baseGone: 'The base in this link was not found. Pick another one.',
  affixesLost: (n) => `Removed ${count(n, 'modifier')} from the link that this base cannot have`,
  affixesDropped: (affixes) => `Removed because this base cannot have or fit it: ${and.format(affixes)}`,
  pasteItem: 'Paste an item',
  copyFirst: 'First copy it in game with Ctrl+C or Ctrl+Alt+C',
  itemImported: (n) => `Pasted, found ${count(n, 'modifier')}.`,
  itemSkipped: (lines) => `Skipped modifiers that cannot be crafted: ${and.format(lines)}`,
  itemRejected: {
    poe1: 'This is a Path of Exile 1 item. Only Path of Exile 2 items can be crafted here.',
    unique: 'Unique items have fixed modifiers and cannot be crafted.',
    notEquipment: 'Only equipment with modifiers can be imported.',
    unknownBase: 'The base type of this item was not found.',
    unidentified: 'This item is unidentified. Identify it, then paste it again.',
  },
  itemLocked: {
    corrupted: 'This item is corrupted and cannot be crafted. Its modifiers are now your targets.',
    mirrored: 'This item is mirrored and cannot be crafted. Its modifiers are now your targets.',
    sanctified: 'This item is sanctified and cannot be crafted. Its modifiers are now your targets.',
  },

  limits: 'Methods',
  modeAndPrices: 'Mode & prices',
  modePriceBlindShort: 'Ignores prices',
  modes: { steps: 'Fewest uses', thrifty: 'Thrifty', balanced: 'Balanced', fast: 'Fast' },
  modeNoteSteps: 'Aims for the fewest currency uses and ignores prices.',
  stepsPriceBlindHint: 'Fewest uses mode: minimizes currency uses and ignores market prices.',
  priceFallbackNotice: 'Could not load poe.ninja prices, so the route temporarily switched to "Fewest uses" mode (minimizes uses and ignores currency prices).',
  switchToBalanced: 'Use Balanced',
  retryPrices: 'Retry prices',
  modeNote: (mode, divine) =>
    `${{ thrifty: 'Spends more time and bases to pay less', balanced: 'Balances money against time', fast: 'Pays more for fewer bases and uses' }[mode]}. An hour counts as ${divine} Divine Orbs.`,
  basePrice: (base) => `${base} price`,
  basePriceUnit: 'Base price currency',
  basePriceNote: 'poe.ninja has no base prices, so enter what you see on the trade site.',
  displayUnit: 'Show costs in',
  unitLabels: { exalted: 'Exalted', divine: 'Divine', chaos: 'Chaos' },
  unitShort: { exalted: 'Ex', divine: 'Div', chaos: 'C' },
  priceSource: 'Prices from poe.ninja',
  priceLoading: 'Fetching poe.ninja prices…',
  priceError: 'Could not fetch poe.ninja prices. Retry or try again later.',
  priceNeedData: 'Wait for poe.ninja prices to load.',
  refreshPrices: 'Refresh',
  priceRateNote: (league, exPerDiv, chaosPerDiv) => `${league} · 1 Div = ${exPerDiv} Ex = ${chaosPerDiv} C`,
  everythingAllowed: 'All allowed',
  without: (off) => `No ${or.format(off.map((m) => methods[m]))}`,
  withoutItems: (names) => `No ${or.format(names)}`,
  disabledCount: (n) => `${count(n, 'currency')} turned off`,
  currencyOff: (name) => `${name} turned off`,
  turnAllOn: 'All on',
  turnAllOff: 'All off',
  noTransmuteOnJewels: 'Jewels have no white base',
  noEssenceOnJewels: 'Essences do not work on jewels',
  noBloodmarkOnJewels: 'Bloodmarks do not work on jewels',
  noBloodmarkOnItem: 'Bloodmarks do not work on this item',
  highestOrb: 'Best orbs to use',
  itemLevel: 'Item Level',
  runes: 'Runes',
  runeSockets: (used, max) => `${used} / ${max} sockets`,
  runeSocketsFull: (max) => `Socket limit reached (${max}, incl. Exceptional)`,
  runeSummary: (names, count) => ` (also ~*${count}* each of ${and.format(names)})`,

  startWhite: 'White base',
  startMagicBase: 'Magic base',
  itemState: (rarity, ilvl) => `${rarity}, item level ${ilvl}`,
  heldMods: 'Already on this item',
  heldNone: 'None',
  heldHint: 'Leave these empty for a new white base. If you have a Magic item, pick its modifiers.',
  heldHintMagicBase: 'Leave empty to start from random Magic bases. Pick modifiers if you already have one.',
  askHeldMod: (side) => `Which ${SIDE[side]} does it have?`,
  startFrom: 'Starting item',
  startFresh: (baseRarity) => (baseRarity === 1 ? 'Magic' : 'Normal or Magic'),
  haveRare: 'Have a Rare item? Choose "Rare" first.',
  heldHintRare: 'Fill in every modifier on this Rare item, then tick the ones to keep.',
  rareOnlyBase: 'This base is always Rare. A ruined one cannot be replaced, so only routes that cannot ruin it are shown.',
  askHeldRare: (side) => `Which ${SIDE[side]} does this Rare item have?`,
  keep: 'Keep',
  keepMod: (affix) => `Keep ${affix}`,
  modSource: 'Where this modifier comes from',
  unread: (line) => (line ? `Not recognised: ${line}` : 'One modifier was not recognised'),
  pickAs: (side) => `Pick a ${SIDE[side]}`,
  notAModifier: 'Not a modifier, skip it',
  askUnread: (n) => `${count(n, 'modifier')} not recognised. Pick what the item shows in game to get a route.`,
  askRareMods: 'First fill in the modifiers on this Rare item.',
  askKeep: 'Tick the modifiers to keep, then pick what to add.',
  makeFromFresh: (baseRarity) => `Make the same item from a ${baseRarity === 1 ? 'Magic' : 'white'} base`,
  rareBase: 'Starting Rare item',
  yourTargets: 'Your targets',
  otherAffixes: 'Other modifiers',
  wantMods: 'Craft into',
  addMods: 'Still to add',
  onItem: (tier) => `On item: T${tier}`,
  onItemReplace: (tier, want) => `On item: T${tier}, replace with T${want}${want > 1 ? ' or better' : ''}`,
  replaceWith: (want) => `Replace with T${want}${want > 1 ? ' or better' : ''}`,
  askMoreMods: 'This item already has everything you want. Pick what else to add.',
  exactTier: 'Modifier tier on item',
  magicRole: { blocker: 'Blocks a target', junk: 'Junk modifier' },
  magicBase: 'Starting Magic item',

  legend: { act: 'Black: do', good: 'Green: good', plain: 'White: no gain', alt: 'Orange: worse', brick: 'Red: new base' },
  askItem: 'What do you want to craft?',
  intro: 'Pick an item type and the modifiers you want. The route will appear here.',
  askAffixes: 'Now pick the prefixes and suffixes you want.',
  shopping: 'Average materials',
  shoppingTotal: 'Estimated total',
  whiteBase: 'White base',
  blueBase: 'Magic base',
  freshMagicBase: 'New Magic base',
  disclaimer: 'Odds use community weight estimates, not official numbers. The route aims for the fewest currency uses and ignores prices.',
  costDisclaimer: (league) =>
    `Odds use community weight estimates. Currency uses ${league || 'poe.ninja'} prices, and bases the price you enter.`,
  costNoteRune: ' (rune cost per fresh base included)',
  dataVersion: (v) => `PoE2 ${v}`,
  dataSyncedOn: (date) => `Data synced ${date}`,
  dataVersionTitle: 'View synced data version and source',

  startHere: 'Start here',
  afterRestart: 'After new base',
  startStepNav: (step) => `${step} (start)`,
  restartStepNav: (step) => `${step} (new base)`,
  rarelyUsed: 'Rarely needed',
  usedOnce: '1 use',
  usedTimes: (n) => `${count(n, 'use')} on average`,
  moreSituations: (n) => `Show ${n} more ${noun(n, 'situation')}`,
  hiddenSituations: (n, visits) => `${n} hidden, reached ${count(visits, 'time')} on average in total`,
  moreOutcomes: (n) => `${n} more rare ${noun(n, 'outcome')}`,
  hiddenOutcomes: (restPct, head, headPct) => `${restPct} total (top ${head} cover ${headPct})`,
  showAllOutcomes: (n) => `Show all ${n}`,
  onlyGoodOutcomes: (n) => `Hits only (${n})`,
  onlyBlockedOutcomes: (n) => `Blockers only (${n})`,
  foldOutcomes: 'Hide rare outcomes',
  rarity: { 1: 'Magic', 2: 'Rare' },
  locked: 'Locked',
  use: (materials) => {
    if (materials.length === 0) return 'Start with a fresh Magic base';
    const used = materials.map((m) => `[${m}]`);
    const last = used.pop();
    return used.length ? `Activate ${and.format(used)}, then use ${last}` : `Use ${last}`;
  },
  useNewMagicBase: 'Start with a fresh Magic base',
  essenceCaveat: 'If the junk on the Magic item is a lower tier of the same modifier, the essence cannot be used. Switch to a new base.',
  done: 'Done',
  nextBase: 'Start a new white base',
  nextMagicBase: 'Start a new Magic base',
  again: 'Do it again',
  removedOwn: (mods) => `Removed: ${mods.join(' or ')}`,
  then: (step, uses) => `Next: ${step}. About ${uses} more ${noun(uses, 'use')}`,
  thenCost: (step, cost) => `Next: ${step}. About ${cost} more`,

  moveView: 'Move the view',
  usesDone: (n) => `${count(n, 'use')} done`,
  stepBack: 'Back',
  stopFollowing: 'Stop following',
  showBetter: (uses) => `Use the better route (${uses} uses)`,
  showBetterCost: (cost) => `Use the better route (${cost})`,
  toChoices: 'Choices',
  fitAll: 'Fit all',
  zoomOut: 'Zoom out',
  zoomIn: 'Zoom in',
  follow: 'Follow along',

  toItem: 'Back to the item',
  copied: 'Copied',
  copyLink: 'Copy link',
  linkCopied: 'Link copied',
  fullLinkCopied: 'Short links are unavailable right now, so the full link was copied.',
  copyBlocked: 'Your browser blocked copying. Copy the URL from the address bar instead.',
  menu: 'Menu',
  undo: 'Undo',
  startOver: 'Start over',
  help: 'Help',
  close: 'Close',

  helpColourList: {
    act: ['Black', 'What to do'],
    good: ['Green', 'A good result'],
    plain: ['White', 'No progress'],
    alt: ['Orange', 'A step back'],
    brick: ['Red', 'Start over with a new base'],
  },

  creator: {
    title: 'Creator board | PoE Blueprint',
    description: 'Draw your own Path of Exile 2 crafting guide: place steps, items, currency and outcomes on a board, and connect them.',
    name: 'Creator board',
    toPlanner: 'Back to the planner',

    parts: { step: 'Step', item: 'Item', currency: 'Currency', outcome: 'Outcome', note: 'Note', frame: 'Group' },
    about: {
      step: 'What to do here',
      item: 'The prefixes and suffixes it has now',
      currency: 'The currency to use here',
      outcome: 'A possible result and its chance',
      note: 'A reminder or remark',
      frame: 'Puts a frame around related cards',
    },
    toolbar: 'Parts',
    toolbarHint: 'Click it or drag it onto the board. To draw a path, drag from the dot on the right of a card to another card.',
    boxSelect: 'Box select',
    showJumps: 'Show jumps',
    fresh: { step: 'New step', prefix: 'Empty prefix', suffix: 'Empty suffix', outcome: 'New outcome', frame: 'New group' },
    sample: { step: 'Perfect Chaos Orb', prefix: 'Physical Damage', suffix: 'Attack Speed', outcome: 'Hit {Physical Damage}', note: 'Check the suffixes before you use an Exalted Orb.', frame: 'Stage one' },
    pickCurrency: 'Pick a currency',
    writeNote: 'Write something…',

    boardName: 'Board name',
    untitled: 'Untitled board',
    newBoard: 'New board',
    switchBoard: 'Switch board',
    more: 'More',
    importFile: 'Import file',
    exportFile: 'Export',
    deleteBoard: 'Delete this board',
    askDelete: (title) => `Delete "${title}"? This cannot be undone.`,
    undo: 'Undo',
    redo: 'Redo',
    saved: 'Saved in this browser',
    saving: 'Saving…',
    conflict: 'Another tab changed this board, so your changes here are not saved. Export them first, then reload.',
    saveFailed: (reason) => `Saving failed. Export the board first. ${reason}`,
    createFailed: (reason) => `Could not create the board: ${reason}`,
    importFailed: (reason) => `Could not import the file: ${reason}`,
    deleteFailed: (reason) => `Could not delete the board: ${reason}`,
    badFile: 'This is not a usable board file. Your current board has not changed.',
    unreadable: 'This board cannot be read',
    unreadableNote: 'The original data is still there and was not overwritten.',
    downloadRaw: 'Download the original data',
    openNew: 'Open a new board',
    unavailable: 'The board did not open',
    unavailableNote: (reason) => `Your browser may be blocking site storage. ${reason}`,

    edit: 'Edit',
    closeEdit: 'Close the editor',
    path: 'Path',
    picked: (n) => `${n} selected`,
    connect: 'Connect left to right',
    duplicate: 'Duplicate',
    remove: 'Delete',
    removeItem: (name) => `Remove ${name}`,
    heading: 'Title',
    text: 'Description',
    foot: 'Small print',
    rarity: 'Rarity',
    hint: 'Remark',
    outcome: 'Outcome',
    chance: 'Chance (optional)',
    chanceRange: 'Enter 0 to 100',
    tone: 'How good it is',
    tones: { good: 'Good', neutral: 'Neutral', loss: 'Worse', brick: 'Bricked' },
    next: 'What to do next',
    nextExample: 'For example: back to the last step',
    note: 'Note',
    side: { P: 'Prefix', S: 'Suffix' },
    addLine: (side) => `+ Add a ${SIDE[side]}`,
    line: (side, n) => `${side === 'P' ? 'Prefix' : 'Suffix'} ${n}`,
    lineKind: (line) => `Kind of ${line}`,
    lineKinds: { hit: 'Wanted', blocker: 'Blocker', junk: 'Junk', ownJunk: 'Original junk', abyssJunk: 'Abyss junk', empty: 'Empty' },
    lock: 'Lock',
    lockLine: (line) => `Lock ${line}`,
    materials: 'Currency',
    materialGroups: { all: 'All', orbs: 'Currency', omens: 'Omens', essences: 'Essences', desecration: 'Desecration', forgemark: 'Forgemarks', bloodmark: 'Bloodvials', runes: 'Runes', catalysts: 'Catalysts', emotions: 'Emotions', verisium: 'Verisium' },
    findMaterial: 'Search all currency',
    addMaterial: 'Add currency',
    noMaterial: (query) => `Nothing matches "${query}"`,
    materialsFull: (max) => `A card holds up to ${max}.`,
    wireText: 'Text on the path',
    wireExample: 'For example: missed, try again',
    wireKind: 'Kind of path',
    wire: ['Normal', 'Always visible'],
    jump: ['Jump', 'Shows when a card at either end is selected'],

    findAffix: 'Search or type a modifier',
    insertAffix: '+ Insert modifier',
    insertMaterial: '+ Insert currency',
    choices: {
      mod: { name: 'Modifiers', loading: 'Loading modifiers…', failed: 'The modifier list did not load. You can still type your own.', none: 'No modifier matches. Your own text is kept.' },
      cur: { name: 'Currency', loading: 'Loading currency…', failed: 'The currency list did not load. You can still type your own.', none: 'No currency matches. Your own text is kept.' },
    },

    a11y: {
      node: 'Press Enter to select. Then use the arrow keys to move and Delete to remove.',
      edge: 'Press Enter to select and Delete to remove.',
      zoom: 'Zoom',
      handle: 'Connection point',
    },
  },

  faq: {
    title: 'Help and FAQ | PoE Blueprint',
    description: 'How to use PoE Blueprint, how to read a route, how accurate the odds are, and what is still missing.',
    heading: 'Help and FAQ',
    contents: 'Contents',
    planner: 'Back to planner',
    start: {
      title: 'Getting started',
      items: {
        how: faq('How do I start?', 'Pick an item type, a base and the modifiers you want to get a route for the active mode (Balanced by default, weighing live prices against time; you can also switch to Thrifty, Fast, or Fewest uses).'),
        paste: faq(
          'Can I paste an item from the game?',
          'Yes. Press Ctrl+C on the item in game, then Ctrl+V on the planner page. It reads the base, item level and modifiers. The modifiers of a Normal or Magic item become your target; a Rare item becomes the one you start from.',
          'If a modifier is not recognised, you pick it by hand before the route is worked out. Corrupted, mirrored and sanctified items cannot be crafted, so only their modifiers are used, as a target.',
          'Pasting works on desktop only; on a phone, fill the item in by hand. Unique items and Path of Exile 1 items are not accepted.'
        ),
        blue: faq(
          'Can I continue from a Magic item I already have?',
          'Yes. Open "Already on this item" and pick its modifiers (slots follow the base\'s Magic limits). The route starts from that item and shows how many uses it saves over a fresh base. If it is not worth keeping, the planner says so.'
        ),
        rare: faq(
          'Can I continue from a Rare item I already have?',
          'Yes. Paste it, or pick its base and choose "Rare", then fill in every modifier and mark which is fractured, desecrated or crafted. Tick the ones to keep (none are ticked at first) and pick what to add.',
          'The planner compares working on it with starting over from a fresh base, and says so when the item is not worth keeping. Some bases are always Rare. A ruined one cannot be replaced, so only routes that cannot ruin it are shown.',
          'An estimate shows first, then a simulation sharpens the count, usually within a few seconds to a minute.'
        ),
        lines: faq(
          'Why can I not find "+# to Armour" and "+# to Evasion Rating" separately?',
          'One modifier can show as several lines in game. On a base with both Armour and Evasion, the two are a single prefix, listed as "+# to Armour, +# to Evasion Rating". The list says so under every modifier like this.',
          'To see which lines belong together on your own item, copy it with Ctrl+Alt+C: each modifier gets its own header.'
        ),
        limits: faq(
          'What if I do not want to use some currency?',
          'Open "Methods" to toggle every basic orb, Omen, Essence tier, abyssal bone, Forgemark and Bloodvial individually, or limit orbs to Normal, Greater or Perfect. The route updates after each change.'
        ),
        currencies: faq(
          'Which currency is supported?',
          {
            columns: { kind: 'Type', items: 'Supported' },
            rows: {
              orbs: {
                kind: 'Orbs',
                items: 'Orb of Transmutation, Orb of Augmentation, Regal Orb, Exalted Orb, Chaos Orb, Orb of Annulment, Fracturing Orb',
              },
              essences: {
                kind: 'Essences',
                items: 'Abrasion, Alacrity, Battle, Command, Electricity, Enhancement, Flames, Grounding, Haste, Ice, Insulation, Opulence, Ruin, Seeking, Sorcery, Thawing, the Body, the Mind',
              },
              omens: {
                kind: 'Omens',
                items: 'Omen of Sinistral Exaltation, Omen of Dextral Exaltation, Omen of Greater Exaltation, Omen of Sinistral Erasure, Omen of Dextral Erasure, Omen of Whittling, Omen of Sinistral Annulment, Omen of Dextral Annulment, Omen of Light, Omen of Sinistral Crystallisation, Omen of Dextral Crystallisation, Omen of Sinistral Necromancy, Omen of Dextral Necromancy, Omen of Abyssal Echoes, Omen of the Sovereign, Omen of the Liege, Omen of the Blackblooded',
              },
              bones: {
                kind: 'Abyssal bones',
                items: 'Ancient Jawbone, Ancient Rib, Ancient Collarbone, Preserved Cranium',
              },
              forgemarks: {
                kind: 'Forgemarks',
                items: 'Crimson Iron, Sanguine Iron, Sovereign Iron, Scarlet Hide, Incurable Hide, Undying Hide, Vermilion Gold, Auric Gold, Eternal Gold, Raw Bloodstone (Rare jewels only)',
              },
              bloodmarks: {
                kind: 'Bloodmarks',
                items: 'Bloodvial of Komaki, Bloodvial of Eldra, Bloodvial of Rithva, Bloodvial of Sevira',
              },
            },
          },
          'Greater and Perfect orbs and every tier of these essences work too. Anything else not listed is not supported yet. "Missing features and limits" covers the common ones.'
        ),
        follow: faq(
          'What does "Follow along" do?',
          'It guides you while you craft. After each use in game, pick the result you got and the view moves to the next step. Press "Back" if you picked the wrong one.'
        ),
        move: faq('How do I move around?', 'Drag to move and scroll to zoom. "Fit all" shows the whole map. On phones the route is a normal list, so just scroll down.'),
      },
    },
    read: {
      title: 'Reading a route',
      items: {
        colours: faq('What do the colours mean?', { show: 'colours' }),
        average: faq(
          'What does "18 uses on average" mean?',
          'In "Fewest uses" mode, using one currency item counts as one use, and so does activating one or more Omens together with the currency they affect, or picking up a fresh Magic base for items with no white base (like jewels), ignoring currency and Omen prices. 18 is the average over many attempts at the same target. Yours may take fewer or more.'
        ),
        cost: faq(
          'How do "Thrifty", "Balanced" and "Fast" work?',
          'These modes fetch live currency, essence, Omen, abyssal bone, Forgemark, Bloodvial and Rune prices from poe.ninja. You can switch the display between Exalted, Divine and Chaos Orbs. Cached prices and display units stay in your browser; shared links only carry the mode and the base price you entered.',
          `Besides currency, Runes and bases, your time counts as a cost: ${SECONDS_PER_USE} seconds per use and ${SECONDS_PER_BASE} per base, with an hour worth ${DIVINE_PER_HOUR.thrifty}, ${DIVINE_PER_HOUR.balanced} or ${DIVINE_PER_HOUR.fast} Divine Orbs in "Thrifty", "Balanced" and "Fast". The seconds are assumptions, not measurements.`,
          'With money alone, the route would throw away bases by the ten thousand to save currency. Once time counts, Perfect orbs and Omens are used where they pay off. The same item can get the same route in more than one mode.'
        ),
        shopping: faq('Should I buy exactly the average materials?', 'No. It is what you use on average, not an amount that is sure to be enough. Bad luck takes more, so bring some extra.'),
        brick: faq('Why does it keep telling me to start a new base?', 'Because saving this item takes more uses or costs more on average than starting over. The route picks the cheaper option for the active mode.'),
      },
    },
    accuracy: {
      title: 'Accuracy',
      items: {
        odds: faq('How accurate are the odds?', 'They use community weight estimates, not official numbers. Use them to compare routes, not as exact success rates.'),
        only: faq('Is this the only right way to craft the item?', 'No. Treat the route as a guide. It may contain mistakes, and it is not the only way to craft an item.'),
        checked: faq(
          'Have the results been checked?',
          'Yes. A separate simulation crafts each of our test targets 50,000 times, and we compare its average with the calculated one. That catches calculation errors, but if the weights are off, both are off.'
        ),
      },
    },
    missing: {
      title: 'Missing features and limits',
      columns: { what: 'Item', why: 'Reason', instead: 'What you can do now' },
      rows: {
        forgemarks: {
          what: 'Forgemarks (low-level threads and mark stacking)',
          why: 'Single-mark reforging is supported (Raw Bloodstone works on Rare jewels only). Sanguar Thread upgrades for item level 35 and below, and stacking multiple Forgemarks before one reforge, are not modeled yet.',
          instead: 'Routes include single Forgemarks directly. Judge multi-mark stacking for yourself.',
        },
        modifierRunes: {
          what: "Remaining modifier-changing Runes (Astrid's Creativity, Aldur conversion)",
          why: "All 6 influence Runes (Kolr's Hunt, Katla's Gloom, Uhtred's Sidereus, Vorana's Carnage, Thrud's Might, Medved's Tending) and Serle's Triumph (+1 suffix) are supported. Astrid's Creativity (+1 crafted modifier) and the four Aldur elemental conversion Runes are not modeled yet.",
          instead: 'Plan those effects separately for now.',
        },
        sockets: {
          what: 'Ordinary Runes, Soul Cores and quality',
          why: 'They only add stats on top. They take no prefix or suffix and replace no modifiers, so they do not affect the route.',
          instead: 'Add them separately.',
        },
        corruption: {
          what: 'Corruption (Vaal Orb)',
          why: 'The result is unpredictable and currency no longer works afterwards, so it only makes sense as the last step.',
          instead: 'Finish the modifiers first, then decide whether to gamble.',
        },
        values: {
          what: 'Modifier values (Divine Orb)',
          why: 'The planner looks at modifier tiers, not at how high the value rolls within a tier.',
          instead: 'Finish the modifiers, then reroll the values with Divine Orbs.',
        },
        alloys: {
          what: 'Alloys, corrupted and Sanguar essences',
          why: 'Not supported yet. The modifiers they give are not in the data.',
          instead: 'Plan with the modifiers Perfect Essences can give.',
        },
        infinite: {
          what: 'Essence of the Infinite',
          why: 'It gives Strength, Dexterity or Intelligence, so the one you want is not guaranteed.',
          instead: 'All other regular essences work.',
        },
        otherCurrency: {
          what: 'Orb of Alchemy and some Omens',
          why: 'An Orb of Alchemy gives four modifiers at once, and Omens like Catalysing Exaltation are not built in yet.',
          instead: 'Routes use other currency and supported Omens instead.',
        },
        liquids: {
          what: 'Potent Liquid Contempt and similar, for jewels',
          why: 'They give jewels special modifiers or even an extra modifier slot, which are not in the data yet.',
          instead: 'Jewels are planned with two prefixes and two suffixes.',
        },
        otherworldly: {
          what: 'Adding Otherworldly desecrated modifiers (Altered Collarbone)',
          why: 'Only an Altered Collarbone adds them, and routes do not support it yet.',
          instead: 'If your ring, amulet or belt already has one, start from that Rare item: it is recognised and can be kept.',
        },
        manyTargets: {
          what: 'Items with many targets',
          why: 'Everything runs in your browser. A very big goal gets a quick route without Omen of Whittling first, then a more exact one. If even the quick one needs more than 150,000 item states or 30 seconds, solving stops.',
          instead: 'Remove one or two targets and try again.',
        },
      },
    },
    data: {
      gameVersion: 'PoE2 game version',
      upstreamUpdated: 'RePoE upstream update',
      source: 'Data source',
      fromCache: 'Synced from a local cache. Upstream version may differ.',
      unknown: 'Unknown',
    },
    share: {
      title: 'Saving and reporting',
      items: {
        save: faq('How do I save or share a route?', 'Your choices are stored in the address bar URL, so you can bookmark it. "Copy link" saves those choices on this site and gives you a short link; send it to someone to open the same route.'),
        creator: faq(
          'Can I draw my own guide?',
          'Yes, on the Creator board. You fill in every step, chance and text yourself; nothing is calculated.',
          'Boards are kept only in your browser, so clearing site data deletes them. Use "Export" to save important ones as a file. Others can import that file to see the board. On phones you can look at boards but not edit them.'
        ),
        report: faq('Where do I report a mistake?', {
          before: 'If a translation, weight or crafting rule is wrong, report it on ',
          link: 'issues',
          after: '. Include the URL from "Copy link" so others can open the same route.',
        }),
        source: faq('Can I see the source code?', { before: 'Yes, it is on ', link: 'source', after: '.' }),
      },
    },
  },
};
