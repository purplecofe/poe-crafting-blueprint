import type { Messages } from '../i18n';
import type { ItemLine } from '../ui/cards';
import type { RouteOutcome, RouteSituation } from '../solver/routeMap';

/** What a creator puts on the board. Everything is their own text; nothing here is worked out. Materials are stored by English name. */
export type Part =
  | { readonly type: 'step'; readonly title: string; readonly text: string; readonly foot: string; readonly materials: readonly string[] }
  | { readonly type: 'item'; readonly rarity: RouteSituation['rarity']; readonly prefixes: readonly ItemLine[]; readonly suffixes: readonly ItemLine[]; readonly hint: string }
  | { readonly type: 'currency'; readonly materials: readonly string[]; readonly text: string }
  | { readonly type: 'outcome'; readonly tone: RouteOutcome['tone']; /** 0 to 1; null shows none. */ readonly chance: number | null; readonly text: string; readonly note: string; readonly next: string }
  | { readonly type: 'note'; readonly text: string }
  | { readonly type: 'frame'; readonly title: string; readonly w: number; readonly h: number };
export type PartType = Part['type'];

export interface BoardNode {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly part: Part;
}
export interface BoardEdge {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly label: string;
  /** Goes to another part of the route. Drawn only on request, because dozens of these make the board unreadable. */
  readonly jump: boolean;
}
export interface Board {
  /** 1 was the first prototype, which saved edits of a solved route. */
  readonly v: 2;
  readonly title: string;
  readonly nodes: readonly BoardNode[];
  readonly edges: readonly BoardEdge[];
}

export const PART_TYPES: readonly PartType[] = ['step', 'item', 'currency', 'outcome', 'note', 'frame'];
export const LINE_KINDS: readonly ItemLine['kind'][] = ['hit', 'locked', 'blocker', 'lockedBlocker', 'junk', 'lockedJunk', 'ownJunk', 'lockedOwnJunk', 'abyssJunk', 'empty'];
export const TONES: readonly RouteOutcome['tone'][] = ['good', 'neutral', 'loss', 'brick'];

export const newPart = (type: PartType, fresh: Messages['creator']['fresh']): Part => {
  switch (type) {
    case 'step': return { type, title: fresh.step, text: '', foot: '', materials: [] };
    case 'item': return { type, rarity: 2, prefixes: [{ kind: 'empty', text: fresh.prefix }], suffixes: [{ kind: 'empty', text: fresh.suffix }], hint: '' };
    case 'currency': return { type, materials: [], text: '' };
    case 'outcome': return { type, tone: 'good', chance: null, text: fresh.outcome, note: '', next: '' };
    case 'note': return { type, text: '' };
    case 'frame': return { type, title: fresh.frame, w: 520, h: 360 };
  }
};
export const emptyBoard = (title: string): Board => ({ v: 2, title, nodes: [], edges: [] });

/** Far more than anyone places by hand. 13,454 parts still dragged at 58 fps. */
const MAX_PARTS = 50_000;
/** Materials or lines per side on one card. */
export const MAX_ROWS = 20;
export const MAX_FILE = 20e6;

class Bad extends Error {}
type Raw = Readonly<Record<string, unknown>>;
const obj = (x: unknown): Raw => {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) throw new Bad();
  return x as Raw;
};
const str = (x: unknown): string => {
  if (typeof x !== 'string' || x.length > 5000) throw new Bad();
  return x;
};
const num = (x: unknown, min: number, max: number): number => {
  if (typeof x !== 'number' || !(x >= min && x <= max)) throw new Bad();
  return x;
};
const list = <T>(x: unknown, max: number, read: (y: unknown) => T): readonly T[] => {
  if (!Array.isArray(x) || x.length > max) throw new Bad();
  return x.map(read);
};
const oneOf = <T>(x: unknown, all: readonly T[]): T => {
  const found = all.find((y) => y === x);
  if (found === undefined) throw new Bad();
  return found;
};
const line = (x: unknown): ItemLine => ({ kind: oneOf(obj(x).kind, LINE_KINDS), text: str(obj(x).text) });

function part(x: unknown): Part {
  const p = obj(x);
  const type = oneOf(p.type, PART_TYPES);
  switch (type) {
    case 'step': return { type, title: str(p.title), text: str(p.text), foot: str(p.foot), materials: list(p.materials, MAX_ROWS, str) };
    case 'item': return { type, rarity: oneOf(p.rarity, [0, 1, 2] as const), prefixes: list(p.prefixes, MAX_ROWS, line), suffixes: list(p.suffixes, MAX_ROWS, line), hint: str(p.hint) };
    case 'currency': return { type, materials: list(p.materials, MAX_ROWS, str), text: str(p.text) };
    case 'outcome': return { type, tone: oneOf(p.tone, TONES), chance: p.chance === null ? null : num(p.chance, 0, 1), text: str(p.text), note: str(p.note), next: str(p.next) };
    case 'note': return { type, text: str(p.text) };
    case 'frame': return { type, title: str(p.title), w: num(p.w, 1, 1e6), h: num(p.h, 1, 1e6) };
  }
}

/** Reads a saved board or a file someone was sent. All or nothing: a board with parts missing would look finished. */
export function readBoard(raw: unknown): Board | null {
  try {
    const b = obj(raw);
    if (b.v !== 2) return null;
    const nodes = list(b.nodes, MAX_PARTS, (x): BoardNode => {
      const n = obj(x);
      return { id: str(n.id), x: num(n.x, -1e7, 1e7), y: num(n.y, -1e7, 1e7), part: part(n.part) };
    });
    const ids = new Set(nodes.map((n) => n.id));
    const edges = list(b.edges, MAX_PARTS, (x): BoardEdge => {
      const e = obj(x);
      if (!ids.has(str(e.from)) || !ids.has(str(e.to)) || typeof e.jump !== 'boolean') throw new Bad();
      return { id: str(e.id), from: str(e.from), to: str(e.to), label: str(e.label), jump: e.jump };
    });
    if (ids.size !== nodes.length || new Set(edges.map((e) => e.id)).size !== edges.length) return null;
    return { v: 2, title: str(b.title), nodes, edges };
  } catch (e) {
    if (e instanceof Bad) return null;
    throw e;
  }
}

export function parseBoard(text: string): Board | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  return readBoard(raw);
}
