/**
 * Single source of truth for optional URL fragment parameters written by `planToHash`
 * (`src/ui/planLink.ts`) and accepted by the short-link service (`functions/s/index.ts`).
 */
export const PLAN_OPTIONAL_PARAMS = [
  'mods',
  'need',
  'off',
  'orb',
  'blue',
  'rare',
  'runes',
  'mode',
  'baseprice',
] as const;

export type PlanOptionalParam = (typeof PLAN_OPTIONAL_PARAMS)[number];

/** Matches what `planToHash` writes, without the leading `#`. */
export const PLAN_FRAGMENT_RE = new RegExp(
  `^base=[\\w/%]+&ilvl=\\d{1,3}(&(${PLAN_OPTIONAL_PARAMS.join('|')})=[\\w/,:%+.-]*)*$`
);
