import { isPriceSnapshot } from '../data/prices';
import type { PriceSnapshot, PriceUnit } from '../data/types';

const SNAPSHOT_KEY = 'poe2_prices_v1';
const UNIT_KEY = 'poe2_price_unit_v1';
const FRESH_MS = 30 * 60_000;

export function loadCachedSnapshot(): PriceSnapshot | null {
  try {
    const raw = localStorage.getItem(SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isPriceSnapshot(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function isSnapshotFresh(snapshot: PriceSnapshot | null): boolean {
  if (!snapshot) return false;
  const at = Date.parse(snapshot.updatedAt);
  return !Number.isNaN(at) && Date.now() - at < FRESH_MS;
}

export function saveCachedSnapshot(snapshot: PriceSnapshot): void {
  try {
    localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(snapshot));
  } catch {}
}

export function loadPriceUnit(): PriceUnit {
  try {
    const raw = localStorage.getItem(UNIT_KEY);
    if (raw === 'divine' || raw === 'chaos' || raw === 'exalted') return raw;
  } catch {}
  return 'exalted';
}

export function savePriceUnit(unit: PriceUnit): void {
  try {
    localStorage.setItem(UNIT_KEY, unit);
  } catch {}
}

const PRICE_FETCH_TIMEOUT_MS = 8_000;

export async function fetchPricesFromApi(): Promise<PriceSnapshot> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), PRICE_FETCH_TIMEOUT_MS);
  try {
    const res = await fetch('/api/prices', { signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data: unknown = await res.json();
    if (!isPriceSnapshot(data)) throw new Error('Invalid price payload');
    return data;
  } finally {
    clearTimeout(timer);
  }
}
