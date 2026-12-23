import type { Env } from './index';

/** GET /s/<code>: opens the plan at `/`, so the link opens in the language of whoever receives it. */
export async function onRequestGet({ request, env, params, next }: {
  request: Request;
  env: Env;
  params: { readonly code: string };
  next: () => Promise<Response>;
}): Promise<Response> {
  if (!env.LINKS) return new Response('Short links are not set up', { status: 503 });
  const plan = await env.LINKS.prepare('SELECT plan FROM links WHERE code = ?').bind(params.code).first<string>('plan');
  // No such file exists either, so Pages answers with 404.html.
  if (plan === null) return next();
  return new Response(null, { status: 302, headers: { Location: `/${new URL(request.url).search}#${plan}` } });
}
