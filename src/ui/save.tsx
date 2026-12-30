import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { useWords } from '../i18n';
import { itemsPathFor, sharedSetUrl } from '../i18n/locale';
import { cleanName, MAX_ITEMS, MAX_NAME, type GearItem } from './gear';
import {
  LibraryError, loadLibrary, removeItem, removeSet, renameSet, saveItem, setVisibility, syncSet,
  type LibraryProblem, type Place, type SavedSet, type SyncResult, type Visibility,
} from './library';

const openModal = (dialog: HTMLDialogElement | null) => {
  if (dialog && !dialog.open) dialog.showModal();
};

export function Dialog({ title, onClose, children }: { title: ReactNode; onClose: () => void; children: ReactNode }) {
  const { m } = useWords();
  const id = useId();
  return (
    <dialog ref={openModal} aria-labelledby={id} onClose={onClose}>
      <header>
        <h2 id={id}>{title}</h2>
        <button type="button" className="x" aria-label={m.close} title={m.close} onClick={onClose}>✕</button>
      </header>
      {children}
    </dialog>
  );
}

/**
 * Runs a change to the library and then sends it to the shared copies. The two can fail apart from each other:
 * a `problem` means nothing was saved, `failed` that it was saved here but not shared.
 */
export function useLibraryChange() {
  const [state, setState] = useState<{ busy: boolean; ids: readonly string[]; problem?: LibraryProblem; sync?: SyncResult }>({ busy: false, ids: [] });
  /** Answers whether the change is stored in this browser. */
  const run = async (edit: () => readonly string[]): Promise<boolean> => {
    setState({ busy: true, ids: [] });
    try {
      const ids = edit();
      const syncs: SyncResult[] = [];
      for (const id of ids) syncs.push(await syncSet(id));
      setState({ busy: false, ids, sync: syncs.find((s) => s !== 'done') ?? 'done' });
      return true;
    } catch (e) {
      const known = e instanceof LibraryError;
      setState({ busy: false, ids: [], ...(known && { problem: e.code }) });
      if (!known) throw e;
      return false;
    }
  };
  return { ...state, run };
}
type Change = ReturnType<typeof useLibraryChange>;

/** What went wrong with the last change, with a way to send it again. */
export function ChangeProblem({ change, stopping }: { change: Change; stopping?: boolean }) {
  const { library } = useWords().m;
  const { problem, ids, sync, busy, run } = change;
  if (problem) return <p role="alert" className="bad">{library.problem[problem]}</p>;
  if (!sync || sync === 'done') return null;
  if (sync === 'removed') return <p role="alert" className="bad">{library.takenDown}</p>;
  return (
    <div role="alert">
      <p className="bad">{stopping ? library.notStopped : library.notShared}</p>
      <button type="button" className="b" disabled={busy} onClick={() => run(() => ids)}>{library.retry}</button>
    </div>
  );
}

const LOOSE = 'loose';
const NEW = 'new';

