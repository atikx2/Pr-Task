/* ============================================================
   PR Earn — PR.SOCIAL Worker API client (browser)
   Base: https://api.pr.social/api/v1 — auth via api_token query param.
   Business errors arrive with HTTP 200 + {"error": code}.

   CONNECTION MODES (auto-detected):
   - 'local'  : this site is hosted on Cloudflare Pages — calls go to the
                site's own /api/v1/* Pages Function, which proxies to the
                API server-to-server. No CORS, no third-party proxy,
                token stays between browser and your own function.
   - 'remote' : static host (e.g. GitHub Pages) — calls go directly to
                api.pr.social; if the browser blocks them (CORS) you can
                set an optional CORS proxy in Settings.
   ============================================================ */
'use strict';

const REMOTE_BASE = 'https://api.pr.social/api/v1';
const PROXY_PATH = '/api/v1';           /* Cloudflare Pages Function */
let baseMode = null;                    /* 'local' | 'remote' (probed once) */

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
  account_limit: 'Instagram account is over its pace (hour/day cap) — wait and retry.',
  account_paused: 'Instagram account is resting — wait retry_after seconds.',
  account_not_confirmed: 'Instagram account needs confirmation — its first like task (or a confirm post) confirms it.',
  confirm_unavailable: 'No confirm post available right now — take a like task instead.',
  platform_not_allowed: 'This network is not opened for your key — ask Support to enable it.',
  service_not_for_software: 'This action (comments, shares, …) cannot be done by software — only likes/follows/views.',
};

function errText(code, ra) {
  let t = ERR_TEXT[code] || code || 'Unknown error';
  if (code === 'flood' && ra > 0) t = 'Rate limited — wait ' + ra + 's, then retry.';
  if (code === 'empty' && ra > 0) t = 'No orders right now — cooldown ' + ra + 's.';
  return t;
}

function buildUrl(path, params, token) {
  const url = new URL((baseMode === 'local' ? PROXY_PATH : REMOTE_BASE) + path, location.origin);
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

/* Probe once per session: does this host serve its own /api/v1 proxy
   (Cloudflare Pages Function)? If yes, all calls go same-origin. */
async function detectBase() {
  if (baseMode) return baseMode;
  try {
    const ctl = new AbortController();
    const timer = setTimeout(function () { ctl.abort(); }, 4000);
    const res = await fetch(PROXY_PATH + '/health', { signal: ctl.signal });
    clearTimeout(timer);
    const j = await safeJson(res);
    if (res.ok && j && j.ok) { baseMode = 'local'; return baseMode; }
  } catch (e) { /* no same-origin proxy here */ }
  baseMode = 'remote';
  return baseMode;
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

  await detectBase();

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
    if (baseMode === 'remote' && S.proxy) {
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

window.PR = window.PR || {};
window.PR.Api = { api, ApiError, errText, buildUrl, applyProxy, mode: function () { return baseMode; } };
