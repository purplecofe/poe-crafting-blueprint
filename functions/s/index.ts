interface Statement {
  bind(...values: (string | number)[]): Statement;
  run(): Promise<unknown>;
  first<T>(column: string): Promise<T | null>;
  all<T>(): Promise<{ readonly results: T[] }>;
}
/** The part of Cloudflare's D1 binding used here; the full types clash with the DOM lib the app is checked against. */
export interface Env {
  /** Missing until the database is bound in the Pages settings. */
  readonly LINKS?: { prepare(sql: string): Statement; batch(statements: Statement[]): Promise<{ readonly results: unknown[] }[]> };
}

const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const MIN_CODE = 7;
const MAX_CODE = 40;
/** The longest of 1,200 sampled plans was about 410 characters. */
export const MAX_PLAN = 1024;
/** What `planToHash` writes, without the `#`. Only this is stored, so a short link cannot lead to another site. */
export const PLAN = /^base=[\w/%]+&ilvl=\d{1,3}(&(mods|off|orb|blue|rare|runes|mode|baseprice)=[\w/,:%+.-]*)*$/;

/** Base-62 SHA-256: the same text always gets the same code. */
export async function digest(text: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  let n = bytes.reduce((sum, b) => sum * 256n + BigInt(b), 0n);
  let code = '';
  for (; code.length < MAX_CODE; n /= 62n) code += ALPHABET[Number(n % 62n)];
  return code;
}

/** The database, or the refusal for a request that cannot have it. */
export function databaseFor({ request, env }: { request: Request; env: Env }): NonNullable<Env['LINKS']> | Response {
  if (!env.LINKS) return new Response('The database is not set up', { status: 503 });
  // The rate limiting rule belongs to the site's own domain, and pages.dev addresses would get around it.
  if (new URL(request.url).hostname.endsWith('.pages.dev')) return new Response('Use the main site', { status: 403 });
  return env.LINKS;
}

/** POST /s with a plan fragment: answers with its code. */
export async function onRequestPost(context: { request: Request; env: Env }): Promise<Response> {
  const { request } = context;
  const db = databaseFor(context);
  if (db instanceof Response) return db;
  if (Number(request.headers.get('content-length')) > MAX_PLAN) return new Response('Plan too long', { status: 413 });
  const plan = await request.text();
  if (plan.length > MAX_PLAN) return new Response('Plan too long', { status: 413 });
  if (!PLAN.test(plan)) return new Response('Not a plan', { status: 400 });

  const full = await digest(plan);
  // A code already taken by another plan is left alone; this plan gets a longer one.
  for (let length = MIN_CODE; length <= MAX_CODE; length++) {
    const code = full.slice(0, length);
    await db.prepare('INSERT INTO links (code, plan) VALUES (?, ?) ON CONFLICT (code) DO NOTHING').bind(code, plan).run();
    if ((await db.prepare('SELECT plan FROM links WHERE code = ?').bind(code).first('plan')) === plan) return new Response(code);
  }
  return new Response('No free code', { status: 500 });
}
