import { Easing, Interactive, interpolate, useCurrentFrame } from 'remotion';
import { data } from '../route';
import { C, enter, Icon } from '../ui';

const PICKED_AT = 52;
/** The dataset lists the 18 weapon classes first. */
const WEAPONS = data.classes.slice(0, 18);

const PickInner = () => {
  const frame = useCurrentFrame();
  const leave = enter(frame, PICKED_AT + 14, 22);
  return (
    <>
      <Interactive.Div
        name="Headline"
        style={{
          position: 'absolute', left: 130, top: 84, fontSize: 112, lineHeight: 1.2, fontWeight: 900, color: '#f3f1ec',
          opacity: interpolate(frame, [4, 16], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }),
          translate: interpolate(frame, [4, 24], ['0px 30px', '0px 0px'], {
            extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.bezier(0.16, 1, 0.3, 1),
          }),
        }}
      >
        選武器，挑詞綴
      </Interactive.Div>

      <div style={{ position: 'absolute', left: 130, top: 290, width: 1660, display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 18 }}>
        {WEAPONS.map((c, i) => {
          const mine = c.id === data.base.itemClass;
          const press = mine
            ? interpolate(frame, [PICKED_AT - 4, PICKED_AT, PICKED_AT + 8], [1, 0.93, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })
            : 1;
          const p = enter(frame, 8 + i * 1.5);
          return (
            <div
              key={c.id}
              style={{
                height: 218, borderRadius: 22, textAlign: 'center', fontSize: 36, fontWeight: 700, paddingTop: 14,
                background: mine && frame >= PICKED_AT ? '#143f5c' : C.node,
                opacity: p * (1 - leave), scale: press, translate: `${-leave * 260}px ${(1 - p) * 40}px`,
              }}
            >
              <Icon src={c.icon} size={134} style={{ display: 'block', margin: '0 auto 2px', filter: 'brightness(1.35)' }} />
              {c.name}
            </div>
          );
        })}
      </div>

      <div
        style={{
          position: 'absolute', left: 130, top: 290, width: 560, height: 680, borderRadius: 32, background: C.node,
          display: 'grid', placeItems: 'center', opacity: leave, translate: `${(1 - leave) * 200}px 0`,
        }}
      >
        <Icon src={data.base.icon} size={500} style={{ filter: 'brightness(1.35)', marginBottom: 80 }} />
        <div style={{ position: 'absolute', bottom: 26, fontSize: 58, fontWeight: 900 }}>{data.base.name}</div>
      </div>
      {data.targets.map((t, i) => {
        const p = enter(frame, PICKED_AT + 32 + i * 16, 18);
        const y = 290 + i * 236;
        return (
          <div key={t.label}>
            <svg style={{ position: 'absolute', left: 0, top: 0 }} width={1920} height={1080}>
              <path
                d={`M 690 630 C 770 630, 770 ${y + 104}, 850 ${y + 104}`}
                fill="none" stroke={C.wire} strokeWidth={6} pathLength={1} strokeDasharray={1} strokeDashoffset={1 - p}
                opacity={p > 0 ? 1 : 0}
              />
            </svg>
            <div
              style={{
                position: 'absolute', left: 850, top: y, width: 940, height: 208, borderRadius: 28, background: '#0c2c40',
                padding: '0 52px', display: 'flex', alignItems: 'center', gap: 44, fontSize: 68, fontWeight: 900,
                opacity: p, translate: `${(1 - p) * 70}px 0`,
              }}
            >
              <span style={{ color: t.side === 'P' ? C.amber : C.suf, fontSize: 50 }}>{t.side === 'P' ? '前綴' : '後綴'}</span>
              {t.label}
            </div>
          </div>
        );
      })}
    </>
  );
};

export const Pick = Interactive.create({ Component: PickInner, layout: 'absolute-fill', schema: { ...Interactive.backgroundSchema } });
