import { useMemo, useSyncExternalStore } from 'react';
import type { GearItem } from './gear';
import { keepInTab, keptInTab } from './planLink';

/** Who can see a set: only this browser, people with the link, or everyone through the search. */
export type Visibility = 'me' | 'link' | 'all';

export interface SavedItem extends GearItem {
  readonly id: string;
}
/** A build with its items. A set without a name holds one item that belongs to no build. */
export interface SavedSet {
  readonly id: string;
  readonly name: string;
  readonly items: readonly SavedItem[];
  readonly visibility: Visibility;
  /** Proves that this browser owns the shared copy. Made when it is first shared, so before anything is sent, and kept so that sharing again gives the same link. */
  readonly key?: string;
  /** Names the shared copy in its link; known after the first upload. */
  readonly code?: string;
  /** The server does not have the latest state yet. */
  readonly pending?: boolean;
  /** Deleted by the player; stays until the shared copy is gone as well. */
  readonly deleted?: boolean;
}

/** `unreadable`: what is stored is damaged. `blocked`: the browser refuses storage, or it is full. */
export type LibraryProblem = 'unreadable' | 'blocked';
export class LibraryError extends Error {
  constructor(readonly code: LibraryProblem) {
    super(code);
  }
}

const KEY = 'library';
const SYNC_TIMEOUT_MS = 10_000;

/** Throws rather than answering with an empty library, which the next save would write over the player's items. */
export function readLibrary(): readonly SavedSet[] {
  let raw: string | null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    throw new LibraryError('blocked');
  }
  if (raw === null) return [];
  try {
    const sets = JSON.parse(raw) as readonly SavedSet[];
    if (sets.every((s) => typeof s.id === 'string' && typeof s.name === 'string' && s.items.every((i) => typeof i.plan === 'string' && typeof i.name === 'string'))) return sets;
  } catch {}
  throw new LibraryError('unreadable');
}

const listeners = new Set<() => void>();
function subscribe(on: () => void) {
  listeners.add(on);
  // Another tab saved something.
  addEventListener('storage', on);
  return () => {
    listeners.delete(on);
    removeEventListener('storage', on);
  };
}
const stored = () => {
  try {
    return localStorage.getItem(KEY);
  } catch {}
};

export interface Library {
  readonly sets: readonly SavedSet[];
  readonly problem: LibraryProblem | null;
}
export function loadLibrary(): Library {
  try {
    return { sets: readLibrary(), problem: null };
  } catch (e) {
    if (e instanceof LibraryError) return { sets: [], problem: e.code };
    throw e;
  }
}
/** The library as it is now, after a change in this tab or another. */
export function useLibrary(): Library {
  const raw = useSyncExternalStore(subscribe, stored);
  return useMemo(loadLibrary, [raw]);
}

/** Always starts from what is stored, since another tab may have saved in the meantime. */
function change(edit: (sets: readonly SavedSet[]) => readonly SavedSet[]): void {
  const next = JSON.stringify(edit(readLibrary()));
  try {
    localStorage.setItem(KEY, next);
  } catch {
    throw new LibraryError('blocked');
  }
  for (const on of listeners) on();
}

const touch = (set: SavedSet): SavedSet => (set.visibility === 'me' && !set.pending ? set : { ...set, pending: true });
/** Like `saveItem`, every edit answers with the ids of the sets that may have to be sent. */
function editSet(id: string, edit: (set: SavedSet) => SavedSet | readonly SavedSet[]): readonly string[] {
  change((sets) => sets.flatMap((s) => (s.id === id ? edit(s) : s)));
  return [id];
}

export type Place = { readonly set: string } | { readonly newSet: string } | 'loose';

/**
 * Puts an item into a set, replacing the one with the same name there. With `from` it is moved or renamed instead.
 * Answers with the ids of the sets that changed, the one that holds the item first.
 */
