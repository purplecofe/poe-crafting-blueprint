import { useId, type ReactNode } from 'react';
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
const Icon = ({ name }: { name: keyof typeof ICONS }) => <svg className="ico" viewBox="0 0 24 24" aria-hidden="true"><path d={ICONS[name]} /></svg>;

function Menu({ label, name, children }: { label: ReactNode; name: string; children: ReactNode }) {
  const id = useId();
  return (
    <>
      <button className="tb" popoverTarget={id} aria-label={name} title={name}>{label}</button>
      <div id={id} popover="auto" className="b-menu" onClick={(e) => (e.target as Element).closest('button, label') && e.currentTarget.hidePopover()}>{children}</div>
    </>
  );
}

const Title = ({ title, onTitle }: TopBarProps) => <input className="title" aria-label="畫板名稱" placeholder="未命名畫板" maxLength={200} value={title} onChange={(e) => onTitle(e.target.value)} />;

/** A dot, with the words for screen readers and on hover. Trouble shows below the bar instead, because it is a sentence the player has to act on. */
function Status({ save }: { save: SaveState }) {
  const ok = save === 'saved' || save === 'waiting';
  const text = save === 'saved' ? '已存在這個瀏覽器' : save === 'waiting' ? '儲存中…'
    : save === 'conflict' ? '另一個分頁改過這張畫板，這裡的修改沒有存。請先匯出，再重新整理。'
    : `沒有存成功，請先匯出檔案。${save.error}`;
  return <span role="status" title={text} className={ok ? `save ${save}` : 'trouble'}><span>{text}</span></span>;
}

const History = ({ canUndo, canRedo, onUndo, onRedo }: TopBarProps) => (
  <>
    <button className="tb" aria-label="復原" title={`復原 ${UNDO}`} disabled={!canUndo} onClick={onUndo}><Icon name="undo" /></button>
    <button className="tb" aria-label="重做" title={`重做 ${REDO}`} disabled={!canRedo} onClick={onRedo}><Icon name="redo" /></button>
  </>
);

const Import = ({ onImport }: TopBarProps) => (
  <label className="tb file"><Icon name="import" />匯入檔案<input type="file" accept=".json,application/json" onChange={(e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) onImport(file);
  }} /></label>
);
const New = ({ onNew }: TopBarProps) => <button className="tb" onClick={onNew}><Icon name="plus" />新畫板</button>;
const Export = ({ onExport }: TopBarProps) => <button className="tb" onClick={onExport}><Icon name="export" />匯出</button>;
const Delete = ({ onDelete }: TopBarProps) => <button className="tb danger" onClick={onDelete}>刪除這張畫板</button>;

const Boards = ({ id, title, boards, onOpen }: TopBarProps) => (
  <div className="list">
    {boards.map((b) => (
      <button key={b.id} className="tb" aria-current={b.id === id || undefined} onClick={() => b.id !== id && onOpen(b.id)}>{(b.id === id ? title : b.title) || '未命名畫板'}</button>
    ))}
  </div>
);

const Islands = (p: TopBarProps) => (
  <>
    <div className="island">
      <Menu name="切換畫板" label={<Icon name="boards" />}><Boards {...p} /><hr /><New {...p} /></Menu>
      <Title {...p} />
      <Status save={p.save} />
    </div>
    <i className="gap" />
    <div className="island"><History {...p} /></div>
    <div className="island">
      <Export {...p} />
      <Menu name="更多" label={<Icon name="more" />}><Import {...p} /><hr /><Delete {...p} /></Menu>
    </div>
  </>
);

/** Groups of buttons float over the canvas. A narrow screen only shows boards, so it gets a plain bar without editing. */
export function TopBar(p: TopBarProps) {
  if (!p.narrow) return <header id="b-top"><Islands {...p} /></header>;
  return (
    <header id="b-top" className="slim">
      <b>{p.title}</b>
      <Status save={p.save} />
      <i className="gap" />
      {p.boards.length > 1 && <Menu name="切換畫板" label={<Icon name="boards" />}><Boards {...p} /></Menu>}
      <Export {...p} />
    </header>
  );
}
