/* ============================================================
   PR Earn — PR.SOCIAL Worker API client (browser)
   Base: https://api.pr.social/api/v1 — auth via api_token query param.
   Business errors arrive with HTTP 200 + {"error": code}.
   ============================================================ */
'use strict';

const API_BASE = 'https://api.pr.social/api/v1';

class ApiError extends Error {
  constructor(code, data) {
    super(code);
    this.name = 'ApiError';
    this.code = code || 'unknown';
    this.data = data || {};
    this.retryAfter = Number((data && data.retry_after) || 0);
  }
}

const ERR_TEXT = {
  no_token: 'Add your API token in Settings first.',
  network: 'Network error — check your internet, or set a CORS proxy in Settings.',
  api_token_invalid: 'API token is missing, invalid, disabled or revoked — check Settings.',
  service_unavailable: 'API temporarily unavailable — retry in 30–60 s.',
  flood: 'Too fast (rate limit / cooldown) — wait for the timer.',
  empty: 'No orders available right now.',
  service_id_invalid: 'Unknown or inactive service — refresh services.',
  account_identity_invalid: 'Account username failed normalization.',
  account_not_linked: 'Account is not linked to your key on this platform.',
  account_check_pending: 'Account check still pending — wait for the verdict.',
  account_check_failed: 'Account failed the quality check — it cannot get orders.',
  order_not_taken: 'Assignment expired (10 min TTL) or already reported.',
  completion_not_registered: 'Order stopped accepting completions (finished or canceled).',
  platform_invalid: 'Unknown platform value.',
  usernames_required: 'Usernames list is empty.',
  too_many_accounts: 'More than 1000 usernames — split the batch.',
  reports_required: 'Reports list is empty.',
  too_many_reports: 'More than 500 items — split the batch.',
  invalid_item: 'Invalid report item.',
  bad_json: 'Request body was not valid JSON.',
  not_found: 'Unknown API endpoint.',
  server_error: 'Server error on PR.SOCIAL side — safe to retry in 30–60 s.',
  traffic_not_on_key: 'Traffic is not enabled on your key — ask Support to enable it.',
  order_not_found: 'Traffic order not found.',
  order_closed: 'Order closed (customer canceled) — what you delivered stays paid.',
  order_taken: 'Another worker already has this order.',
  order_not_taken_traffic: 'That order is not yours (or was released).',
  delivered_went_down: 'Delivered count went down — always send a running total.',
  busy: 'Server busy — retry the same report shortly.',
  order_ids_required: 'order_ids required.',
  too_many_orders: 'More than 100 orders in one take call.',
  limit_reached: 'Active-accounts cap reached.',
};

function errText(code, ra) {
  let t = ERR_TEXT[code] || code || 'Unknown error';
  if (code === 'flood' && ra > 0) t = 'Rate limited — wait ' + ra + 's, then retry.';
  if (code === 'empty' && ra > 0) t = 'No orders right now — cooldown ' + ra + 's.';
  return t;
}

function buildUrl(path, params, token) {
  const url = new URL(API_BASE + path);
  Object.keys(params || {}).forEach(function (k) {
    const v = params[k];
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  });
  if (token) url.searchParams.set('api_token', token);
  return url.toString();
}

/* Wrap the target URL in a user-supplied CORS proxy template.
   Template either contains {url} or is a prefix ending with "=" or "/". */
function applyProxy(template, targetUrl) {
  if (!template) return targetUrl;
  if (template.indexOf('{url}') !== -1) return template.replace('{url}', encodeURIComponent(targetUrl));
  return template + encodeURIComponent(targetUrl);
}

async function rawFetch(url, opts) {
  const ctl = new AbortController();
  const timer = setTimeout(function () { ctl.abort(); }, 25000);
  try {
    return await fetch(url, Object.assign({}, opts, { signal: ctl.signal }));
  } finally {
    clearTimeout(timer);
  }
}

async function safeJson(res) {
  try { return await res.json(); } catch (e) { return {}; }
}

/**
 * api('/services')                      -> GET
 * api('/report', {method:'POST', body:{...}, params:{...}}) -> POST
 * Throws ApiError with .code and .retryAfter on any business/transport error.
 */
