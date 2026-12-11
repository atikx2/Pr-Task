/* ============================================================
   PR Earn — Cloudflare Pages Function
   Same-origin API proxy: /api/v1/* -> https://api.pr.social/api/v1/*

   Deployed automatically with the site on Cloudflare Pages (the
   functions/ directory is picked up on every build). The browser
   talks to its own origin, so the Worker API's CORS policy never
   applies — and the api_token travels only between your browser
   and this function, through no third party.

   Everything is passed through verbatim: method, query string
   (including api_token), JSON body, and response headers such as
   Retry-After on 429.
   ============================================================ */

const UPSTREAM = 'https://api.pr.social/api/v1/';

export async function onRequest(context) {
  const { request, params } = context;

  const path = (params.path || []).map(encodeURIComponent).join('/');
  const url = new URL(UPSTREAM + path);
  const incoming = new URL(request.url);
  incoming.searchParams.forEach((v, k) => url.searchParams.set(k, v));

  const init = {
    method: request.method,
    headers: {
      'Accept': 'application/json',
      'User-Agent': 'PR-Earn-Proxy/1.0 (Cloudflare Pages)',
    },
    // cf: let Cloudflare cache nothing of a per-token API
    cf: { cacheTtl: 0, cacheEverything: false },
  };
  if (request.method === 'POST' || request.method === 'PUT' || request.method === 'PATCH') {
    init.headers['Content-Type'] = request.headers.get('content-type') || 'application/json';
    init.body = await request.text();
  }

  let upstream;
  try {
    upstream = await fetch(url.toString(), init);
  } catch (err) {
    return new Response(JSON.stringify({ error: 'service_unavailable' }), {
      status: 502,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  }

  const out = new Response(upstream.body, upstream);
  out.headers.set('Cache-Control', 'no-store');
  out.headers.set('Access-Control-Allow-Origin', '*');
  return out;
}
