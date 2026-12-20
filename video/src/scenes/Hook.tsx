import { Easing, Interactive, interpolate, useCurrentFrame } from 'remotion';
import { data } from '../route';
import { C, enter, Icon } from '../ui';

const HookInner = () => {
  const frame = useCurrentFrame();
  return (
    <>
      <Interactive.Div
        name="Bow"
        style={{
          position: 'absolute', left: 30, top: 130, width: 800, height: 820, display: 'grid', placeItems: 'center',
          opacity: interpolate(frame, [0, 12], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }),
          translate: interpolate(frame, [0, 120], ['0px 24px', '0px -16px'], { extrapolateRight: 'clamp' }),
        }}
      >
        <Icon src={data.base.icon} size={800} style={{ filter: 'brightness(1.35) drop-shadow(18px 16px 24px #000)' }} />
      </Interactive.Div>
      <Interactive.Div
        name="Question"
        style={{
          position: 'absolute', left: 760, top: 190, fontSize: 138, lineHeight: 1.2, fontWeight: 900, color: '#f3f1ec',
          opacity: interpolate(frame, [4, 16], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }),
          translate: interpolate(frame, [4, 24], ['0px 40px', '0px 0px'], {
            extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.bezier(0.16, 1, 0.3, 1),
          }),
        }}
      >
        想做這把弓，<br />第一顆點什麼？
      </Interactive.Div>
      <div style={{ position: 'absolute', left: 766, top: 590 }}>
        {data.targets.map((t, i) => (
          <div
            key={t.label}
            style={{
              fontSize: 54, lineHeight: 1.5, fontWeight: 700, opacity: enter(frame, 24 + i * 7),
              translate: `${(1 - enter(frame, 24 + i * 7)) * 40}px 0`,
            }}
          >
            <span style={{ color: t.side === 'P' ? C.amber : C.suf, fontWeight: 900, marginRight: 28 }}>{t.side === 'P' ? '前綴' : '後綴'}</span>
            {t.label}
          </div>
        ))}
      </div>
      <div style={{ position: 'absolute', left: 766, top: 866, display: 'flex', gap: 22 }}>
        {data.route.shopping.slice(0, 8).map((m, i) => (
          <div key={m.name} style={{ opacity: enter(frame, 50 + i * 3), translate: `0 ${(1 - enter(frame, 50 + i * 3)) * 50}px` }}>
            <Icon src={m.iconPath} size={104} />
          </div>
        ))}
      </div>
    </>
  );
};

export const Hook = Interactive.create({ Component: HookInner, layout: 'absolute-fill', schema: { ...Interactive.backgroundSchema } });
