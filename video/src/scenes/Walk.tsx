import { Easing, Interactive, interpolate, useCurrentFrame } from 'remotion';
import { pct, walk, type Slot } from '../route';
import { C, enter, Rich, StepIcons, TONE } from '../ui';

/** Frame at which the camera has arrived at each stop. Sounds in Video.tsx follow these. */
export const ARRIVE = [0, 112, 204, 272, 368, 462];
/** Frame at which the last stop's winning result is picked. */
export const FINISH = 530;
const PAN = 26;

const TILE = { w: 440, h: 470 };
const OUT = { x: TILE.w + 150, w: 1070, h: 122, gap: 20 };
const STRIDE = OUT.x + OUT.w + 180;
const LEFT = 130;
const MID = 560;

const outY = (count: number, i: number) => (i - (count - 1) / 2) * (OUT.h + OUT.gap);

/** Each stop sits level with the result that led to it. */
const stops = walk.reduce<{ x: number; y: number }[]>((all, _, i) => {
  if (i === 0) return [{ x: 0, y: 0 }];
  const prev = walk[i - 1];
  return [...all, { x: i * STRIDE, y: all[i - 1].y + outY(prev.situation.outcomes.length, prev.taken) }];
}, []);

const wire = (x1: number, y1: number, x2: number, y2: number) => {
  const m = (x1 + x2) / 2;
  return `M ${x1} ${y1} C ${m} ${y1}, ${m} ${y2}, ${x2} ${y2}`;
};

const SLOT_INK: Record<string, string> = { hit: C.mod, locked: C.amber, junk: '#c39b78', empty: '#9a9892' };

const Slots: React.FC<{ slots: Slot[] }> = ({ slots }) =>
  slots.map((s, i) => (
    <span key={i} style={{ color: SLOT_INK[s.kind] ?? C.ink, fontWeight: s.kind === 'empty' ? 400 : 700, whiteSpace: 'nowrap' }}>
      {s.label}
      {s.kind === 'locked' && <span style={{ fontSize: 26, border: '2px solid', borderRadius: 8, padding: '0 8px', marginLeft: 10 }}>已鎖</span>}
    </span>
  ));

/** The item in hand, as the app shows it in each situation. */
const ItemBar: React.FC<{ frame: number }> = ({ frame }) => {
  const at = ARRIVE.reduce((cur, f, i) => (frame >= f - PAN / 2 ? i : cur), 0);
  const { board, rarity } = walk[at].situation;
  return (
    <div style={{ position: 'absolute', left: LEFT, right: LEFT, bottom: 52, height: 92, borderRadius: 24, background: C.node, display: 'flex', alignItems: 'center', gap: 34, padding: '0 36px', fontSize: 35 }}>
      <b style={{ fontWeight: 900, whiteSpace: 'nowrap' }}>{['白底', '藍裝', '黃裝'][rarity]}</b>
      <div style={{ display: 'flex', alignItems: 'center', gap: 34, opacity: 0.3 + enter(frame, ARRIVE[at] - PAN / 2, 14) * 0.7 }}>
        <Slots slots={board.prefixes} />
        <span style={{ width: 3, height: 44, background: '#55565a' }} />
        <Slots slots={board.suffixes} />
      </div>
    </div>
  );
};

