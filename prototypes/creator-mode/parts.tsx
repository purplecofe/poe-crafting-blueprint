import { Handle, NodeResizer, Position, type Node, type NodeProps } from '@xyflow/react';
import { createContext, memo, useContext } from 'react';
import { useWords } from '../../src/i18n';
import { MATERIALS, type RouteMaterial } from '../../src/solver/routeMap';
import { ItemCard, OutcomeCard, StepCard, UseCard } from '../../src/ui/cards';
import { pct } from '../../src/ui/nodes';
import type { Part, PartType } from './board';

export type PartNode = Node<{ part: Part }, 'part'>;

export const PART_NAMES: Readonly<Record<PartType, string>> = { step: '步驟', item: '物品狀態', currency: '通貨', outcome: '結果', note: '筆記', frame: '分組框' };

const known = new Map(MATERIALS.map((x) => [x.name, x]));
/** A name this version does not know still shows, without a picture. Files never bring their own image addresses. */
export const materialOf = (name: string): RouteMaterial => known.get(name) ?? { name, nameZh: name, iconPath: '' };
const icons = (names: readonly string[]) => names.map((n) => materialOf(n).iconPath).filter(Boolean);

/** Called before a frame changes size, so that it can be undone. */
export const ResizeStart = createContext<() => void>(() => {});

export function Card({ part }: { part: Part }) {
  const { m, nameOf } = useWords();
  switch (part.type) {
    case 'step': return <StepCard title={part.title} text={part.text} foot={part.foot} icons={icons(part.materials)} />;
    case 'item': return <ItemCard rarity={part.rarity} prefixes={part.prefixes} suffixes={part.suffixes} hint={part.hint} />;
    case 'currency': return part.materials.length > 0
      ? <UseCard text={m.use(part.materials.map((n) => nameOf(materialOf(n))))} note={part.text} />
      : <UseCard text={part.text || '選一種通貨'} />;
    case 'outcome': return <OutcomeCard tone={part.tone} chance={part.chance === null ? null : pct(part.chance)} text={part.text} note={part.note} next={part.next} />;
    case 'note': return <p className="b-note">{part.text || '寫點什麼…'}</p>;
    case 'frame': return <div className="b-frame"><b>{part.title}</b></div>;
  }
}

/** The one node type React Flow knows; which card it shows is up to the part. */
export const PartView = memo(({ data: { part }, selected, isConnectable }: NodeProps<PartNode>) => {
  const onResizeStart = useContext(ResizeStart);
  if (part.type === 'frame') {
    return <><NodeResizer isVisible={selected && isConnectable} minWidth={160} minHeight={100} onResizeStart={onResizeStart} /><Card part={part} /></>;
  }
  return (
    <div className={`b-part b-${part.type}`}>
      <Handle type="target" position={Position.Left} />
      <Card part={part} />
      <Handle type="source" position={Position.Right} />
    </div>
  );
});
