import { useId, type ReactNode } from 'react';
import { useWords } from '../i18n';
import { pathFor, type Locale } from '../i18n/locale';
import { rememberedPlan } from '../ui/planLink';
import { LanguageButton } from '../ui/topbar';
import type { Listed } from './store';

export type SaveState = 'saved' | 'waiting' | 'conflict' | { readonly error: string };

export interface TopBarProps {
  readonly id: string;
  readonly title: string;
  readonly boards: readonly Listed[];
  readonly save: SaveState;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly narrow: boolean;
  readonly onTitle: (title: string) => void;
  readonly onOpen: (id: string) => void;
  readonly onNew: () => void;
  readonly onImport: (file: File) => void;
  readonly onExport: () => void;
  readonly onDelete: () => void;
  readonly onUndo: () => void;
  readonly onRedo: () => void;
  readonly onLocale: (locale: Locale) => void;
}

const MAC = navigator.platform.startsWith('Mac');
const UNDO = MAC ? '⌘Z' : 'Ctrl+Z';
const REDO = MAC ? '⇧⌘Z' : 'Ctrl+Shift+Z';

const ICONS = {
  undo: 'M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
  redo: 'm15 14 5-5-5-5M20 9H10a6 6 0 0 0 0 12h3',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  plus: 'M12 5v14M5 12h14',
  boards: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  export: 'M12 15V4M8 8l4-4 4 4M5 14v6h14v-6',
  import: 'M12 4v11M8 11l4 4 4-4M5 14v6h14v-6',
} as const;
const Icon = ({ name }: { name: keyof typeof ICONS }) => <svg className={`ico ico-${name}`} viewBox="0 0 24 24" aria-hidden="true"><path d={ICONS[name]} /></svg>;

function Menu({ label, name, children }: { label: ReactNode; name: string; children: ReactNode }) {
  const id = useId();
  return (
    <>
      <button className="tb" popoverTarget={id} aria-label={name} title={name}>{label}</button>
      <div id={id} popover="auto" className="b-menu" onClick={(e) => (e.target as Element).closest('button, label') && e.currentTarget.hidePopover()}>{children}</div>
    </>
  );
}

const useCreator = () => useWords().m.creator;

/** Back to the planner, with the plan it was left with. */
function Home() {
  const { locale, m } = useWords();
  return <a className="tb home" href={pathFor(locale) + rememberedPlan()} aria-label={m.creator.toPlanner} title={m.creator.toPlanner}><img src="/favicon.svg" alt="" /></a>;
}

const Title = ({ title, onTitle }: TopBarProps) => <input className="title" aria-label={useCreator().boardName} placeholder={useCreator().untitled} maxLength={200} value={title} onChange={(e) => onTitle(e.target.value)} />;

/** A dot, with the words for screen readers and on hover. Trouble shows below the bar instead, because it is a sentence the player has to act on. */
function Status({ save }: { save: SaveState }) {
  const m = useCreator();
  const ok = save === 'saved' || save === 'waiting';
  const text = save === 'saved' ? m.saved : save === 'waiting' ? m.saving
    : save === 'conflict' ? m.conflict
    : m.saveFailed(save.error);
  return <span role="status" title={text} className={ok ? `save ${save}` : 'trouble'}><span>{text}</span></span>;
}

function History({ canUndo, canRedo, onUndo, onRedo }: TopBarProps) {
  const m = useCreator();
  return (
    <>
      <button className="tb" aria-label={m.undo} title={`${m.undo} ${UNDO}`} disabled={!canUndo} onClick={onUndo}><Icon name="undo" /></button>
      <button className="tb" aria-label={m.redo} title={`${m.redo} ${REDO}`} disabled={!canRedo} onClick={onRedo}><Icon name="redo" /></button>
    </>
  );
}

const Import = ({ onImport }: TopBarProps) => (
  <label className="tb file"><Icon name="import" />{useCreator().importFile}<input type="file" accept=".json,application/json" onChange={(e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) onImport(file);
  }} /></label>
);
const New = ({ onNew }: TopBarProps) => <button className="tb" onClick={onNew}><Icon name="plus" />{useCreator().newBoard}</button>;
const Export = ({ onExport }: TopBarProps) => <button className="tb" onClick={onExport}><Icon name="export" />{useCreator().exportFile}</button>;
const Delete = ({ onDelete }: TopBarProps) => <button className="tb danger" onClick={onDelete}>{useCreator().deleteBoard}</button>;

function Boards({ id, title, boards, onOpen }: TopBarProps) {
  const { untitled } = useCreator();
  return (
    <div className="list">
      {boards.map((b) => (
        <button key={b.id} className="tb" aria-current={b.id === id || undefined} onClick={() => b.id !== id && onOpen(b.id)}>{(b.id === id ? title : b.title) || untitled}</button>
      ))}
    </div>
  );
}

function Islands(p: TopBarProps) {
  const m = useCreator();
  return (
    <>
      <div className="island">
        <Home />
        <Menu name={m.switchBoard} label={<Icon name="boards" />}><Boards {...p} /><hr /><New {...p} /></Menu>
        <Title {...p} />
        <Status save={p.save} />
      </div>
      <i className="gap" />
      <div className="island"><History {...p} /></div>
      <div className="island">
        <Export {...p} />
        <LanguageButton className="tb" onLocale={p.onLocale} />
        <Menu name={m.more} label={<Icon name="more" />}><Import {...p} /><hr /><Delete {...p} /></Menu>
      </div>
    </>
  );
}

/** Groups of buttons float over the canvas. A narrow screen only shows boards, so it gets a plain bar without editing. */
export function TopBar(p: TopBarProps) {
  const m = useCreator();
  if (!p.narrow) return <header id="b-top"><Islands {...p} /></header>;
  return (
    <header id="b-top" className="slim">
      <Home />
      <b>{p.title}</b>
      <Status save={p.save} />
      <i className="gap" />
      {p.boards.length > 1 && <Menu name={m.switchBoard} label={<Icon name="boards" />}><Boards {...p} /></Menu>}
      <Export {...p} />
      <LanguageButton className="tb" onLocale={p.onLocale} />
    </header>
  );
}
