import { readBoard, type Board } from './board';

/* Boards live in IndexedDB: a whole route can be larger than the 5 MB localStorage holds. */

interface Row {
  readonly id: string;
  /** Goes up with every save, so that a second tab notices it would overwrite newer work. */
  readonly rev: number;
  readonly saved: number;
  readonly title: string;
  readonly board: unknown;
}
export interface Listed {
  readonly id: string;
  readonly title: string;
  readonly saved: number;
}

const done = <T>(r: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});
let opened: Promise<IDBDatabase> | undefined;
const db = () => (opened ??= (() => {
  const r = indexedDB.open('creator-boards', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('boards', { keyPath: 'id' });
  return done(r);
})());

/** Runs `work` in one transaction, and settles only when the data is on disk or nothing was written. */
async function write<T>(work: (s: IDBObjectStore) => Promise<T>): Promise<T> {
  const tx = (await db()).transaction('boards', 'readwrite');
  const ended = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
  const [result] = await Promise.all([work(tx.objectStore('boards')), ended]);
  return result;
}
const row = async (id: string): Promise<Row | undefined> => done((await db()).transaction('boards').objectStore('boards').get(id));

export async function listBoards(): Promise<readonly Listed[]> {
  const rows: Row[] = await done((await db()).transaction('boards').objectStore('boards').getAll());
  return rows.map(({ id, title, saved }) => ({ id, title, saved })).sort((a, b) => b.saved - a.saved);
}

export async function createBoard(board: Board): Promise<string> {
  const id = crypto.randomUUID();
  await write((s) => done(s.add({ id, rev: 1, saved: Date.now(), title: board.title, board } satisfies Row)));
  return id;
}

/** `raw` is what is stored when it cannot be read; it is left alone, so nothing is lost. */
export async function loadBoard(id: string): Promise<{ board: Board; rev: number } | { raw: unknown } | null> {
  const r = await row(id);
  if (!r) return null;
  const board = readBoard(r.board);
  return board ? { board, rev: r.rev } : { raw: r.board };
}

/** The new revision, or null when another tab saved or deleted the board since `rev`. */
export const saveBoard = (id: string, board: Board, rev: number) => write(async (s) => {
  const now: Row | undefined = await done(s.get(id));
  if (now?.rev !== rev) return null;
  await done(s.put({ id, rev: rev + 1, saved: Date.now(), title: board.title, board } satisfies Row));
  return rev + 1;
});

export const deleteBoard = (id: string) => write((s) => done(s.delete(id)));