async function api(path, opts) {
  opts = opts || {};
  const method = opts.method || 'GET';
  const params = opts.params || {};
  const body = opts.body;
  const S = window.AppState || {};
  const token = S.token || '';

  /* Demo mode: every app method is served by the built-in simulator. */
  if (S.demo && path !== '/health') {
    await demoDelay();
    return mockApi(path, { params: params, body: body });
  }

  if (!token && path !== '/health') throw new ApiError('no_token');

  const target = buildUrl(path, params, token);
  const fetchOpts = { method: method, headers: {} };
  if (body !== undefined) {
    fetchOpts.headers['Content-Type'] = 'application/json';
    fetchOpts.body = JSON.stringify(body);
  }

  let res;
  try {
    res = await rawFetch(target, fetchOpts);
  } catch (e) {
    if (S.proxy) {
      try {
        res = await rawFetch(applyProxy(S.proxy, target), fetchOpts);
      } catch (e2) {
        throw new ApiError('network');
      }
    } else {
      throw new ApiError('network');
    }
  }

  if (res.status === 429) {
    const head = Number(res.headers.get('retry-after')) || 0;
    const j = await safeJson(res);
    throw new ApiError('flood', { retry_after: head || j.retry_after || 60 });
  }
  if (res.status === 400) throw new ApiError('bad_json');
  if (res.status === 404) throw new ApiError('not_found');
  if (res.status >= 500) throw new ApiError('server_error');

  const data = await safeJson(res);
  if (data && typeof data === 'object' && data.error) throw new ApiError(data.error, data);
  return data;
}

/* ============================================================
   DEMO MODE — fully simulated API responses (no network calls).
   Turned on from the app via AppState.demo (before your API key
   arrives). All flows behave exactly like the real API.
   ============================================================ */
const DEMO_SERVICES = [
  { service_id: 901, name: 'Instagram Followers', platform: 'instagram', action: 'follow', reward: 0.0025, available: 34, delay: 15 },
  { service_id: 902, name: 'Instagram Likes', platform: 'instagram', action: 'like', reward: 0.0011, available: 57, delay: 10 },
  { service_id: 903, name: 'TikTok Followers', platform: 'tiktok', action: 'follow', reward: 0.0018, available: 23, delay: 15 },
  { service_id: 904, name: 'TikTok Video Views', platform: 'tiktok', action: 'view', reward: 0.0004, available: 120, delay: 5 },
  { service_id: 905, name: 'YouTube Subscribe', platform: 'youtube', action: 'subscribe', reward: 0.0060, available: 12, delay: 30 },
  { service_id: 906, name: 'YouTube Views', platform: 'youtube', action: 'view', reward: 0.0009, available: 88, delay: 8 },
  { service_id: 907, name: 'Twitter Followers', platform: 'twitter', action: 'follow', reward: 0.0030, available: 19, delay: 15 },
  { service_id: 908, name: 'Twitter Likes', platform: 'twitter', action: 'like', reward: 0.0012, available: 41, delay: 10 },
];
const DEMO_TRAFFIC_SERVICES = [
  { service_id: 630, name: 'Demo: Bangladesh Traffic — [Google]', countries: ['BD'], seconds: 30, rate_per_1000: 0.90, open_orders: 12, visits_open: 18000 },
  { service_id: 4920, name: 'Demo: US Traffic — [Direct Visits]', countries: ['US'], seconds: 45, rate_per_1000: 1.40, open_orders: 8, visits_open: 26000 },
  { service_id: 618, name: 'Demo: Canada Traffic — [Facebook]', countries: ['CA'], seconds: 25, rate_per_1000: 0.75, open_orders: 15, visits_open: 31000 },
];
const DEMO_ROSTER = {
  instagram: ['demo.rahim.ig', 'demo.nusrat.hd', 'demo.arfan.official', 'demo.shirin.x', 'demo.tanvir.food'],
  tiktok: ['demo.tok.rahim', 'demo.tok.mina', 'demo.tok.jahid'],
  youtube: ['demo.yt.cookbd', 'demo.yt.techguru'],
  twitter: ['demo.tw.rahim', 'demo.tw.bdbuzz'],
};
const demo = { seq: 731900, auto: 0, taken: new Map(), traffic: null, trafficTaken: new Map(), trafficDone: new Set(), unlinked: new Set() };

