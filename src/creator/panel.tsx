import { useState, type ReactNode } from 'react';
import { useWords, type Messages } from '../i18n';
import type { AffixSide } from '../data/types';
import { MATERIALS } from '../rules/mechanicsRegistry';
import type { RouteMaterial } from '../solver/routeMap';
import { Img, type ItemLine } from '../ui/cards';
import { MAX_ROWS, TONES, type BoardEdge, type Part, type PartType } from './board';
import { Preview } from './palette';
import { materialOf } from './parts';
import { AffixField, MarkedText } from './suggest';

type LineKind = ItemLine['kind'];
/** The kinds a line can be, with what each is called once locked. The board stores both as one kind. */
const LINES = [
  { kind: 'hit', locked: 'locked' },
  { kind: 'blocker', locked: 'lockedBlocker' },
  { kind: 'junk', locked: 'lockedJunk' },
  { kind: 'ownJunk', locked: 'lockedOwnJunk' },
  { kind: 'abyssJunk', locked: null },
  { kind: 'empty', locked: null },
] as const satisfies readonly { kind: LineKind; locked: LineKind | null }[];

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

const GROUPS: readonly { id: keyof Messages['creator']['materialGroups']; has: (x: RouteMaterial) => boolean }[] = [
  { id: 'all', has: () => true },
  { id: 'orbs', has: (x) => !/Omen|Essence/.test(x.name) },
  { id: 'omens', has: (x) => /Omen/.test(x.name) },
  { id: 'essences', has: (x) => /Essence/.test(x.name) },
];

