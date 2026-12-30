import { useState, type ReactNode } from 'react';
import { CURRENCY_ICON_PATHS } from '../../src/data/assets';
import { Img } from '../../src/ui/cards';
import { PART_TYPES, type Part, type PartType } from './board';
import { Card, PART_NAMES } from './parts';

export const DRAG_TYPE = 'application/x-board-part';

export const ABOUT: Readonly<Record<PartType, string>> = {
  step: '這一步要做什麼',
  item: '目前有哪些前綴、後綴',
  currency: '這裡要用的通貨',
  outcome: '可能的結果和機率',
  note: '提醒或補充',
  frame: '把相關卡片圈在一起',
};
const HINT = '點一下或拖到畫板上。從卡片右側的圓點拉到另一張卡片，就能畫出路徑。';

/** What the pictures show. A new part still starts empty (`newPart`). */
const SAMPLES: Readonly<Record<PartType, Part>> = {
  step: { type: 'step', title: '完美混沌石', text: '', foot: '', materials: ['Perfect Chaos Orb'] },
  item: { type: 'item', rarity: 2, prefixes: [{ kind: 'hit', text: '物理傷害' }, { kind: 'empty', text: '空前綴' }], suffixes: [{ kind: 'hit', text: '攻擊速度' }], hint: '' },
  currency: { type: 'currency', materials: ['Exalted Orb'], text: '' },
  outcome: { type: 'outcome', tone: 'good', chance: 0.125, text: '出 {物理傷害}', note: '', next: '' },
  note: { type: 'note', text: '先別急著用崇高石，看後綴再決定。' },
  frame: { type: 'frame', title: '第一階段', w: 240, h: 140 },
};
/** Room each sample card needs at full size, in px. */
const SIZES: Readonly<Record<PartType, readonly [number, number]>> = { step: [224, 220], item: [236, 190], currency: [190, 56], outcome: [270, 60], note: [230, 90], frame: [240, 140] };

/** The real card, scaled to fit, so the picture cannot drift from what lands on the board. */
export function Preview({ type, w, h }: { type: PartType; w: number; h: number }) {
  const [cw, ch] = SIZES[type];
  return (
    <span className="pv" aria-hidden style={{ height: h }}>
      <span className={`pv-${type}`} style={{ width: cw, zoom: Math.min(w / cw, h / ch, 1) }}><Card part={SAMPLES[type]} /></span>
    </span>
  );
}

/** A narrow strip of parts. Pointing at one, or reaching it with the keyboard, shows it large. */
export function Palette({ onAdd, children }: { onAdd: (t: PartType) => void; children: ReactNode }) {
  const [hot, setHot] = useState<PartType | null>(null);
  return (
    <nav id="b-tools" aria-label="元件">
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
          {PART_NAMES[t]}
        </button>
      ))}
      {children}
      {hot && (
        <div className="fly" aria-hidden>
          <Preview type={hot} w={270} h={220} />
          <b>{PART_NAMES[hot]}</b>
          <span>{ABOUT[hot]}</span>
          <small>{HINT}</small>
        </div>
      )}
    </nav>
  );
}
