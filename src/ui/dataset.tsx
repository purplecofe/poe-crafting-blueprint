import { useEffect, useState, type ReactNode } from 'react';
import { parseWeaponDataset } from '../data/loader';
import type { WeaponDataset } from '../data/types';
import { errorDetail, type ErrorDetail } from '../errors';
import { useWords } from '../i18n';
import { pathFor } from '../i18n/locale';
import { StatusScreen } from './status';

/** Set in vite.config.ts. */
declare const __DATA_URL__: string;
/** When to offer a reload. The download goes on, because a slow connection can still finish it. */
const SLOW_LOAD_MS = 20_000;

/** Loads the game data and shows the loading or error screen until `children` can draw with it. */
export function WithDataset({ children }: { children: (data: WeaponDataset) => ReactNode }) {
  const { locale, m } = useWords();
  const [data, setData] = useState<WeaponDataset | null>(null);
  const [error, setError] = useState<ErrorDetail | null>(null);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    const timer = setTimeout(() => setSlow(true), SLOW_LOAD_MS);
    fetch(__DATA_URL__, { signal: abort.signal })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((raw) => setData(parseWeaponDataset(raw)))
      .catch((e: unknown) => {
        if (!abort.signal.aborted) setError(errorDetail(e));
      });
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, []);

  if (error) {
    return (
      <StatusScreen state="failed" title={m.loadFailed} note={m.reloadBecause(m.error(error, String))}>
        <button onClick={() => location.reload()}>{m.reload}</button>
        <a href={pathFor(locale)}>{m.startOver}</a>
      </StatusScreen>
    );
  }
  if (!data) {
    return (
      <StatusScreen state={slow ? 'slow' : 'loading'} title={slow ? m.loadingSlow : m.loading} note={slow ? m.loadingSlowNote : ''}>
        <button onClick={() => location.reload()}>{m.reload}</button>
      </StatusScreen>
    );
  }
  return children(data);
}
