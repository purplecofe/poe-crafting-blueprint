import fs from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { onRequestGet } from '../functions/api/prices';
import { parseWeaponDataset } from '../src/data/loader';
import {
  fetchNinjaSnapshot,
  formatPrice,
  fromExalted,
  isPriceSnapshot,
  parseNinjaOverview,
  POE_NINJA_CATEGORIES,
  toExalted,
  toExaltedPriceBook,
} from '../src/data/prices';
import { listPriceableMaterials } from '../src/rules/mechanicsRegistry';

const dataset = parseWeaponDataset(JSON.parse(fs.readFileSync('public/data/poe2-weapons.json', 'utf8')));

describe('pricing domain and poe.ninja boundary', () => {
  it('lists all 131 canonical consumable materials including Warping Runes without duplicates', () => {
    const list = listPriceableMaterials(dataset.runes);
    expect(list).toHaveLength(131);
    expect(new Set(list.map((x) => x.name)).size).toBe(131);
    expect(list.filter((x) => x.group === 'runes')).toHaveLength(dataset.runes.length);
  });

  it('parses poe.ninja overview payloads and ignores non-positive or unlinked items', () => {
    const parsed = parseNinjaOverview({
      core: { primary: 'divine', rates: { exalted: 350, chaos: 18 } },
      items: [
        { id: 'exalt', name: 'Exalted Orb' },
        { id: 'zero', name: 'Zero Orb' },
        { id: 'orphan', name: 'Orphan Orb' },
      ],
      lines: [
        { id: 'exalt', primaryValue: 0.00285 },
        { id: 'zero', primaryValue: 0 },
      ],
    });
    expect(parsed.rates).toEqual({ exalted: 350, chaos: 18 });
    expect(parsed.pricesDiv).toEqual({ 'Exalted Orb': 0.00285 });
  });

  it('converts Divine snapshot to Exalted and derives Exalted/Divine/Chaos display values', () => {
    const snap = {
      league: 'Test League',
      updatedAt: '2026-12-29T00:00:00.000Z',
      rates: { exalted: 400, chaos: 20 },
      pricesDiv: { 'Chaos Orb': 0.05, 'Fracturing Orb': 2 },
    };
    const book = toExaltedPriceBook(snap);
    expect(book['Exalted Orb']).toBe(1);
    expect(book['Divine Orb']).toBe(400);
    expect(book['Chaos Orb']).toBe(20);
    expect(book['Fracturing Orb']).toBe(800);

    expect(fromExalted(400, 'exalted', snap.rates)).toBe(400);
    expect(fromExalted(400, 'divine', snap.rates)).toBe(1);
    expect(fromExalted(400, 'chaos', snap.rates)).toBe(20);

    expect(toExalted(0, 'divine', snap.rates)).toBe(0);
    expect(toExalted(10, 'exalted', snap.rates)).toBe(10);
    expect(toExalted(1.5, 'divine', snap.rates)).toBe(600);
    expect(toExalted(15, 'chaos', snap.rates)).toBe(300);
    for (const unit of ['exalted', 'divine', 'chaos'] as const) {
      expect(fromExalted(toExalted(2.5, unit, snap.rates), unit, snap.rates)).toBeCloseTo(2.5);
    }
  });

  it('formats small Divine/Chaos values without rounding them to 0.00', () => {
    const fmt = new Intl.NumberFormat('en');
    expect(formatPrice(0, fmt)).toBe('0');
    expect(formatPrice(0.0025, fmt)).toBe('0.0025');
    expect(formatPrice(0.0456, fmt)).toBe('0.046');
    expect(formatPrice(3.189, fmt)).toBe('3.19');
    expect(formatPrice(42.67, fmt)).toBe('42.7');
    expect(formatPrice(1254.6, fmt)).toBe('1,255');
  });

  it('fetches index-state and all 6 exchange categories via the Pages Function handler', async () => {
    const calls: string[] = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.includes('index-state')) {
        return Response.json({ economyLeagues: [{ name: 'TestLeague', indexed: true }] });
      }
      return Response.json({
        core: { primary: 'divine', rates: { exalted: 360, chaos: 18 } },
        items: [{ id: 'a', name: 'Exalted Orb' }],
        lines: [{ id: 'a', primaryValue: 1 / 360 }],
      });
    }) as unknown as typeof fetch;

    const snap = await fetchNinjaSnapshot(mockFetch);
    expect(isPriceSnapshot(snap)).toBe(true);
    expect(isPriceSnapshot({ ...snap, pricesDiv: {} })).toBe(false);
    expect(snap.league).toBe('TestLeague');
    expect(calls).toHaveLength(1 + POE_NINJA_CATEGORIES.length);

    vi.stubGlobal('fetch', mockFetch);
    try {
      const res = await onRequestGet({ request: new Request('https://x.test/api/prices') });
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toContain('max-age=1800');
      const body = await res.json();
      expect(isPriceSnapshot(body)).toBe(true);

      vi.stubGlobal('fetch', vi.fn(async () => new Response('down', { status: 503 })));
      const errRes = await onRequestGet({ request: new Request('https://x.test/api/prices') });
      expect(errRes.status).toBe(502);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
