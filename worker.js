/* ============================================================
   PR Earn — Cloudflare Worker
   Static assets are served automatically (wrangler "assets");
   every request that matches no file — i.e. /api/v1/* — lands
   here and is proxied to https://api.pr.social/api/v1/*.

   The browser talks to its own origin, so the Worker API's CORS
   policy never applies, and the api_token travels only between
   your browser and this worker through no third party.

   Method, query string (incl. api_token), JSON body and response
   headers (e.g. Retry-After on 429) are passed through verbatim.
   ============================================================ */

const UPSTREAM = 'https://api.pr.social/api/v1/';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    /* ---- API proxy: /api/v1/* -> api.pr.social/api/v1/* ---- */
    if (url.pathname.startsWith('/api/v1/')) {
      const sub = url.pathname
        .slice('/api/v1/'.length)
        .split('/')
        .map(encodeURIComponent)
        .join('/');
      const upstream = new URL(UPSTREAM + sub);
      url.searchParams.forEach((v, k) => upstream.searchParams.set(k, v));

      const init = {
        method: request.method,
        headers: {
          'Accept': 'application/json',
          'User-Agent': 'PR-Earn-Worker/1.0',
        },
        cf: { cacheTtl: 0, cacheEverything: false },
      };
      if (request.method === 'POST' || request.method === 'PUT' || request.method === 'PATCH') {
        init.headers['Content-Type'] = request.headers.get('content-type') || 'application/json';
        init.body = await request.text();
      }

      let upstreamRes;
      try {
        upstreamRes = await fetch(upstream.toString(), init);
      } catch (err) {
        return new Response(JSON.stringify({ error: 'service_unavailable' }), {
          status: 502,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        });
      }

      const out = new Response(upstreamRes.body, upstreamRes);
      out.headers.set('Cache-Control', 'no-store');
      return out;
    }

    /* ---- anything else without a matching asset: SPA fallback ---- */
    return env.ASSETS.fetch(new URL('/index.html', url.origin).toString());
  },
};