export function saveItem(item: GearItem, place: Place, from?: { readonly set: string; readonly item: string }): readonly string[] {
  const made: SavedItem = { name: item.name, plan: item.plan, stamp: item.stamp, id: from?.item ?? crypto.randomUUID() };
  const changed: string[] = [];
  change((sets) => {
    const home = from && sets.find((s) => s.id === from.set);
    const target =
      place === 'loose'
        ? home?.name === '' ? home : undefined
        : sets.find((s) => !s.deleted && ('set' in place ? s.id === place.set : s.name === place.newSet));
    const id = target?.id ?? crypto.randomUUID();
    changed.push(id);
    const next = sets.flatMap((s): SavedSet[] => {
      if (s.id === id) {
        const same = (i: SavedItem) => i.id === made.id || i.name === made.name;
        const at = s.items.findIndex(same);
        const rest = s.items.filter((i) => !same(i));
        return [touch({ ...s, items: at < 0 ? [...rest, made] : [...rest.slice(0, at), made, ...rest.slice(at)] })];
      }
      if (s.id !== from?.set) return [s];
      changed.push(s.id);
      return without(s, from.item);
    });
    const name = typeof place === 'object' && 'newSet' in place ? place.newSet : '';
    return target ? next : [...next, { id, name, items: [made], visibility: 'me' }];
  });
  return changed;
}

/** A single item takes its nameless set along. */
function without(set: SavedSet, item: string): SavedSet[] {
  const left = touch({ ...set, items: set.items.filter((i) => i.id !== item) });
  if (set.name || left.items.length) return [left];
  return left.pending ? [{ ...left, deleted: true }] : [];
}

export const removeItem = (set: string, item: string) => editSet(set, (s) => without(s, item));
export const renameSet = (id: string, name: string) => editSet(id, (s) => touch({ ...s, name }));
export const removeSet = (id: string) => editSet(id, (s) => (touch(s).pending ? { ...s, pending: true, deleted: true } : []));
export const setVisibility = (id: string, visibility: Visibility) =>
  editSet(id, (s) => (s.visibility === visibility ? s : { ...s, visibility, pending: true, key: s.key ?? crypto.randomUUID().replaceAll('-', '') }));

/** `removed`: the site owner took the set down. */
export type SyncResult = 'done' | 'removed' | 'failed';

/** Brings the shared copy in line with this browser. Safe to repeat: it always sends the whole set. */
export async function syncSet(id: string): Promise<SyncResult> {
  // One at a time over all tabs, so that an older state cannot arrive after a newer one.
  return navigator.locks.request('library-sync', async (): Promise<SyncResult> => {
    const set = readLibrary().find((s) => s.id === id);
    if (!set?.pending) return 'done';
    const share = !set.deleted && set.visibility !== 'me' && set.items.length > 0;
    let reply: Response;
    let code: string | undefined;
    try {
      reply = await fetch('/api/sets', {
        method: share ? 'PUT' : 'DELETE',
        headers: { Authorization: `Bearer ${set.key}` },
        ...(share && {
          body: JSON.stringify({ name: set.name, visibility: set.visibility, items: set.items.map(({ name, plan, stamp }) => ({ name, plan, stamp })) }),
        }),
        signal: AbortSignal.timeout(SYNC_TIMEOUT_MS),
      });
      // Other static hosts may answer any path with a page, which is not JSON.
      if (reply.ok) code = ((await reply.json()) as { code?: string }).code;
    } catch {
      return 'failed';
    }
    if (reply.status === 410) {
      editSet(id, ({ pending: _, ...s }) => ({ ...s, visibility: 'me' }));
      return 'removed';
    }
    if (!reply.ok || (share && !code)) return 'failed';
    const sent = JSON.stringify(set);
    editSet(id, (s) => {
      const known = code ? { ...s, code } : s;
      // Changed again while this was on its way: that still has to be sent.
      if (JSON.stringify(s) !== sent) return known;
      const { pending: _, ...rest } = known;
      return s.deleted ? [] : rest;
    });
    return 'done';
  });
}

/** The set an item was opened from, so that the planner can offer its other items. Lives as long as the tab. */
export interface OpenSet {
  readonly name: string;
  readonly href: string;
  /** Id of the player's own set. */
  readonly own?: string;
  readonly items: readonly GearItem[];
}
export const rememberSet = (set: OpenSet | null) => keepInTab('set', JSON.stringify(set));
export const rememberedSet = () => JSON.parse(keptInTab('set') || 'null') as OpenSet | null;