function demoDelay() { return new Promise((r) => setTimeout(r, 160 + Math.random() * 240)); }
function demoCount(account) {
  const E = (window.AppState && window.AppState.earnings) || [];
  return E.filter((e) => e.account === account).length;
}
function demoAccountsList(platform) {
  const out = [];
  Object.keys(DEMO_ROSTER).forEach((p) => {
    if (platform && p !== platform) return;
    DEMO_ROSTER[p].forEach((u, i) => {
      if (demo.unlinked.has(p + '/' + u)) return;
      out.push({
        id: 9000 + out.length, platform: p, username: u, status: 'active',
        check_status: 'passed', check_reason: null,
        checked_at: '2026-11-28 10:00:00',
        followers: 180 + ((i * 137 + p.length * 53) % 900), posts: 8 + ((i * 7 + p.length * 3) % 40),
        tasks_completed: demoCount(u), last_task_at: null, linked_at: '2026-11-28 09:00:00',
      });
    });
  });
  return out;
}
function demoNorm(x) { return String(typeof x === 'string' ? x : (x && x.username) || '').trim().toLowerCase().replace(/^@/, ''); }

async function mockApi(path, opts) {
  const params = (opts && opts.params) || {};
  const body = (opts && opts.body) || {};
  const M = (o) => JSON.parse(JSON.stringify(o));
  switch (path) {
    case '/services': return M({ services: DEMO_SERVICES });
    case '/accounts': {
      const lim = Number(params.limit) || 100;
      const list = demoAccountsList(params.platform || '');
      return M({ ok: true, total: list.length, page: Number(params.page) || 1, limit: lim, accounts: list.slice(0, lim) });
    }
    case '/accounts/add': {
      const platform = body.platform || 'instagram';
      const names = (body.usernames || []).map(demoNorm).filter(Boolean);
      const roster = DEMO_ROSTER[platform] || (DEMO_ROSTER[platform] = []);
      let added = 0;
      names.forEach((n) => { if (roster.indexOf(n) === -1) { roster.push(n); added++; } });
      names.forEach((n) => demo.unlinked.delete(platform + '/' + n));
      return M({
        ok: true, platform, max_accounts: 100, check_mode: 1, check_queued: names.length,
        added, reactivated: 0, already_yours: names.length - added,
        taken: [], invalid: [], limit_reached: [], total_active: demoAccountsList().length,
      });
    }
    case '/accounts/unlink': {
      const platform = body.platform || '';
      const names = (body.usernames || []).map(demoNorm);
      let unlinked = 0; const notFound = [];
      names.forEach((n) => {
        const roster = DEMO_ROSTER[platform] || [];
        if (roster.indexOf(n) !== -1 && !demo.unlinked.has(platform + '/' + n)) { demo.unlinked.add(platform + '/' + n); unlinked++; }
        else notFound.push(n);
      });
      return M({ ok: true, platform, unlinked, not_found: notFound });
    }
    case '/getOrder': {
      const svc = DEMO_SERVICES.find((s) => Number(s.service_id) === Number(params.service_id));
      if (!svc) throw new ApiError('service_id_invalid');
      const roster = demoAccountsList(svc.platform);
      if (!roster.length) throw new ApiError('account_not_linked');
      let account = params.account_identity ? demoNorm(params.account_identity) : roster[demo.auto++ % roster.length].username;
      if (!roster.some((a) => a.username === account)) account = roster[0].username;
      const id = ++demo.seq;
      const url = 'https://example.com/' + svc.platform + '/' + svc.action + '/' + id;
      demo.taken.set(id, { order_id: id, account, url, service_id: svc.service_id, platform: svc.platform, action: svc.action, reward: svc.reward, done: false });
      return M({ response: { id, url, service_id: svc.service_id, platform: svc.platform, action: svc.action, reward: svc.reward, retry_after: svc.delay } });
    }
    case '/check': {
      const t = demo.taken.get(Number(params.order_id));
      if (!t || t.account !== demoNorm(params.account_identity)) throw new ApiError('order_not_taken');
      t.done = true;
      return M({ ok: true, reward: t.reward });
    }
    case '/ignore':
    case '/cancel': {
      demo.taken.delete(Number(params.order_id));
      return M({ ok: true });
    }
    case '/getOrders': {
      const svc = DEMO_SERVICES.find((s) => Number(s.service_id) === Number(body.service_id));
      if (!svc) throw new ApiError('service_id_invalid');
      const roster = demoAccountsList(svc.platform);
      const want = Math.max(1, Math.min(Number(body.count) || 1, roster.length));
      const orders = [];
      for (let i = 0; i < want; i++) {
        const account = roster[(demo.auto + i) % roster.length].username;
        const id = ++demo.seq;
        const url = 'https://example.com/' + svc.platform + '/' + svc.action + '/' + id;
        demo.taken.set(id, { order_id: id, account, url, service_id: svc.service_id, platform: svc.platform, action: svc.action, reward: svc.reward, done: false });
        orders.push({ order_id: id, url, account, reward: svc.reward });
      }
      demo.auto += want;
      return M({ ok: true, issued: orders.length, ttl: 600, service_id: svc.service_id, platform: svc.platform, action: svc.action, orders });
    }
    case '/report': {
      const results = []; let settled = 0;
      (body.reports || []).forEach((r) => {
        const t = demo.taken.get(Number(r.order_id));
        if (!t || t.account !== demoNorm(r.account)) results.push({ order_id: r.order_id, account: r.account, error: 'order_not_taken' });
        else { t.done = true; settled++; results.push({ order_id: r.order_id, account: r.account, ok: true, reward: t.reward }); }
      });
      return M({ ok: true, settled, results });
    }
    case '/traffic/services': return M({ ok: true, services: DEMO_TRAFFIC_SERVICES });
    case '/traffic/orders': {
      if (!demo.traffic) {
        demo.traffic = DEMO_TRAFFIC_SERVICES.map((s, si) => ({
          order_id: 2114900 + si * 3, service_id: s.service_id,
          url: 'https://example.com/traffic/' + String((s.countries[0] || 'WW')).toLowerCase() + '/' + (2114900 + si * 3),
          quantity: 4000 + si * 2500,
        }));
      }
      let list = demo.traffic.filter((o) => !demo.trafficTaken.has(o.order_id) && !demo.trafficDone.has(o.order_id));
      if (params.service_ids) {
        const ids = String(params.service_ids).split(',').map(Number);
        list = list.filter((o) => ids.indexOf(Number(o.service_id)) !== -1);
      }
      return M({ ok: true, orders: list.slice(0, Number(params.limit) || 100) });
    }
    case '/traffic/take': {
      const results = (body.order_ids || []).map((id) => {
        const o = (demo.traffic || []).find((x) => x.order_id === Number(id));
        if (!o) return { order_id: id, error: 'order_not_found' };
        if (demo.trafficTaken.has(Number(id))) return { order_id: id, error: 'order_taken' };
        const svc = DEMO_TRAFFIC_SERVICES.find((s) => s.service_id === o.service_id) || {};
        demo.trafficTaken.set(Number(id), { order_id: o.order_id, service_id: o.service_id, url: o.url, quantity: o.quantity, delivered: 0, rate: svc.rate_per_1000 || 1 });
        return M({ order_id: id, ok: true, order: o });
      });
      return M({ ok: true, results });
    }
    case '/traffic/report': {
      const results = (body.reports || []).map((r) => {
        const t = demo.trafficTaken.get(Number(r.order_id));
        if (!t) return { order_id: r.order_id, error: 'order_not_taken' };
        const d = Number(r.delivered) || 0;
        if (d < t.delivered) return { order_id: r.order_id, error: 'delivered_went_down' };
        const paidVisits = Math.min(d, t.quantity) - Math.min(t.delivered, t.quantity);
        const earned = +(paidVisits / 1000 * t.rate).toFixed(4);
        t.delivered = d;
        let closed = false;
        if (r.done) { closed = true; demo.trafficDone.add(Number(r.order_id)); demo.trafficTaken.delete(Number(r.order_id)); }
        return M({ order_id: r.order_id, ok: true, delivered: d, paid_visits: paidVisits, earned, status: closed ? 'closed' : 'in_progress', closed });
      });
      return M({ ok: true, results });
    }
    case '/traffic/taken': {
      return M({ ok: true, orders: Array.from(demo.trafficTaken.values()).map((t) => ({ order_id: t.order_id, service_id: t.service_id, url: t.url, quantity: t.quantity, delivered: t.delivered })) });
    }
    case '/traffic/release': {
      (body.order_ids || []).forEach((id) => demo.trafficTaken.delete(Number(id)));
      return M({ ok: true });
    }
    default:
      throw new ApiError('not_found');
  }
}

window.PR = window.PR || {};
window.PR.Api = { api, ApiError, errText, buildUrl, applyProxy };
