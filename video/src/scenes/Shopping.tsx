import { Interactive, interpolate, useCurrentFrame } from 'remotion';
import { data, times } from '../route';
import { C, enter, Icon } from '../ui';

const items = data.route.shopping.filter((m) => m.count >= 1);

const ShoppingInner = () => {
  const frame = useCurrentFrame();
  return (
    <>
      <Interactive.Div
        name="Headline"
        style={{
          position: 'absolute', left: 130, top: 84, fontSize: 112, lineHeight: 1.2, fontWeight: 900, color: '#f3f1ec',
          opacity: interpolate(frame, [4, 16], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }),
        }}
      >
        開工前，先備好料
      </Interactive.Div>
      <div style={{ position: 'absolute', left: 130, top: 278, width: 1660, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '18px 30px' }}>
        {items.map((m, i) => {
          const p = enter(frame, 12 + i * 5);
          return (
            <div
              key={m.name}
              style={{
                height: 142, borderRadius: 26, background: C.node, display: 'flex', alignItems: 'center', gap: 30, padding: '0 40px 0 26px',
                fontSize: 50, fontWeight: 700, opacity: p, translate: `0 ${(1 - p) * 50}px`,
              }}
            >
              <Icon src={m.iconPath} size={112} />
              {m.name}
              <b style={{ marginLeft: 'auto', fontSize: 76, fontWeight: 900, color: C.amber }}>{times(m.count)}</b>
            </div>
          );
        })}
      </div>
      <Interactive.Div
        name="Disclaimer"
        style={{
          position: 'absolute', left: 130, top: 942, fontSize: 36, lineHeight: 1.4, fontWeight: 400, color: '#b8b5ae',
          opacity: interpolate(frame, [56, 70], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }),
        }}
      >
        平均用量。機率用社群估算的權重計算，不是官方數字；只求手數最少，沒算通貨價格。
      </Interactive.Div>
    </>
  );
};

export const Shopping = Interactive.create({ Component: ShoppingInner, layout: 'absolute-fill', schema: { ...Interactive.backgroundSchema } });
