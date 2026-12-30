import { fetchNinjaSnapshot } from '../../src/data/prices';

const CACHE_CONTROL = 'public, max-age=1800, stale-while-revalidate=3600';

/**
 * Proxies poe.ninja PoE2 exchange rates & consumable prices so browsers never hit poe.ninja directly
 * (it sends no CORS headers and asks third-party tools to proxy and cache responses).
 */
export async function onRequestGet({ request }: { request: Request }): Promise<Response> {
  const cfCache = (globalThis as { caches?: { default?: Cache } }).caches?.default;
  const cacheKey = new Request(new URL('/api/prices', request.url).toString(), { method: 'GET' });
  if (cfCache) {
    const cached = await cfCache.match(cacheKey);
    if (cached) return cached;
  }

  try {
    const snapshot = await fetchNinjaSnapshot();
    const response = new Response(JSON.stringify(snapshot), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': CACHE_CONTROL,
      },
    });
    if (cfCache) await cfCache.put(cacheKey, response.clone());
    return response;
  } catch {
    return new Response(JSON.stringify({ error: 'priceFetchFailed' }), {
      status: 502,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  }
}
