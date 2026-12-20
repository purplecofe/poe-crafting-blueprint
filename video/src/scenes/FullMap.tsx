import { Easing, Interactive, interpolate, useCurrentFrame } from 'remotion';
import { data, type Slot, type Tone } from '../route';
import { C, enter, Icon, TONE } from '../ui';

const ROWS = 20;
const rows = data.route.steps.flatMap((step) => step.situations.map((situation, i) => ({ step, situation, first: i === 0 })));
const columns = Array.from({ length: Math.ceil(rows.length / ROWS) }, (_, c) => rows.slice(c * ROWS, (c + 1) * ROWS));
const DOT: Record<string, string> = { hit: C.mod, locked: C.amber, blocker: '#ff9a6b', junk: '#8a6a4e', lockedJunk: '#8a6a4e', empty: '#3a3b3e' };
const LEGEND: [Tone, string][] = [['good', '好結果'], ['neutral', '沒進展'], ['loss', '變差'], ['brick', '換底']];

const Dots: React.FC<{ slots: Slot[] }> = ({ slots }) =>
  slots.map((s, i) => <span key={i} style={{ width: 9, height: 9, borderRadius: 5, background: DOT[s.kind] ?? C.wire }} />);

/** Every situation in the solved route; each bar splits by the real odds of its results. */
const FullMapInner = () => {
  const frame = useCurrentFrame();
  return (
    <>
      <Interactive.Div
        name="Headline"
        style={{
          position: 'absolute', left: 130, top: 56, fontSize: 92, lineHeight: 1.2, fontWeight: 900, color: '#f3f1ec',
          opacity: interpolate(frame, [4, 16], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }),
        }}
      >
        {rows.length} 種情況，每種都有下一手
      </Interactive.Div>
      <div
        style={{
          position: 'absolute', left: 130, top: 222, width: 1660, display: 'grid', gridTemplateColumns: `repeat(${columns.length}, 1fr)`,
          gap: 30, transformOrigin: '0 0',
          scale: interpolate(frame, [0, 40], [1.25, 1], { extrapolateRight: 'clamp', easing: Easing.bezier(0.16, 1, 0.3, 1) }),
        }}
      >
        {columns.map((col, c) => (
          <div key={c} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {col.map(({ step, situation, first }, r) => {
              const p = enter(frame, 6 + c * 5 + r * 1.2, 14);
              return (
                <div key={situation.id} style={{ height: 30, display: 'flex', alignItems: 'center', gap: 5, opacity: p }}>
                  <span style={{ width: 30, flex: 'none' }}>
                    {(first || r === 0) && <Icon src={step.icons[step.icons.length - 1]} size={32} style={{ filter: 'none', display: 'block' }} />}
                  </span>
                  <span style={{ width: 88, height: 28, flex: 'none', borderRadius: 7, background: C.node, display: 'flex', gap: 3, alignItems: 'center', justifyContent: 'center' }}>
                    <Dots slots={situation.board.prefixes} />
                    <span style={{ width: 3 }} />
                    <Dots slots={situation.board.suffixes} />
                  </span>
                  <span style={{ display: 'flex', flex: 1, height: 28, gap: 3, clipPath: `inset(0 ${(1 - p) * 100}% 0 0)` }}>
                    {situation.outcomes.map((o) => (
                      <span key={o.id} style={{ flex: `${o.prob} 0 5px`, borderRadius: 5, background: TONE[o.tone].bg }} />
                    ))}
                  </span>
                </div>
              );
            })}
          </div>
        ))}
      </div>
      <div style={{ position: 'absolute', left: 130, bottom: 50, display: 'flex', gap: 22, opacity: enter(frame, 34) }}>
        {LEGEND.map(([tone, name]) => (
          <span key={tone} style={{ background: TONE[tone].bg, color: TONE[tone].ink, borderRadius: 16, padding: '4px 28px', fontSize: 40, fontWeight: 900 }}>{name}</span>
        ))}
      </div>
    </>
  );
};

export const FullMap = Interactive.create({ Component: FullMapInner, layout: 'absolute-fill', schema: { ...Interactive.backgroundSchema } });
