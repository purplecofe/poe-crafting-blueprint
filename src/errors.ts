import type { AffixSide } from './data/types';

/** What went wrong, for the UI to word in the player's language. */
export type ErrorDetail =
  | { readonly code: 'badDataset'; readonly field: string }
  | { readonly code: 'datasetIncomplete' }
  | { readonly code: 'unknownBase'; readonly baseId: string }
  | { readonly code: 'noTargets' }
  | { readonly code: 'tooManyTargets'; readonly max: number; readonly maxP: number; readonly maxS: number }
  | { readonly code: 'sidesOverfull'; readonly used: Readonly<Record<AffixSide, number>>; readonly maxP: number; readonly maxS: number }
  | { readonly code: 'targetNotInPool'; readonly target: number; readonly baseName: string; readonly ilvl: number }
  | { readonly code: 'magicModNotInPool'; readonly side: AffixSide; readonly baseName: string; readonly ilvl: number }
  | { readonly code: 'magicModsClash' }
  | { readonly code: 'rareModNotOnBase'; readonly mod: number; readonly baseName: string; readonly ilvl: number }
  | { readonly code: 'rareModsOverfull'; readonly used: Readonly<Record<AffixSide, number>>; readonly maxP: number; readonly maxS: number }
  | { readonly code: 'rareSourcesClash' }
  | { readonly code: 'tooManyStates'; readonly max: number }
  | { readonly code: 'unreachable' }
  /** The same for the player's own item, which every attempt starts from. Another start may still work. */
  | { readonly code: 'startUnreachable' }
  /** The item has no replacement, and its locked junk takes a target's place or every way to finish could ruin it. */
  | { readonly code: 'noSafeRoute' }
  | { readonly code: 'badProbabilities'; readonly sum: number }
  | { readonly code: 'missingPrice'; readonly item: string }
  | { readonly code: 'priceFetchFailed' }
  | { readonly code: 'notSolvedYet' }
  | { readonly code: 'solveTimedOut'; readonly seconds: number }
  | { readonly code: 'workerCrashed' }
  | { readonly code: 'unexpected'; readonly message: string };

export class AppError extends Error {
  constructor(readonly detail: ErrorDetail) {
    super(JSON.stringify(detail));
    this.name = 'AppError';
  }
}

export const errorDetail = (err: unknown): ErrorDetail =>
  err instanceof AppError ? err.detail : { code: 'unexpected', message: err instanceof Error ? err.message : String(err) };
