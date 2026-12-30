import { useState, type ReactNode } from 'react';
import { CURRENCY_ICON_PATHS } from '../data/assets';
import { useWords, type Messages } from '../i18n';
import { Img } from '../ui/cards';
import { PART_TYPES, type Part, type PartType } from './board';
import { Card } from './parts';

export const DRAG_TYPE = 'application/x-board-part';

/** What the pictures show. A new part still starts empty (`newPart`). */
const samples = ({ sample, fresh }: Messages['creator']): Readonly<Record<PartType, Part>> => ({
  step: { type: 'step', title: sample.step, text: '', foot: '', materials: ['Perfect Chaos Orb'] },
  item: { type: 'item', rarity: 2, prefixes: [{ kind: 'hit', text: sample.prefix }, { kind: 'empty', text: fresh.prefix }], suffixes: [{ kind: 'hit', text: sample.suffix }], hint: '' },
  currency: { type: 'currency', materials: ['Exalted Orb'], text: '' },
  outcome: { type: 'outcome', tone: 'good', chance: 0.125, text: sample.outcome, note: '', next: '' },
  note: { type: 'note', text: sample.note },
  frame: { type: 'frame', title: sample.frame, w: 240, h: 140 },
});
/** Room each sample card needs at full size, in px. */
const SIZES: Readonly<Record<PartType, readonly [number, number]>> = { step: [224, 220], item: [236, 190], currency: [190, 56], outcome: [270, 60], note: [230, 90], frame: [240, 140] };

/** The real card, scaled to fit, so the picture cannot drift from what lands on the board. */
export function Preview({ type, w, h }: { type: PartType; w: number; h: number }) {
  const { m } = useWords();
  const [cw, ch] = SIZES[type];
  return (
    <span className="pv" aria-hidden style={{ height: h }}>
      <span className={`pv-${type}`} style={{ width: cw, zoom: Math.min(w / cw, h / ch, 1) }}><Card part={samples(m.creator)[type]} /></span>
    </span>
  );
}

/** A narrow strip of parts. Pointing at one, or reaching it with the keyboard, shows it large. */
export function Palette({ onAdd, children }: { onAdd: (t: PartType) => void; children: ReactNode }) {
  const { creator } = useWords().m;
  const [hot, setHot] = useState<PartType | null>(null);
  return (
    <nav id="b-tools" aria-label={creator.toolbar}>
      {PART_TYPES.map((t) => (
        <button
          key={t} draggable data-add={t} onClick={() => onAdd(t)}
          onDragStart={(e) => {
            e.dataTransfer.setData(DRAG_TYPE, t);
            setHot(null);
          }}
          onPointerEnter={() => setHot(t)} onPointerLeave={() => setHot(null)} onFocus={() => setHot(t)} onBlur={() => setHot(null)}
        >
          {/* The currency card is only words, which nobody can read at this size. */}
          {t === 'currency' ? <span className="pv" style={{ height: 46 }}><Img path={CURRENCY_ICON_PATHS.exalt} /></span> : <Preview type={t} w={64} h={46} />}
          {creator.parts[t]}
        </button>
      ))}
      {children}
      {hot && (
        <div className="fly" aria-hidden>
          <Preview type={hot} w={270} h={220} />
          <b>{creator.parts[hot]}</b>
          <span>{creator.about[hot]}</span>
          <small>{creator.toolbarHint}</small>
        </div>
      )}
    </nav>
  );
}
