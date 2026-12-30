import { useState } from 'react';
import { useWords } from '../../src/i18n';
import { MATERIALS } from '../../src/solver/routeMap';
import type { ItemLine } from '../../src/ui/cards';
import { LINE_KINDS, TONES, type BoardEdge, type Part } from './board';
import { materialOf } from './parts';

const LINE_NAMES: Readonly<Record<ItemLine['kind'], string>> = { hit: '想要的詞', locked: '想要的詞（已鎖）', blocker: '卡位的詞', lockedBlocker: '卡位的詞（已鎖）', junk: '雜詞', lockedJunk: '雜詞（已鎖）', ownJunk: '原本的雜詞', lockedOwnJunk: '原本的雜詞（已鎖）', abyssJunk: '深淵雜詞', empty: '空位' };
const TONE_NAMES = { good: '好', neutral: '普通', loss: '變差', brick: '報廢' } as const;

function Text({ label, value, long, onChange }: { label: string; value: string; long?: boolean; onChange: (v: string) => void }) {
  return (
    <label>
      {label}
      {long
        ? <textarea rows={3} maxLength={5000} value={value} onChange={(e) => onChange(e.target.value)} />
        : <input maxLength={5000} value={value} onChange={(e) => onChange(e.target.value)} />}
    </label>
  );
}

function Materials({ value, onChange }: { value: readonly string[]; onChange: (v: readonly string[]) => void }) {
  const { nameOf } = useWords();
  const [q, setQ] = useState('');
  const add = (text: string) => {
    const found = MATERIALS.find((x) => nameOf(x) === text);
    setQ(found ? '' : text);
    if (found && value.length < 20) onChange([...value, found.name]);
  };
  return (
    <fieldset>
      <legend>通貨</legend>
      {value.map((name, i) => (
        <p key={i} className="line">
          <span>{nameOf(materialOf(name))}</span>
          <button aria-label={`移除${nameOf(materialOf(name))}`} onClick={() => onChange(value.filter((_, j) => j !== i))}>✕</button>
        </p>
      ))}
      <input list="b-materials" placeholder="搜尋通貨、預兆、精髓" aria-label="加入通貨" value={q} onChange={(e) => add(e.target.value)} />
      <datalist id="b-materials">{MATERIALS.map((x) => <option key={x.name} value={nameOf(x)} />)}</datalist>
    </fieldset>
  );
}

function Lines({ label, value, onChange }: { label: string; value: readonly ItemLine[]; onChange: (v: readonly ItemLine[]) => void }) {
  const set = (i: number, next: Partial<ItemLine>) => onChange(value.map((l, j) => (j === i ? { ...l, ...next } : l)));
  return (
    <fieldset>
      <legend>{label}</legend>
      {value.map((l, i) => (
        <p key={i} className="line">
          <input aria-label={`${label}第 ${i + 1} 條`} maxLength={5000} value={l.text} onChange={(e) => set(i, { text: e.target.value })} />
          <select aria-label={`${label}第 ${i + 1} 條的種類`} value={l.kind} onChange={(e) => set(i, { kind: LINE_KINDS[e.target.selectedIndex] })}>
            {LINE_KINDS.map((k) => <option key={k} value={k}>{LINE_NAMES[k]}</option>)}
          </select>
          <button aria-label={`移除${label}第 ${i + 1} 條`} onClick={() => onChange(value.filter((_, j) => j !== i))}>✕</button>
        </p>
      ))}
      {value.length < 20 && <button className="chip" onClick={() => onChange([...value, { kind: 'hit', text: '' }])}>加一條</button>}
    </fieldset>
  );
}

/** Kept as typed, so that "12." does not turn into "12" halfway. */
function Chance({ value, onChange }: { value: number | null; onChange: (v: number | null) => void }) {
  const [text, setText] = useState(value === null ? '' : String(Number((value * 100).toFixed(4))));
  const n = Number(text);
  const bad = text.trim() !== '' && !(n >= 0 && n <= 100);
  return (
    <label>
      機率 %（可留空）
      <input
        inputMode="decimal" value={text} aria-invalid={bad}
        onChange={(e) => {
          const t = e.target.value;
          setText(t);
          if (t.trim() === '') onChange(null);
          else if (Number(t) >= 0 && Number(t) <= 100) onChange(Number(t) / 100);
        }}
      />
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
        <Text label="說明" long value={part.text} onChange={(text) => onChange({ ...part, text })} />
        <Text label="底部小字" value={part.foot} onChange={(foot) => onChange({ ...part, foot })} />
        <Materials value={part.materials} onChange={(materials) => onChange({ ...part, materials })} />
      </>
    );
    case 'item': return (
      <>
        <label>
          稀有度
          <select value={part.rarity} onChange={(e) => onChange({ ...part, rarity: ([0, 1, 2] as const)[e.target.selectedIndex] })}>
            <option value={0}>{m.whiteBase}</option>
            <option value={1}>{m.rarity[1]}</option>
            <option value={2}>{m.rarity[2]}</option>
          </select>
        </label>
        {part.rarity !== 0 && <Lines label="前綴" value={part.prefixes} onChange={(prefixes) => onChange({ ...part, prefixes })} />}
        {part.rarity !== 0 && <Lines label="後綴" value={part.suffixes} onChange={(suffixes) => onChange({ ...part, suffixes })} />}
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
        <Text label="結果" long value={part.text} onChange={(text) => onChange({ ...part, text })} />
        <Chance value={part.chance} onChange={(chance) => onChange({ ...part, chance })} />
        <label>
          顏色
          <select value={part.tone} onChange={(e) => onChange({ ...part, tone: TONES[e.target.selectedIndex] })}>
            {TONES.map((t) => <option key={t} value={t}>{TONE_NAMES[t]}</option>)}
          </select>
        </label>
        <Text label="接著做什麼" value={part.next} onChange={(next) => onChange({ ...part, next })} />
        <Text label="補充說明" value={part.note} onChange={(note) => onChange({ ...part, note })} />
      </>
    );
    case 'note': return <Text label="筆記" long value={part.text} onChange={(text) => onChange({ ...part, text })} />;
    case 'frame': return <Text label="標題" value={part.title} onChange={(title) => onChange({ ...part, title })} />;
  }
}

export function EdgePanel({ edge, onChange }: { edge: Pick<BoardEdge, 'label' | 'jump'>; onChange: (e: Pick<BoardEdge, 'label' | 'jump'>) => void }) {
  return (
    <>
      <Text label="線上的文字" value={edge.label} onChange={(label) => onChange({ ...edge, label })} />
      <label className="check">
        <input type="checkbox" checked={edge.jump} onChange={(e) => onChange({ ...edge, jump: e.target.checked })} />
        跳接線（平常隱藏，選到兩端的卡片才顯示）
      </label>
    </>
  );
}