const StopView: React.FC<{ i: number; frame: number }> = ({ i, frame }) => {
  const { step, situation, taken } = walk[i];
  const { x, y } = stops[i];
  const last = i + 1 === walk.length;
  const n = situation.outcomes.length;
  const start = ARRIVE[i] + (i === 0 ? 14 : -4);
  const leaveAt = last ? Infinity : ARRIVE[i + 1] - PAN;
  const chosen = enter(frame, last ? FINISH : Math.max(start + n * 5 + 12, leaveAt - 26), 12);
  const next = last ? 0 : enter(frame, leaveAt - 8, 22);
  if (frame < ARRIVE[i] - PAN - 10 || (!last && frame > ARRIVE[i + 1] + 6)) return null;

  return (
    <>
      <svg style={{ position: 'absolute', overflow: 'visible', left: 0, top: 0 }} width={1} height={1}>
        {situation.outcomes.map((o, j) => {
          const p = enter(frame, start + j * 5, 14);
          const mine = j === taken;
          return (
            <path
              key={o.id} d={wire(x + TILE.w, y, x + OUT.x, y + outY(n, j))} fill="none" strokeWidth={6} pathLength={1}
              strokeDasharray={1} strokeDashoffset={1 - p} stroke={mine && chosen > 0.5 ? C.ink : C.wire}
              opacity={p === 0 ? 0 : mine ? 1 : 1 - chosen * 0.7}
            />
          );
        })}
        {next > 0 && (
          <path
            d={wire(x + OUT.x + OUT.w, y + outY(n, taken), x + STRIDE, y + outY(n, taken))} fill="none" stroke={C.ink}
            strokeWidth={6} pathLength={1} strokeDasharray={1} strokeDashoffset={1 - next}
          />
        )}
      </svg>
      <div style={{ position: 'absolute', left: x, top: y - TILE.h / 2, width: TILE.w, height: TILE.h, borderRadius: 32, background: C.node, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 22 }}>
        {i === 0 && <span style={{ background: C.amber, color: '#111', fontSize: 34, fontWeight: 900, borderRadius: 14, padding: '4px 20px' }}>從這裡開始</span>}
        <StepIcons icons={step.icons} size={216} />
        <span style={{ fontSize: 68, fontWeight: 900, lineHeight: 1.1 }}>{step.name}</span>
      </div>
      {situation.outcomes.map((o, j) => {
        const p = enter(frame, start + 6 + j * 5, 14);
        const tone = TONE[o.tone];
        const mine = j === taken;
        return (
          <div
            key={o.id}
            style={{
              position: 'absolute', left: x + OUT.x, top: y + outY(n, j) - OUT.h / 2, width: OUT.w, height: OUT.h, borderRadius: 26,
              background: tone.bg, color: tone.ink, display: 'flex', alignItems: 'center', padding: '0 36px', lineHeight: 1.25,
              fontSize: o.label.length > 18 ? 38 : 48, fontWeight: 700, boxShadow: mine ? `0 0 0 ${chosen * 7}px ${C.ink}` : undefined,
              opacity: p * (mine ? 1 : 1 - chosen * 0.7), translate: `${(1 - p) * 50}px 0`,
            }}
          >
            <span style={{ fontSize: 68, fontWeight: 900, width: 260, flex: 'none', fontVariantNumeric: 'tabular-nums' }}>{pct(o.prob)}</span>
            <span style={{ flex: 1 }}><Rich text={o.label} mod={tone.mod} /></span>
            {o.kind === 'goal' && <b style={{ fontWeight: 900, marginLeft: 20, flex: 'none' }}>收工</b>}
            {o.kind === 'restart' && <b style={{ fontWeight: 900, marginLeft: 20, flex: 'none' }}>換底</b>}
          </div>
        );
      })}
    </>
  );
};

const WalkInner = () => {
  const frame = useCurrentFrame();
  const leg = ARRIVE.reduce((cur, f, i) => (i > 0 && frame >= f - PAN ? i : cur), 0);
  const from = stops[Math.max(0, leg - 1)];
  const to = stops[leg];
  const move = leg === 0 ? 1 : interpolate(frame, [ARRIVE[leg] - PAN, ARRIVE[leg]], [0, 1], { extrapolateRight: 'clamp', easing: Easing.bezier(0.65, 0, 0.2, 1) });
  const camX = from.x + (to.x - from.x) * move;
  const camY = from.y + (to.y - from.y) * move;

  return (
    <>
      <div style={{ position: 'absolute', left: 0, top: 0, translate: `${LEFT - camX}px ${MID - camY}px` }}>
        {walk.map((_, i) => <StopView key={i} i={i} frame={frame} />)}
      </div>
      <div style={{ position: 'absolute', left: 0, right: 0, top: 0, height: 218, background: `linear-gradient(${C.bg} 78%, transparent)` }} />
      <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 176, background: `linear-gradient(transparent, ${C.bg} 20%)` }} />
      <Interactive.Div
        name="Headline: odds"
        style={{
          position: 'absolute', left: 130, top: 56, fontSize: 92, lineHeight: 1.2, fontWeight: 900, color: '#f3f1ec',
          opacity: interpolate(frame, [4, 16, 240, 250], [0, 1, 1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }),
        }}
      >
        每一手，機率先講清楚
      </Interactive.Div>
      <Interactive.Div
        name="Headline: next move"
        style={{
          position: 'absolute', left: 130, top: 56, fontSize: 92, lineHeight: 1.2, fontWeight: 900, color: '#f3f1ec',
          opacity: interpolate(frame, [252, 264], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }),
        }}
      >
        沒中，也知道接著點什麼
      </Interactive.Div>
      <ItemBar frame={frame} />
    </>
  );
};

export const Walk = Interactive.create({ Component: WalkInner, layout: 'absolute-fill', schema: { ...Interactive.backgroundSchema } });
