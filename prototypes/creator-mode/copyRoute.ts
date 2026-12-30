import type { Words } from '../../src/i18n';
import type { ModName, TargetName } from '../../src/i18n/zh';
import type { RouteMap } from '../../src/solver/routeMap';
import { readBoard } from './board';
import { boardFromRoute } from './fromRoute';
import { createBoard } from './store';

/** Always a new board, so that copying a route never touches one the creator already worked on. */
export async function copyRoute(route: RouteMap, words: Pick<Words, 'm' | 'nameOf'>, name: TargetName, title: string, limit: number, modName?: ModName, formatRemaining?: (v: number) => string): Promise<void> {
  const { board, left } = boardFromRoute(route, words, name, title, limit, modName, formatRemaining);
  // A board that could not be opened again must not be saved.
  if (!readBoard(board)) throw new Error('The copied route is not a valid board');
  try {
    location.assign(`/prototypes/creator-mode/?left=${left}#${await createBoard(board)}`);
  } catch (e) {
    alert(`畫板存不進這個瀏覽器：${String(e)}`);
  }
}
