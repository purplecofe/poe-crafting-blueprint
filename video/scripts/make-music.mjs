/** Synthesizes the soft background bed, so the video has no licensed music. Run: node scripts/make-music.mjs */
import fs from 'node:fs';

const RATE = 44100;
const SECONDS = 46;
const BAR = 3.2;
const n = RATE * SECONDS;
const left = new Float32Array(n);
const right = new Float32Array(n);
const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);

// Dm9, Bbmaj7, Fmaj7, C6
const CHORDS = [[38, 53, 57, 60, 64], [34, 50, 53, 57, 62], [41, 52, 57, 60, 65], [36, 52, 55, 57, 64]];

function add(start, length, freq, gain, pan, env, harmonics) {
  const from = Math.floor(start * RATE);
  const count = Math.min(Math.floor(length * RATE), n - from);
  for (let i = 0; i < count; i++) {
    const t = i / RATE;
    let s = 0;
    for (const [mult, amp] of harmonics) s += amp * Math.sin(2 * Math.PI * freq * mult * t);
    const v = s * gain * env(t, length);
    left[from + i] += v * (1 - pan);
    right[from + i] += v * pan;
  }
}

const swell = (t, len) => Math.min(1, t / 0.9) * Math.min(1, Math.max(0, (len - t) / 1.2));
const pluck = (t) => Math.min(1, t / 0.006) * Math.exp(-t * 4.2);

for (let bar = 0; bar * BAR < SECONDS; bar++) {
  const chord = CHORDS[bar % 4];
  chord.forEach((note, i) => {
    const pan = 0.3 + 0.1 * i;
    for (const detune of [0.998, 1.002]) {
      add(bar * BAR, BAR + 1.1, hz(note) * detune, i === 0 ? 0.075 : 0.028, pan, swell, [[1, 1], [2, 0.22], [3, 0.07]]);
    }
  });
  if (bar < 1) continue;
  [1, 3, 2, 4, 3, 2, 4, 1].forEach((k, i) => {
    const at = bar * BAR + (i * BAR) / 8;
    const pan = i % 2 ? 0.68 : 0.32;
    add(at, 1.4, hz(chord[k] + 12), 0.05, pan, pluck, [[1, 1], [2, 0.35], [4, 0.08]]);
    add(at + 0.3, 1.2, hz(chord[k] + 12), 0.016, 1 - pan, pluck, [[1, 1], [2, 0.2]]);
  });
}

let peak = 0;
for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
const pcm = Buffer.alloc(44 + n * 4);
pcm.write('RIFF', 0);
pcm.writeUInt32LE(36 + n * 4, 4);
pcm.write('WAVEfmt ', 8);
pcm.writeUInt32LE(16, 16);
pcm.writeUInt16LE(1, 20);
pcm.writeUInt16LE(2, 22);
pcm.writeUInt32LE(RATE, 24);
pcm.writeUInt32LE(RATE * 4, 28);
pcm.writeUInt16LE(4, 32);
pcm.writeUInt16LE(16, 34);
pcm.write('data', 36);
pcm.writeUInt32LE(n * 4, 40);
for (let i = 0; i < n; i++) {
  pcm.writeInt16LE(Math.round((left[i] / peak) * 0.8 * 32767), 44 + i * 4);
  pcm.writeInt16LE(Math.round((right[i] / peak) * 0.8 * 32767), 46 + i * 4);
}
fs.writeFileSync(new URL('../public/music.wav', import.meta.url), pcm);
