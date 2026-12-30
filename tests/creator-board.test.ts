import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { listAllMaterials } from '../src/rules/mechanicsRegistry';
import { emptyBoard, newPart, PART_TYPES, parseBoard, type Board } from '../src/creator/board';
import { WORDS } from '../src/i18n';
import { modNames, searchNames } from '../src/creator/modNames';

describe('board files', () => {
  const nodes = PART_TYPES.map((t, i) => ({ id: t, x: i, y: i * -10 - 1, part: newPart(t, WORDS.zh.m.creator.fresh) }));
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

const data = JSON.parse(readFileSync('public/data/poe2-weapons.json', 'utf8'));

it('offers every material in the game data once, not only those a route can use', () => {
  const names = listAllMaterials(data).map((x) => x.name);
  expect(new Set(names).size).toBe(names.length);
  expect(names).toEqual(expect.arrayContaining(['Divine Orb', 'Vaal Orb', 'Orb of Alchemy', 'Flesh Catalyst', 'Diluted Liquid Ire', 'Runic Alloy']));
  expect(names).not.toContain('Orb of Scouring');
  expect([...names].sort()).toEqual([...Object.values(data.currencies).flat(), ...data.runes].map((x) => x.name).sort());
});

describe('completing a modifier', () => {
  const { mods } = data;
  const all = modNames(mods, 'zh');
  const search = (q: string) => searchNames(all, q).map((x) => x.name);
  it('lists each name once per side', () => expect(new Set(all.map((x) => x.side + x.name)).size).toBe(all.length));
  it('has the modifiers only essences add', () => expect(search('承受的擊中物理傷害視為混沌傷害')[0]).toBe('承受的擊中物理傷害視為混沌傷害 %'));
  it('puts the exact words first', () => expect(search('攻擊速度')[0]).toBe('攻擊速度 %'));
  it('finds words in another order', () => expect(search('附加攻擊')).toContain('攻擊附加火焰傷害'));
  it('finds English words in any order, but not mere letters', () => {
    const names = searchNames(modNames(mods, 'en'), 'speed attack').map((x) => x.name);
    expect(names).toContain('#% increased Attack Speed');
    expect(names.every((n) => /attack/i.test(n) && /speed/i.test(n))).toBe(true);
  });
  it('finds nothing for nonsense', () => expect(search('不存在的詞綴')).toEqual([]));
  it('offers everything before anything is typed', () => expect(search('')).toHaveLength(all.length));
});