function Materials({ value, onChange }: { value: readonly string[]; onChange: (v: readonly string[]) => void }) {
  const { m: { creator }, nameOf } = useWords();
  const [q, setQ] = useState('');
  const [group, setGroup] = useState(0);
  const full = value.length >= MAX_ROWS;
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
    <div className="field" role="group" aria-label={creator.materials}>
      <span>{creator.materials}</span>
      {value.length > 0 && (
        <ul className="chosen">
          {value.map((name, i) => {
            const m = materialOf(name);
            return (
              <li key={i}>
                {m.iconPath && <Img path={m.iconPath} />}
                <span>{nameOf(m)}</span>
                <button className="x" aria-label={creator.removeItem(nameOf(m))} onClick={() => onChange(value.filter((_, j) => j !== i))}>✕</button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="shelf">
        <input
          placeholder={creator.findMaterial} aria-label={creator.addMaterial} value={q} disabled={full} onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && words && add(found[0])}
        />
        <div className="pick">
          {GROUPS.map((g, i) => <button key={g.id} aria-pressed={i === group} onClick={() => setGroup(i)}>{creator.materialGroups[g.id]}</button>)}
        </div>
        <div className="goods">
          {found.map((x) => <button key={x.name} data-material={x.name} disabled={full} onClick={() => add(x)}><Img path={x.iconPath} />{nameOf(x)}</button>)}
          {found.length === 0 && <small>{creator.noMaterial(q)}</small>}
        </div>
        {full && <small>{creator.materialsFull(MAX_ROWS)}</small>}
      </div>
    </div>
  );
}

function Lines({ side, value, onChange }: { side: AffixSide; value: readonly ItemLine[]; onChange: (v: readonly ItemLine[]) => void }) {
  const { m } = useWords();
  const { creator } = m;
  const label = creator.side[side];
  const set = (i: number, next: Partial<ItemLine>) => onChange(value.map((l, j) => (j === i ? { ...l, ...next } : l)));
  return (
    <div className="field" role="group" aria-label={label}>
      <span>{label}</span>
      {value.map((l, i) => {
        const nth = creator.line(side, i + 1);
        const base = LINES.find((x) => x.kind === l.kind || x.locked === l.kind)!;
        const locked = base.kind !== l.kind;
        return (
          <div key={i} className={`affix ${l.kind}`}>
            <AffixField
              label={nth} side={side} value={l.text} replace={l.kind === 'empty'} onChange={(text) => set(i, { text })}
              onChoose={(text) => set(i, { text, kind: l.kind === 'empty' ? 'hit' : l.kind })}
            />
            <button className="x" aria-label={creator.removeItem(nth)} onClick={() => onChange(value.filter((_, j) => j !== i))}>✕</button>
            <select aria-label={creator.lineKind(nth)} value={base.kind} onChange={(e) => {
              const next = LINES[e.target.selectedIndex];
              set(i, { kind: (locked && next.locked) || next.kind });
            }}>
              {LINES.map((x) => <option key={x.kind} value={x.kind}>{creator.lineKinds[x.kind]}</option>)}
            </select>
            {base.locked && <button className="lock" aria-label={creator.lockLine(nth)} aria-pressed={locked} onClick={() => set(i, { kind: locked ? base.kind : base.locked })}>{locked ? m.locked : creator.lock}</button>}
          </div>
        );
      })}
      {value.length < MAX_ROWS && <button className="more" onClick={() => onChange([...value, { kind: 'hit', text: '' }])}>{creator.addLine(side)}</button>}
    </div>
  );
}

/** Kept as typed, so that "12." does not turn into "12" halfway. */
function Chance({ value, onChange }: { value: number | null; onChange: (v: number | null) => void }) {
  const { creator } = useWords().m;
  const [text, setText] = useState(value === null ? '' : String(Number((value * 100).toFixed(4))));
  const n = Number(text);
  const bad = text.trim() !== '' && !(n >= 0 && n <= 100);
  return (
    <label className="chance">
      <span>{creator.chance}</span>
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
      {bad && <small className="bad">{creator.chanceRange}</small>}
    </label>
  );
}

export function PartPanel({ part, onChange }: { part: Part; onChange: (p: Part) => void }) {
  const { m } = useWords();
  const { creator } = m;
  switch (part.type) {
    case 'step': return (
      <>
        <Text label={creator.heading} value={part.title} onChange={(title) => onChange({ ...part, title })} />
        <Materials value={part.materials} onChange={(materials) => onChange({ ...part, materials })} />
        <Text label={creator.text} long value={part.text} onChange={(text) => onChange({ ...part, text })} />
        <Text label={creator.foot} value={part.foot} onChange={(foot) => onChange({ ...part, foot })} />
      </>
    );
    case 'item': return (
      <>
        <Pick label={creator.rarity} value={part.rarity} onChange={(rarity) => onChange({ ...part, rarity })}
          options={([0, 1, 2] as const).map((value) => ({ value, name: value === 0 ? m.whiteBase : m.rarity[value], className: `rarity-${value}` }))} />
        {part.rarity !== 0 && <Lines side="P" value={part.prefixes} onChange={(prefixes) => onChange({ ...part, prefixes })} />}
        {part.rarity !== 0 && <Lines side="S" value={part.suffixes} onChange={(suffixes) => onChange({ ...part, suffixes })} />}
        <Text label={creator.hint} long value={part.hint} onChange={(hint) => onChange({ ...part, hint })} />
      </>
    );
    case 'currency': return (
      <>
        <Materials value={part.materials} onChange={(materials) => onChange({ ...part, materials })} />
        <Text label={creator.text} long value={part.text} onChange={(text) => onChange({ ...part, text })} />
      </>
    );
    case 'outcome': return (
      <>
        <MarkedText label={creator.outcome} value={part.text} onChange={(text) => onChange({ ...part, text })} />
        <Chance value={part.chance} onChange={(chance) => onChange({ ...part, chance })} />
        <Pick label={creator.tone} value={part.tone} onChange={(tone) => onChange({ ...part, tone })}
          options={TONES.map((value) => ({ value, name: creator.tones[value], className: `tone-${value}` }))} />
        <Text label={creator.next} placeholder={creator.nextExample} value={part.next} onChange={(next) => onChange({ ...part, next })} />
      </>
    );
    case 'note': return <div className="paper"><Text label={creator.note} long placeholder={creator.writeNote} value={part.text} onChange={(text) => onChange({ ...part, text })} /></div>;
    case 'frame': return <Text label={creator.heading} value={part.title} onChange={(title) => onChange({ ...part, title })} />;
  }
}

type EdgeText = Omit<BoardEdge, 'id' | 'from' | 'to'>;

export function EdgePanel({ edge, onChange }: { edge: EdgeText; onChange: (e: EdgeText) => void }) {
  const { creator } = useWords().m;
  return (
    <>
      <Text label={creator.wireText} placeholder={creator.wireExample} value={edge.label} onChange={(label) => onChange({ ...edge, label })} />
      <div className="field" role="group" aria-label={creator.wireKind}>
        <span>{creator.wireKind}</span>
        <div className="wires">
          {[false, true].map((jump) => (
            <button key={String(jump)} aria-pressed={edge.jump === jump} onClick={() => onChange({ ...edge, jump })}>
              <svg viewBox="0 0 120 40" aria-hidden><path d="M4 30H50V10H104" strokeDasharray={jump ? '8 7' : undefined} /><path className="tip" d="M102 3L116 10L102 17Z" /></svg>
              {(jump ? creator.jump : creator.wire)[0]}
              <small>{(jump ? creator.jump : creator.wire)[1]}</small>
            </button>
          ))}
        </div>
      </div>
    </>
  );
}

/** The panel's frame: what is being edited on top, what to do with it at the bottom. */
export function Panel({ type, title, children, actions, onClose, onBlur }: { type: PartType | null; title: string; children: ReactNode; actions: ReactNode; onClose: () => void; onBlur: () => void }) {
  const { creator } = useWords().m;
  return (
    <aside id="b-panel" aria-label={creator.edit} onBlur={onBlur}>
      <header>
        {type && <Preview type={type} w={60} h={44} />}
        <h2>{type ? creator.parts[type] : title}{type && <small>{creator.about[type]}</small>}</h2>
        <button className="x" aria-label={creator.closeEdit} onClick={onClose}>✕</button>
      </header>
      <div className="fields">{children}</div>
      <footer>{actions}</footer>
    </aside>
  );
}
