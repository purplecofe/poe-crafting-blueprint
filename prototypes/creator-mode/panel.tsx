import { useState, type ReactNode } from 'react';
import { useWords } from '../../src/i18n';
import type { AffixSide } from '../../src/data/types';
import { MATERIALS, type RouteMaterial } from '../../src/solver/routeMap';
import { Img, type ItemLine } from '../../src/ui/cards';
import { TONES, type BoardEdge, type Part, type PartType } from './board';
import { ABOUT, Preview } from './palette';
import { materialOf, PART_NAMES } from './parts';
import { AffixField, MarkedText } from './suggest';

type LineKind = ItemLine['kind'];
/** The kinds a line can be, with what each is called once locked. The board stores both as one kind. */
const LINES = [
  { kind: 'hit', name: '想要的詞', locked: 'locked' },
  { kind: 'blocker', name: '卡位的詞', locked: 'lockedBlocker' },
  { kind: 'junk', name: '雜詞', locked: 'lockedJunk' },
  { kind: 'ownJunk', name: '原本的雜詞', locked: 'lockedOwnJunk' },
  { kind: 'abyssJunk', name: '深淵雜詞', locked: null },
  { kind: 'empty', name: '空位', locked: null },
] as const satisfies readonly { kind: LineKind; name: string; locked: LineKind | null }[];
const TONE_NAMES = { good: '好', neutral: '普通', loss: '變差', brick: '報廢' } as const;

function Text({ label, value, long, placeholder, onChange }: { label: string; value: string; long?: boolean; placeholder?: string; onChange: (v: string) => void }) {
  const props = { maxLength: 5000, value, placeholder };
  return (
    <label>
      <span>{label}</span>
      {long
        ? <textarea rows={2} {...props} onChange={(e) => onChange(e.target.value)} />
        : <input {...props} onChange={(e) => onChange(e.target.value)} />}
    </label>
  );
}

/** A few choices, all in sight. Each option's class carries its colour. */
function Pick<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: readonly { value: T; name: string; className: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="field" role="group" aria-label={label}>
      <span>{label}</span>
      <div className="pick">
        {options.map((o) => <button key={o.value} className={o.className} aria-pressed={o.value === value} onClick={() => onChange(o.value)}>{o.name}</button>)}
      </div>
    </div>
  );
}

const GROUPS: readonly { name: string; has: (x: RouteMaterial) => boolean }[] = [
  { name: '全部', has: () => true },
  { name: '通貨', has: (x) => !/Omen|Essence/.test(x.name) },
  { name: '預兆', has: (x) => /Omen/.test(x.name) },
  { name: '精髓', has: (x) => /Essence/.test(x.name) },
];