/** Saves a plan under a name, or with `from` renames, moves or deletes one that is saved already. */
export function SaveDialog({ item, set, from, onClose }: {
  item: GearItem;
  /** Id of the set chosen at first. */
  set?: string;
  from?: { readonly set: string; readonly item: string };
  onClose: () => void;
}) {
  const { locale, m } = useWords();
  const { library } = m;
  const change = useLibraryChange();
  // As it was when this opened: afterwards the item itself would count as one with the same name.
  const [saved] = useState(loadLibrary);
  const named = saved.sets.filter((s) => s.name && !s.deleted);
  const [name, setName] = useState(item.name);
  const [choice, setChoice] = useState(named.some((s) => s.id === set) ? set! : LOOSE);
  const [setNameText, setSetName] = useState('');

  const finalName = cleanName(name);
  const newSet = cleanName(setNameText);
  const target =
    choice === LOOSE
      ? saved.sets.find((s) => !s.name && !s.deleted && s.id === from?.set)
      : named.find((s) => (choice === NEW ? s.name === newSet : s.id === choice));
  const others = target?.items.filter((i) => i.id !== from?.item) ?? [];
  const replaces = others.some((i) => i.name === finalName);
  const full = !replaces && others.length >= MAX_ITEMS;
  const ready = finalName && (choice !== NEW || newSet) && !full && !change.busy;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    const place: Place = choice === LOOSE ? 'loose' : choice === NEW ? { newSet } : { set: choice };
    void change.run(() => saveItem({ ...item, name: finalName }, place, from));
  };

  if (change.sync === 'done') {
    return (
      <Dialog title={library.saved} onClose={onClose}>
        <p><bdi>{finalName}</bdi></p>
        <div className="line">
          {from ? null : <a className="b" href={`${itemsPathFor(locale)}?mine`}>{library.seeMine}</a>}
          <button type="button" className="b good" onClick={onClose}>{m.close}</button>
        </div>
      </Dialog>
    );
  }
  return (
    <Dialog title={from ? library.editTitle : library.saveTitle} onClose={onClose}>
      <form onSubmit={submit}>
        <label>
          {library.itemName}
          <input autoFocus required maxLength={MAX_NAME} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <fieldset>
          <legend>{library.whichSet}</legend>
          {[...named.map((s) => [s.id, s.name]), [LOOSE, library.loose], [NEW, library.newSet]].map(([id, label]) => (
            <label key={id} className="chip">
              <input type="radio" name="set" checked={choice === id} onChange={() => setChoice(id)} />
              <bdi>{label}</bdi>
            </label>
          ))}
        </fieldset>
        {choice === NEW && (
          <label>
            {library.setName}
            <input required maxLength={MAX_NAME} value={setNameText} onChange={(e) => setSetName(e.target.value)} />
          </label>
        )}
        {target && target.visibility !== 'me' ? <p className="note">{library.willShare[target.visibility]}</p> : <small>{library.onlyHere}</small>}
        {replaces && <p className="note">{library.willReplace}</p>}
        {full && <p className="bad">{library.setFull(MAX_ITEMS)}</p>}
        {saved.problem && !change.problem && <p className="bad">{library.problem[saved.problem]}</p>}
        <ChangeProblem change={change} />
        <div className="line">
          {from && <DeleteButton busy={change.busy} onDelete={() => change.run(() => removeItem(from.set, from.item)).then((ok) => ok && onClose())} />}
          <button className="b good" disabled={!ready}>
            {change.busy ? library.working : target && target.visibility !== 'me' ? library.saveAndShare : library.save}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** Asks once more in place, since deleting cannot be undone. */
function DeleteButton({ busy, onDelete }: { busy: boolean; onDelete: () => void }) {
  const { library } = useWords().m;
  const [sure, setSure] = useState(false);
  return (
    <button type="button" className={`b ${sure ? 'brick' : ''}`} disabled={busy} onClick={() => (sure ? onDelete() : setSure(true))}>
      {sure ? library.removeSure : library.remove}
    </button>
  );
}

export function SetDialog({ set, onClose }: { set: SavedSet; onClose: () => void }) {
  const { locale, m: { library } } = useWords();
  const change = useLibraryChange();
  const [name, setName] = useState(set.name);
  const finalName = cleanName(name);
  return (
    <Dialog title={library.rename} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (finalName) void change.run(() => renameSet(set.id, finalName));
        }}
      >
        <label>
          {library.setName}
          <input autoFocus required maxLength={MAX_NAME} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <ChangeProblem change={change} />
        {change.sync === 'done' && <p role="status">{library.saved}</p>}
        <div className="line">
          <DeleteButton busy={change.busy} onDelete={() => change.run(() => removeSet(set.id)).then((ok) => ok && location.assign(`${itemsPathFor(locale)}?mine`))} />
          <button className="b good" disabled={!finalName || change.busy}>{change.busy ? library.working : library.save}</button>
        </div>
      </form>
    </Dialog>
  );
}

export function ShareDialog({ set, onClose }: { set: SavedSet; onClose: () => void }) {
  const { locale, m } = useWords();
  const { library } = m;
  const change = useLibraryChange();
  const [choice, setChoice] = useState<Visibility>(set.visibility);
  const [copied, setCopied] = useState(false);
  const live = set.visibility !== 'me' && !set.pending && set.code;
  const link = sharedSetUrl(set.code!);
  return (
    <Dialog title={<bdi>{library.shareTitle(set.name || set.items[0].name)}</bdi>} onClose={onClose}>
      <fieldset className="who">
        {(['me', 'link', 'all'] as const).map((v) => (
          <label key={v}>
            <input type="radio" name="who" checked={choice === v} onChange={() => setChoice(v)} />
            <span>{library.visibility[v][0]}<small>{library.visibility[v][1]}</small></span>
          </label>
        ))}
      </fieldset>
      {set.name && choice !== 'me' && <p className="note">{library.keepsUpdating}</p>}
      <ChangeProblem change={change} stopping={set.visibility === 'me'} />
      {choice !== set.visibility && (
        <button type="button" className="b good" disabled={change.busy} onClick={() => change.run(() => setVisibility(set.id, choice))}>
          {change.busy ? library.working : library.apply[choice]}
        </button>
      )}
      {choice === set.visibility && change.busy && <p role="status">{library.working}</p>}
      {choice === set.visibility && live && (
        <>
          {/* Always on screen, in case the browser does not allow copying. */}
          <input readOnly aria-label={m.copyLink} value={link} onFocus={(e) => e.target.select()} />
          <div className="line">
            <a className="b" href={`${itemsPathFor(locale)}?s=${set.code}`}>{library.preview}</a>
            <button type="button" className="b good" onClick={() => navigator.clipboard.writeText(link).then(() => setCopied(true), () => {})}>
              {copied ? m.copied : m.copyLink}
            </button>
          </div>
        </>
      )}
    </Dialog>
  );
}
