const TIMEOUT_MS = 3000;

/** Short form of a plan link, or null when the service cannot be reached: a copy must never fail because of it. */
export async function shortLink(link: string): Promise<string | null> {
  const { origin, search, hash } = new URL(link);
  try {
    const r = await fetch('/s', { method: 'POST', body: hash.slice(1), signal: AbortSignal.timeout(TIMEOUT_MS) });
    const code = await r.text();
    // Other static hosts may answer any path with a page.
    return r.ok && /^\w+$/.test(code) ? `${origin}/s/${code}${search}` : null;
  } catch {
    return null;
  }
}