function Materials({ value, onChange }: { value: readonly string[]; onChange: (v: readonly string[]) => void }) {
  const { nameOf } = useWords();
  const [q, setQ] = useState('');
  const [group, setGroup] = useState(0);
  const full = value.length >= 20;
  const words = q.trim().toLowerCase();
  const found = MATERIALS.filter((x) => GROUPS[group].has(x) && (nameOf(x).toLowerCase().includes(words) || x.name.toLowerCase().includes(words)));
  // An exact name goes first, so that Enter on 混沌石 does not add 完美混沌石.
  found.sort((a, b) => Number(nameOf(b) === q.trim()) - Number(nameOf(a) === q.trim()));
  const add = (x: RouteMaterial | undefined) => {
    if (!x || full) return;
    setQ('');
    onChange([...value, x.name]);
  };
  return (
    <div className="field" role="group" aria-label="通貨">
      <span>通貨</span>
      {value.length > 0 && (
        <ul className="chosen">
          {value.map((name, i) => {
            const m = materialOf(name);
            return (
              <li key={i}>
                {m.iconPath && <Img path={m.iconPath} />}
                <span>{nameOf(m)}</span>
                <button className="x" aria-label={`移除${nameOf(m)}`} onClick={() => onChange(value.filter((_, j) => j !== i))}>✕</button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="shelf">
        <input
          placeholder="搜尋通貨、預兆、精髓" aria-label="加入通貨" value={q} disabled={full} onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && words && add(found[0])}
        />
        <div className="pick">
          {GROUPS.map((g, i) => <button key={g.name} aria-pressed={i === group} onClick={() => setGroup(i)}>{g.name}</button>)}
        </div>
        <div className="goods">
          {found.map((x) => <button key={x.name} data-material={x.name} disabled={full} onClick={() => add(x)}><Img path={x.iconPath} />{nameOf(x)}</button>)}
          {found.length === 0 && <small>找不到「{q}」</small>}
        </div>
        {full && <small>一張卡最多放 20 種。</small>}
      </div>
    </div>
  );
}

function Lines({ side, value, onChange }: { side: AffixSide; value: readonly ItemLine[]; onChange: (v: readonly ItemLine[]) => void }) {
  const label = side === 'P' ? '前綴' : '後綴';
  const set = (i: number, next: Partial<ItemLine>) => onChange(value.map((l, j) => (j === i ? { ...l, ...next } : l)));
  return (
    <div className="field" role="group" aria-label={label}>
      <span>{label}</span>
      {value.map((l, i) => {
        const nth = `${label}第 ${i + 1} 條`;
        const base = LINES.find((x) => x.kind === l.kind || x.locked === l.kind)!;
        const locked = base.kind !== l.kind;
        return (
          <div key={i} className={`affix ${l.kind}`}>
            <AffixField
              label={nth} side={side} value={l.text} replace={l.kind === 'empty'} onChange={(text) => set(i, { text })}
              onChoose={(text) => set(i, { text, kind: l.kind === 'empty' ? 'hit' : l.kind })}
            />
            <button className="x" aria-label={`移除${nth}`} onClick={() => onChange(value.filter((_, j) => j !== i))}>✕</button>
            <select aria-label={`${nth}的種類`} value={base.kind} onChange={(e) => {
              const next = LINES[e.target.selectedIndex];
              set(i, { kind: (locked && next.locked) || next.kind });
            }}>
              {LINES.map((x) => <option key={x.kind} value={x.kind}>{x.name}</option>)}
            </select>
            {base.locked && <button className="lock" aria-label={`鎖定${nth}`} aria-pressed={locked} onClick={() => set(i, { kind: locked ? base.kind : base.locked })}>{locked ? '已鎖' : '鎖定'}</button>}
          </div>
        );
      })}
      {value.length < 20 && <button className="more" onClick={() => onChange([...value, { kind: 'hit', text: '' }])}>＋ 加一條{label}</button>}
    </div>
  );
}

/** Kept as typed, so that "12." does not turn into "12" halfway. */
function Chance({ value, onChange }: { value: number | null; onChange: (v: number | null) => void }) {
  const [text, setText] = useState(value === null ? '' : String(Number((value * 100).toFixed(4))));
  const n = Number(text);
  const bad = text.trim() !== '' && !(n >= 0 && n <= 100);
  return (
    <label className="chance">
      <span>機率（可留空）</span>
      <input
        inputMode="decimal" placeholder="—" value={text} aria-invalid={bad}
        onChange={(e) => {
          const t = e.target.value;
          setText(t);
          if (t.trim() === '') onChange(null);
          else if (Number(t) >= 0 && Number(t) <= 100) onChange(Number(t) / 100);
        }}
      />
      <i aria-hidden>%</i>
      {bad && <small className="bad">請填 0 到 100</small>}
    </label>
  );
}

export function PartPanel({ part, onChange }: { part: Part; onChange: (p: Part) => void }) {
  const { m } = useWords();
  switch (part.type) {
    case 'step': return (
      <>
        <Text label="標題" value={part.title} onChange={(title) => onChange({ ...part, title })} />
        <Materials value={part.materials} onChange={(materials) => onChange({ ...part, materials })} />
        <Text label="說明" long value={part.text} onChange={(text) => onChange({ ...part, text })} />
        <Text label="底部小字" value={part.foot} onChange={(foot) => onChange({ ...part, foot })} />
      </>
    );
    case 'item': return (
      <>
        <Pick label="稀有度" value={part.rarity} onChange={(rarity) => onChange({ ...part, rarity })}
          options={([0, 1, 2] as const).map((value) => ({ value, name: value === 0 ? m.whiteBase : m.rarity[value], className: `rarity-${value}` }))} />
        {part.rarity !== 0 && <Lines side="P" value={part.prefixes} onChange={(prefixes) => onChange({ ...part, prefixes })} />}
        {part.rarity !== 0 && <Lines side="S" value={part.suffixes} onChange={(suffixes) => onChange({ ...part, suffixes })} />}
        <Text label="補充說明" long value={part.hint} onChange={(hint) => onChange({ ...part, hint })} />
      </>
    );
    case 'currency': return (
      <>
        <Materials value={part.materials} onChange={(materials) => onChange({ ...part, materials })} />
        <Text label="說明" long value={part.text} onChange={(text) => onChange({ ...part, text })} />
      </>
    );
    case 'outcome': return (
      <>
        <MarkedText label="結果" value={part.text} onChange={(text) => onChange({ ...part, text })} />
        <Chance value={part.chance} onChange={(chance) => onChange({ ...part, chance })} />
        <Pick label="好壞" value={part.tone} onChange={(tone) => onChange({ ...part, tone })}
          options={TONES.map((value) => ({ value, name: TONE_NAMES[value], className: `tone-${value}` }))} />
        <Text label="接著做什麼" placeholder="例如：回到上一步" value={part.next} onChange={(next) => onChange({ ...part, next })} />
      </>
    );
    case 'note': return <div className="paper"><Text label="筆記" long placeholder="寫點什麼…" value={part.text} onChange={(text) => onChange({ ...part, text })} /></div>;
    case 'frame': return <Text label="標題" value={part.title} onChange={(title) => onChange({ ...part, title })} />;
  }
}

type EdgeText = Omit<BoardEdge, 'id' | 'from' | 'to'>;

export function EdgePanel({ edge, onChange }: { edge: EdgeText; onChange: (e: EdgeText) => void }) {
  return (
    <>
      <Text label="線上的文字" placeholder="例如：沒中就再來" value={edge.label} onChange={(label) => onChange({ ...edge, label })} />
      <div className="field" role="group" aria-label="線的種類">
        <span>線的種類</span>
        <div className="wires">
          {[{ jump: false, name: '一般線', about: '一直看得到' }, { jump: true, name: '跳接線', about: '選到兩端的卡片才顯示' }].map((x) => (
            <button key={x.name} aria-pressed={edge.jump === x.jump} onClick={() => onChange({ ...edge, jump: x.jump })}>
              <svg viewBox="0 0 120 40" aria-hidden><path d="M4 30H50V10H104" strokeDasharray={x.jump ? '8 7' : undefined} /><path className="tip" d="M102 3L116 10L102 17Z" /></svg>
              {x.name}
              <small>{x.about}</small>
            </button>
          ))}
        </div>
      </div>
    </>
  );
}

/** The panel's frame: what is being edited on top, what to do with it at the bottom. */
export function Panel({ type, title, children, actions, onClose, onBlur }: { type: PartType | null; title: string; children: ReactNode; actions: ReactNode; onClose: () => void; onBlur: () => void }) {
  return (
    <aside id="b-panel" aria-label="編輯" onBlur={onBlur}>
      <header>
        {type && <Preview type={type} w={60} h={44} />}
        <h2>{type ? PART_NAMES[type] : title}{type && <small>{ABOUT[type]}</small>}</h2>
        <button className="x" aria-label="關閉編輯" onClick={onClose}>✕</button>
      </header>
      <div className="fields">{children}</div>
      <footer>{actions}</footer>
    </aside>
  );
}
