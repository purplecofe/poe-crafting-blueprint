import raw from './data/route.json';

export type Tone = 'good' | 'loss' | 'neutral' | 'brick';
export type Slot = { kind: string; label: string };
export type Outcome = {
  id: string; tone: Tone; kind: string; prob: number; label: string; nextSituationId: string | null;
};
export type Situation = {
  id: string; rarity: number; board: { prefixes: Slot[]; suffixes: Slot[] }; outcomes: Outcome[];
};
export type Step = { id: string; name: string; icons: string[]; uses: number; situations: Situation[] };

export const data = raw as unknown as {
  base: { name: string; icon: string; itemClass: string };
  classes: { id: string; name: string; icon: string }[];
  targets: { side: 'P' | 'S'; label: string }[];
  states: number;
  route: { steps: Step[]; shopping: { name: string; iconPath: string; count: number }[]; bases: number; expectedSteps: number };
};

/** Same rounding as the app's UI. */
export const times = (v: number) => (v >= 1000 ? Math.round(v).toLocaleString() : v >= 10 ? v.toFixed(0) : v.toFixed(1));
export const pct = (p: number) => (p >= 0.9995 ? '100%' : `${(p * 100).toFixed(1)}%`);

/** The walk the video follows: which result to take at each stop, matched against real outcomes. */
const TAKE = ['沒用的後綴', '物理傷害 %', '攻擊速度', '沒用的前綴', '{物理傷害 %}', '{附加物理傷害}'];

export type Stop = { step: Step; situation: Situation; taken: number };

export const walk: Stop[] = (() => {
  const stops: Stop[] = [];
  let id: string | null = data.route.steps[0].situations[0].id;
  for (const text of TAKE) {
    const step = data.route.steps.find((s) => s.situations.some((q) => q.id === id));
    const situation = step?.situations.find((q) => q.id === id);
    const taken = situation ? situation.outcomes.findIndex((o) => o.label.includes(text)) : -1;
    if (!step || !situation || taken < 0) throw new Error(`Route no longer contains "${text}"; update TAKE in route.ts`);
    stops.push({ step, situation, taken });
    id = situation.outcomes[taken].nextSituationId;
  }
  return stops;
})();
