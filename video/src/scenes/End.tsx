import { Easing, Interactive, interpolate, useCurrentFrame } from 'remotion';
import { data } from '../route';
import { C, enter, Icon } from '../ui';

/** The currencies the route uses, wired into the product name. */
const orbs = data.route.shopping.slice(0, 6);

const EndInner = () => {
  const frame = useCurrentFrame();
  return (
    <>
      <svg style={{ position: 'absolute', inset: 0 }} width={1920} height={1080}>
        {orbs.map((m, i) => {
          const y = 165 + i * 150;
          const p = enter(frame, 8 + i * 2, 22);
          return (
            <path
              key={m.name} d={`M 340 ${y} C 480 ${y}, 480 540, 640 540`} fill="none" stroke={C.wire} strokeWidth={6}
              pathLength={1} strokeDasharray={1} strokeDashoffset={1 - p} opacity={p > 0 ? 1 : 0}
            />
          );
        })}
      </svg>
      {orbs.map((m, i) => (
        <div key={m.name} style={{ position: 'absolute', left: 190, top: 100 + i * 150, opacity: enter(frame, 2 + i * 2) }}>
          <Icon src={m.iconPath} size={130} />
        </div>
      ))}
      <Interactive.Div
        name="Product name"
        style={{
          position: 'absolute', left: 690, top: 330, fontSize: 158, lineHeight: 1.2, fontWeight: 900, color: '#f3f1ec',
          opacity: interpolate(frame, [16, 28], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }),
          translate: interpolate(frame, [16, 38], ['60px 0px', '0px 0px'], {
            extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.bezier(0.16, 1, 0.3, 1),
          }),
        }}
      >
        流亡 2<br />做裝藍圖
      </Interactive.Div>
      <Interactive.Div
        name="Tagline"
        style={{
          position: 'absolute', left: 696, top: 740, fontSize: 70, lineHeight: 1.3, fontWeight: 700, color: '#f5b91e',
          opacity: interpolate(frame, [30, 44], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }),
        }}
      >
        選好詞綴，照圖點。
      </Interactive.Div>
    </>
  );
};

export const End = Interactive.create({ Component: EndInner, layout: 'absolute-fill', schema: { ...Interactive.backgroundSchema } });
