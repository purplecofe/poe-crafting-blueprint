import type { Words } from '../../src/i18n';
import type { ModName, TargetName } from '../../src/i18n/zh';
import type { RouteMap, RouteSituation, RouteSlot } from '../../src/solver/routeMap';
import { times } from '../../src/ui/nodes';
import type { Board, BoardEdge, BoardNode, Part } from './board';

/** Card widths, the same as in `creator.css`. */
const W = { step: 224, item: 250, currency: 270, outcome: 420 };
const X = { step: 0, item: 300, currency: 620, outcome: 960 };
const PAD = 40;
const HEAD = 50;

/** Lines `text` takes in `width` px. Chinese characters are as wide as the font size, others about 0.6 of it. */
const lines = (text: string, width: number, size: number) =>
  text ? Math.ceil([...text].reduce((w, c) => w + (c > '\u2e80' ? 1 : 0.6), 0) / Math.floor(width / size)) : 0;
/** On the generous side: the cards are placed before a browser has measured them. */
function heightOf(p: Part, icons = 0): number {
  switch (p.type) {
    case 'step': return 210 + lines(p.title, 190, 21) * 29 + lines(p.text, 190, 14) * 21 + 30;
    case 'item': return 26 + (p.rarity ? 24 : 28) + [...p.prefixes, ...p.suffixes].reduce((h, l) => h + lines(l.text + (l.kind.startsWith('locked') ? '已鎖鎖' : ''), 210, 17) * 28, 13) + (p.hint ? 8 + lines(p.hint, 210, 14) * 21 : 0);
    case 'currency': return 26 + lines(p.text, 230, 17) * 26;
    case 'outcome': return 26 + Math.max(27, lines(p.text, 384 - 102 - icons * 54, 17) * 26 + (lines(p.note, 228, 14) + lines(p.next, 228, 14)) * 21);
    default: return 0;
  }
}

/**
 * Copies a solved route onto a board. From then on it is ordinary parts: nothing leads back to the solver.
 * Takes the `limit` situations met most often, and says how many it left out.
 */
export function boardFromRoute(route: RouteMap, { m, nameOf }: Pick<Words, 'm' | 'nameOf'>, name: TargetName, title: string, limit: number, modName: ModName = (id) => id, formatRemaining?: (v: number) => string): { board: Board; left: number } {
  const all = route.steps.flatMap((s) => s.situations);
  const kept = new Set<RouteSituation>([...all].sort((a, b) => Number(b.id === route.startSituationId) - Number(a.id === route.startSituationId) || b.visits - a.visits).slice(0, limit));
  const itemOf = new Map([...kept].map((s, i) => [s.id, `item${i}`]));
  const nodes: BoardNode[] = [];
  const edges: BoardEdge[] = [];
  const put = (id: string, x: number, y: number, part: Part) => (nodes.push({ id, x: Math.round(x), y: Math.round(y), part }), id);
  const wire = (from: string, to: string, jump = false) => edges.push({ id: `${from}>${to}`, from, to, label: '', jump });
  const slots = (xs: readonly RouteSlot[]) => xs.map((x) => ({ kind: x.kind, text: m.slot(x, name, modName) }));

  let top = 0;
  route.steps.forEach((step, stepIndex) => {
    const situations = step.situations.filter((s) => kept.has(s));
    if (situations.length === 0) return;
    const [stepTitle, why] = m.steps[step.id];
    // Frames come first so that they lie under their cards.
    const frame = nodes.length;
    const tile: Part = { type: 'step', title: stepTitle, text: why, foot: m.usedTimes(times(step.uses, m)), materials: step.situations[0].materials.map((x) => x.name) };
    const stepId = put(`step${stepIndex}`, X.step, top, tile);
    let y = top;
    for (const s of situations) {
      const id = itemOf.get(s.id)!;
      const item: Part = { type: 'item', rarity: s.rarity, prefixes: slots(s.board.prefixes), suffixes: slots(s.board.suffixes), hint: s.hint ? m.lowJunk(s.hint) : '' };
      // The materials show themselves; the text is only for what they cannot say.
      const use: Part = { type: 'currency', materials: s.materials.map((x) => x.name), text: s.materials.length === 0 ? m.useNewMagicBase : s.stepId === 'ESSENCE_REGAL' ? m.essenceCaveat : '' };
      const useHeight = 26 + (s.materials.length > 0 ? lines(m.use(s.materials.map(nameOf)), 230, 17) * 26 + lines(use.text, 230, 14) * 21 : lines(use.text, 230, 17) * 26);
      const outcomes = s.outcomes.map((o) => {
        const next = o.kind === 'next' ? route.steps.find((x) => x.id === o.nextStepId) : undefined;
        const go = {
          goal: m.done,
          restart: route.baseRarity === 1 ? m.nextMagicBase : m.nextBase,
          repeat: m.again,
          next: next
            ? formatRemaining
              ? m.thenCost(m.steps[next.id][0], formatRemaining(o.remaining))
              : m.then(m.steps[next.id][0], times(o.remaining, m))
            : '',
        }[o.kind];
        const to = { goal: null, restart: route.restartSituationId, repeat: s.id, next: o.nextSituationId }[o.kind];
        const note = [o.desecrated && m.desecratedLeft[o.desecrated], o.note && m.lowJunk(o.note), o.removed && m.removedOwn(o.removed.map(modName))].filter(Boolean).join('；');
        return { part: { type: 'outcome', tone: o.tone, chance: Math.min(1, o.prob), text: m.outcome(o.text, name), note, next: go } satisfies Part, to: to === null ? undefined : itemOf.get(to) };
      });
      const stack = outcomes.reduce((h, o) => h + heightOf(o.part) + 10, -10);
      const height = Math.max(stack, heightOf(item), useHeight);
      put(id, X.item, y + (height - heightOf(item)) / 2, item);
      const useId = put(`use-${id}`, X.currency, y + (height - useHeight) / 2, use);
      wire(stepId, id);
      wire(id, useId);
      let at = y + (height - stack) / 2;
      outcomes.forEach((o, i) => {
        const outcomeId = put(`out${i}-${id}`, X.outcome, at, o.part);
        at += heightOf(o.part) + 10;
        wire(useId, outcomeId);
        if (o.to) wire(outcomeId, o.to, true);
      });
      y += height + 30;
    }
    const bottom = Math.max(y - 30, top + heightOf(tile));
    nodes.splice(frame, 0, { id: `frame${stepIndex}`, x: -PAD, y: Math.round(top - HEAD), part: { type: 'frame', title: stepTitle, w: X.outcome + W.outcome + 2 * PAD, h: Math.round(bottom - top + HEAD + PAD) } });
    top = bottom + HEAD + 2 * PAD;
  });
  return { board: { v: 2, title, nodes, edges }, left: all.length - kept.size };
}
