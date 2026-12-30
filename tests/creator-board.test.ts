import { describe, expect, it } from 'vitest';
import { WORDS } from '../src/i18n';
import { extractRouteMap, MATERIALS } from '../src/solver/routeMap';
import { emptyBoard, newPart, PART_TYPES, parseBoard, type Board, type Part } from '../prototypes/creator-mode/board';
import { boardFromRoute } from '../prototypes/creator-mode/fromRoute';
import { RARE_GOALS, SHIFTED_LIMIT_GOALS, solveGoal, TEST_GOALS, TIMELOST_RUBY, TIMELOST_RUBY_TARGETS } from './fixtures';

const routes = [
  { title: 'bow', goal: TEST_GOALS[0] },
  { title: 'ruby', goal: { id: 'ruby', title: '', description: '', baseId: TIMELOST_RUBY, ilvl: 82, targets: TIMELOST_RUBY_TARGETS } },
].map(({ title, goal }) => {
  const { graph, sol } = solveGoal(goal);
  return { title, route: extractRouteMap(graph, sol), name: (i: number) => goal.targets[i].label };
});
const partOf = <T extends Part['type']>(b: Board, id: string, type: T) => {
  const p = b.nodes.find((n) => n.id === id)?.part;
  if (p?.type !== type) throw new Error(`${id} is not a ${type}`);
  return p as Extract<Part, { type: T }>;
};

describe('copying a route to the board', () => {
  for (const { title, route, name } of routes) for (const locale of ['zh', 'en'] as const) {
    it(`${title} (${locale}): every situation, chance and connection is there`, () => {
      const words = WORDS[locale];
      const { board, left } = boardFromRoute(route, words, name, title, Infinity);
      expect(left).toBe(0);
      const to = (id: string, jump: boolean) => board.edges.filter((e) => e.from === id && e.jump === jump).map((e) => e.to);
      const situations = route.steps.flatMap((s) => s.situations);
      // Walk both side by side: the board lists items in the route's order.
      const items = board.nodes.filter((n) => n.part.type === 'item');
      expect(items).toHaveLength(situations.length);
      const itemOf = new Map(situations.map((s, i) => [s.id, items[i].id]));
      for (const s of situations) {
        const id = itemOf.get(s.id)!;
        const item = partOf(board, id, 'item');
        expect(item.rarity).toBe(s.rarity);
        expect([...item.prefixes, ...item.suffixes]).toEqual([...s.board.prefixes, ...s.board.suffixes].map((x) => ({ kind: x.kind, text: words.m.slot(x, name, (id) => id) })));
        const [use, ...others] = to(id, false);
        expect(others).toEqual([]);
        expect(partOf(board, use, 'currency').materials).toEqual(s.materials.map((x) => x.name));
        const outs = to(use, false);
        expect(outs.map((o) => partOf(board, o, 'outcome').chance)).toEqual(s.outcomes.map((o) => Math.min(1, o.prob)));
        expect(outs.map((o) => partOf(board, o, 'outcome').text)).toEqual(s.outcomes.map((o) => words.m.outcome(o.text, name)));
        s.outcomes.forEach((o, i) => {
          const target = { goal: null, repeat: s.id, restart: route.restartSituationId, next: o.nextSituationId }[o.kind];
          expect(to(outs[i], true)).toEqual(target === null ? [] : [itemOf.get(target)]);
        });
      }
      expect(parseBoard(JSON.stringify(board))).toEqual(board);
    });
  }

  it('says how much it left out, keeps the start, and has no loose wires', () => {
    const { route, name } = routes[0];
    const { board, left } = boardFromRoute(route, WORDS.zh, name, '', 10);
    expect(board.nodes.filter((n) => n.part.type === 'item')).toHaveLength(10);
    expect(left).toBe(route.steps.flatMap((s) => s.situations).length - 10);
    expect(board.nodes.some((n) => n.part.type === 'item' && n.part.rarity === 0)).toBe(true);
    expect(parseBoard(JSON.stringify(board))).toEqual(board);
  });

  it('every kind of route can be opened again', () => {
    for (const goal of [...TEST_GOALS, ...SHIFTED_LIMIT_GOALS, ...RARE_GOALS.map((g) => g.goal)]) {
      const { graph, sol } = solveGoal(goal);
      const { board } = boardFromRoute(extractRouteMap(graph, sol), WORDS.zh, (i) => goal.targets[i].label, '', 300);
      expect(parseBoard(JSON.stringify(board)), goal.id).toEqual(board);
    }
  });

  it('takes a chance that rounding pushed above 1', () => {
    const { route, name } = routes[1];
    const above: typeof route = { ...route, steps: route.steps.map((st) => ({ ...st, situations: st.situations.map((s) => ({ ...s, outcomes: s.outcomes.map((o) => ({ ...o, prob: 1.0000000000000002 })) })) })) };
    const { board } = boardFromRoute(above, WORDS.zh, name, '', 5);
    expect(parseBoard(JSON.stringify(board))).toEqual(board);
  });

  it('knows every material a route uses', () => {
    const names = MATERIALS.map((x) => x.name);
    expect(new Set(names).size).toBe(names.length);
    for (const { route } of routes) for (const x of route.shopping) expect(names).toContain(x.name);
  });
});

describe('board files', () => {
  const nodes = PART_TYPES.map((t, i) => ({ id: t, x: i, y: i * -10 - 1, part: newPart(t) }));
  const good: Board = { ...emptyBoard('b'), nodes, edges: [{ id: 'e', from: 'step', to: 'item', label: 'l', jump: false }] };
  const outcome = nodes.find((n) => n.id === 'outcome')!;

  it('come back unchanged, with every kind of part', () => expect(parseBoard(JSON.stringify(good))).toEqual(good));
  it('drop fields that do not belong', () =>
    expect(parseBoard(JSON.stringify({ ...good, extra: 1, nodes: nodes.map((n) => ({ ...n, className: 'x' })) }))).toEqual(good));
  it.each<[string, unknown]>([
    ['not a board', 5],
    ['the first prototype', { ...good, v: 1 }],
    ['no nodes', { ...good, nodes: undefined }],
    ['an unknown part', { ...good, nodes: [{ id: 'a', x: 0, y: 0, part: { type: 'script' } }] }],
    ['a wire to nowhere', { ...good, edges: [{ ...good.edges[0], to: 'gone' }] }],
    ['two parts with one id', { ...good, nodes: [...nodes, nodes[0]] }],
    ['two wires with one id', { ...good, edges: [good.edges[0], good.edges[0]] }],
    ['a place that is no number', { ...good, nodes: [{ ...nodes[0], x: null }], edges: [] }],
    ['a chance above 1', { ...good, nodes: [{ ...outcome, part: { ...outcome.part, chance: 2 } }], edges: [] }],
    ['a text that is no text', { ...good, title: {} }],
  ])('are refused whole: %s', (_, raw) => expect(parseBoard(JSON.stringify(raw))).toBeNull());
  it('are refused when cut off', () => expect(parseBoard(JSON.stringify(good).slice(0, -5))).toBeNull());
});
