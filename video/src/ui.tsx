import { loadFont } from '@remotion/fonts';
import { Fragment } from 'react';
import { Easing, Img, interpolate, staticFile } from 'remotion';
import type { Tone } from './route';

loadFont({ family: 'Noto Sans TC', url: staticFile('fonts/NotoSansTC.ttf'), weight: '100 900' });

/** Colors come from the app: src/styles/app.css. */
export const C = {
  bg: '#1d1e20', ink: '#f3f1ec', node: '#050505', wire: '#77797d', amber: '#f5b91e', mod: '#63c4f2', suf: '#bd90ff', mute: '#b8b5ae',
};
export const TONE: Record<Tone, { bg: string; ink: string; mod: string }> = {
  good: { bg: '#1c7a49', ink: '#fff', mod: '#d6f1ff' },
  neutral: { bg: '#e6e4de', ink: '#111', mod: '#0b5f8f' },
  loss: { bg: '#a9560a', ink: '#fff', mod: '#d6f1ff' },
  brick: { bg: '#b4251d', ink: '#fff', mod: '#d6f1ff' },
};

/** 0 to 1 starting at `at`, with a quick settle. */
export const enter = (frame: number, at: number, length = 16) =>
  interpolate(frame, [at, at + length], [0, 1], {
    extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.bezier(0.16, 1, 0.3, 1),
  });

export const Icon: React.FC<{ src: string; size: number; style?: React.CSSProperties }> = ({ src, size, style }) => (
  <Img src={staticFile(src)} style={{ width: size, height: size, objectFit: 'contain', filter: 'drop-shadow(0 8px 12px #000)', ...style }} />
);

/** Two-icon steps (omen + orb) overlap the way they do in the app. */
export const StepIcons: React.FC<{ icons: string[]; size: number }> = ({ icons, size }) => {
  const two = icons.slice(-2);
  if (two.length === 1) return <Icon src={two[0]} size={size} />;
  return (
    <div style={{ position: 'relative', width: size * 1.3, height: size }}>
      <Icon src={two[0]} size={size * 0.75} style={{ position: 'absolute', left: 0, top: 0 }} />
      <Icon src={two[1]} size={size * 0.75} style={{ position: 'absolute', right: 0, bottom: 0 }} />
    </div>
  );
};

/** Route text marks modifiers as {modifier}. */
export const Rich: React.FC<{ text: string; mod: string }> = ({ text, mod }) =>
  text.split(/(\{[^}]+\})/).map((s, i) =>
    s[0] === '{' ? <b key={i} style={{ color: mod }}>{s.slice(1, -1)}</b> : <Fragment key={i}>{s}</Fragment>,
  );
