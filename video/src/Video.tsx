import { Audio } from '@remotion/media';
import { linearTiming, TransitionSeries } from '@remotion/transitions';
import { slide } from '@remotion/transitions/slide';
import { AbsoluteFill, Easing, interpolate, staticFile, useVideoConfig } from 'remotion';
import { End } from './scenes/End';
import { FullMap } from './scenes/FullMap';
import { Hook } from './scenes/Hook';
import { Pick } from './scenes/Pick';
import { Shopping } from './scenes/Shopping';
import { Solve } from './scenes/Solve';
import { ARRIVE, FINISH, Walk } from './scenes/Walk';

const CUT = 18;
/** Scenes slide sideways so the cuts feel like panning across one big map. */
const pan = {
  presentation: slide({ direction: 'from-right' }),
  timing: linearTiming({ durationInFrames: CUT, easing: Easing.bezier(0.65, 0, 0.2, 1) }),
};

/** Scene starts on the main timeline (earlier durations minus one CUT each); sounds hang off these. */
const PICK = 120 - CUT;
const SOLVE = PICK + 170 - CUT;
const WALK = SOLVE + 135 - CUT;
const MAP = WALK + 580 - CUT;
const SHOP = MAP + 125 - CUT;
const END = SHOP + 165 - CUT;

export const ProductVideo: React.FC = () => {
  const { durationInFrames } = useVideoConfig();
  return (
    <AbsoluteFill style={{ backgroundColor: '#1d1e20', color: '#f3f1ec', fontFamily: "'Noto Sans TC'" }}>
      <TransitionSeries>
        <TransitionSeries.Sequence name="1 Question" durationInFrames={120}><Hook /></TransitionSeries.Sequence>
        <TransitionSeries.Transition {...pan} />
        <TransitionSeries.Sequence name="2 Pick" durationInFrames={170}><Pick /></TransitionSeries.Sequence>
        <TransitionSeries.Transition {...pan} />
        <TransitionSeries.Sequence name="3 Solve" durationInFrames={135}><Solve /></TransitionSeries.Sequence>
        <TransitionSeries.Transition {...pan} />
        <TransitionSeries.Sequence name="4 Walk the route" durationInFrames={580}><Walk /></TransitionSeries.Sequence>
        <TransitionSeries.Transition {...pan} />
        <TransitionSeries.Sequence name="5 Whole map" durationInFrames={125}><FullMap /></TransitionSeries.Sequence>
        <TransitionSeries.Transition {...pan} />
        <TransitionSeries.Sequence name="6 Shopping list" durationInFrames={165}><Shopping /></TransitionSeries.Sequence>
        <TransitionSeries.Transition {...pan} />
        <TransitionSeries.Sequence name="7 End card" durationInFrames={130}><End /></TransitionSeries.Sequence>
      </TransitionSeries>

      <Audio
        name="Music"
        src={staticFile('music.wav')}
        volume={(f) => interpolate(f, [0, 30, durationInFrames - 60, durationInFrames - 1], [0, 0.5, 0.5, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })}
      />
      {[PICK, SOLVE, WALK, MAP, SHOP, END].map((f) => (
        <Audio key={f} name="Cut" src={staticFile('sfx/whoosh.wav')} from={f + 4} volume={0.25} />
      ))}
      <Audio name="Pick the bow" src={staticFile('sfx/mouse-click.wav')} from={PICK + 48} volume={0.6} />
      {ARRIVE.slice(1).map((f) => (
        <Audio key={f} name="Next step" src={staticFile('sfx/switch.wav')} from={WALK + f - 30} volume={0.3} />
      ))}
      <Audio name="Finished" src={staticFile('sfx/ding.wav')} from={WALK + FINISH} volume={0.35} />
    </AbsoluteFill>
  );
};
