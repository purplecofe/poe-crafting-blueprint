import { Easing, Interactive, interpolate, useCurrentFrame } from 'remotion';
import { data, times } from '../route';
import { C, enter } from '../ui';

const RESULT_AT = 52;

const SolveInner = () => {
  const frame = useCurrentFrame();
  const count = Math.round(
    data.states * interpolate(frame, [6, 38], [0, 1], {
      extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.out(Easing.cubic),
    }),
  );
  const out = enter(frame, RESULT_AT - 6, 14);
  const a = enter(frame, RESULT_AT, 18);
  const b = enter(frame, RESULT_AT + 14, 18);
  const center: React.CSSProperties = {
    position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center',
  };
  return (
    <>
      <div style={{ ...center, opacity: 1 - out, translate: `0 ${-out * 120}px` }}>
        <div style={{ fontSize: 340, lineHeight: 1, fontWeight: 900, fontVariantNumeric: 'tabular-nums' }}>{count.toLocaleString('en-US')}</div>
        <div style={{ fontSize: 76, fontWeight: 700, marginTop: 84, color: C.mute }}>種裝備狀態，全部算過</div>
      </div>
      <div style={{ ...center, fontWeight: 900 }}>
        <div style={{ fontSize: 120, opacity: a, translate: `0 ${(1 - a) * 100}px`, display: 'flex', alignItems: 'baseline', gap: 34 }}>
          平均<span style={{ fontSize: 400, lineHeight: 1, color: C.amber }}>{times(data.route.expectedSteps)}</span>手做成
        </div>
        <div style={{ fontSize: 76, marginTop: 30, opacity: b, translate: `0 ${(1 - b) * 50}px` }}>
          用掉 <span style={{ color: C.amber }}>{times(data.route.bases)}</span> 把白底
        </div>
      </div>
    </>
  );
};

export const Solve = Interactive.create({ Component: SolveInner, layout: 'absolute-fill', schema: { ...Interactive.backgroundSchema } });
