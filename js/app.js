/* ============================================================
   PR Earn — app logic (vanilla JS, mobile-first SPA)
   Personal earning dashboard for the PR.SOCIAL worker API.
   NOTE: wrapped in an IIFE so its internal names never collide
   with js/api.js globals (class ApiError, async function api).
   ============================================================ */
(function () {
'use strict';

/* ---------------- helpers ---------------- */
const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
const esc = (s) => String(s === undefined || s === null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const fmtUSD = (v) => {
  v = Number(v) || 0;
  return '$' + (v > 0 && v < 0.01 ? v.toFixed(4) : v.toFixed(2));
};
const fmtNum = (v) => Number(v || 0).toLocaleString('en-US');
const now = () => Date.now();
const MIN = 60e3, HOUR = 3600e3, DAY = 86400e3, TTL = 600e3;
const api = (p, o) => window.PR.Api.api(p, o);
const ApiError = window.PR.Api.ApiError;
const errText = window.PR.Api.errText;

const LS = {
  get(k, d) { try { const v = localStorage.getItem('prearn_' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('prearn_' + k, JSON.stringify(v)); } catch (e) {} },
  del(k) { try { localStorage.removeItem('prearn_' + k); } catch (e) {} },
};

function fmtDur(s) {
  s = Math.max(0, Math.floor(s));
  if (s >= 3600) return Math.floor(s / 3600) + ':' + String(Math.floor((s % 3600) / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}
function timeAgo(ts) {
  if (!ts || isNaN(ts)) return '—';
  const d = now() - ts;
  if (isNaN(d) || d < 0) return '—';
  if (d < MIN) return 'just now';
  if (d < HOUR) return Math.floor(d / MIN) + 'm ago';
  if (d < DAY) return Math.floor(d / HOUR) + 'h ago';
  return Math.floor(d / DAY) + 'd ago';
}
function host(url) { try { return new URL(url).hostname.replace(/^www\./, ''); } catch (e) { return url; } }

/* ---------------- state ---------------- */
const AppState = window.AppState = {
  token: LS.get('token', ''),
  proxy: LS.get('proxy', ''),
  autoOpen: LS.get('autoOpen', true),
  theme: LS.get('theme', 'dark'),
  autoNext: LS.get('autoNext', false),
  earnMode: LS.get('earnMode', 'single'),
  activeServiceId: LS.get('activeServiceId', null),
  earnAccount: LS.get('earnAccount', '__auto'),
  services: [], servicesAt: 0, servicesErr: null,
  accounts: [], accountsTotal: 0, accountsAt: 0, accountsErr: null,
  accByPlatform: {}, // platform -> {at, list}
  trafficServices: [], trafficOrders: [], trafficTaken: [],
  trafficAt: 0, trafficErr: null, trafficTab: LS.get('trafficTab', 'orders'),
  trafficServiceFilter: LS.get('trafficServiceFilter', ''),
  cooldownUntil: 0,
  serviceCd: (() => { const c = LS.get('serviceCd', {}); Object.keys(c).forEach(k => { if (c[k] < now()) delete c[k]; }); return c; })(),
  task: null,          // current single assignment
  queue: [],           // batch assignments
  auto: { running: false, pumping: false, log: [], stats: { pulled: 0, done: 0, earned: 0 }, startedAt: 0, rest: {} },
  confirmPrompt: null,
  limitsCache: null,
  igConfirm: null,
  earnings: LS.get('earnings', []),
  health: null,
  netHint: false,
  route: (location.hash || '').replace(/^#\/?/, '') || 'dashboard',
};
window.PR_STATE_SAVED_KEYS = { saveCd: true };

function saveToken() { LS.set('token', AppState.token); }
LS.del('demo'); /* stale flag from older versions — demo mode removed */
function saveSettings() {
  LS.set('proxy', AppState.proxy); LS.set('theme', AppState.theme);
  LS.set('autoNext', AppState.autoNext); LS.set('autoOpen', AppState.autoOpen); LS.set('earnMode', AppState.earnMode);
  LS.set('activeServiceId', AppState.activeServiceId); LS.set('earnAccount', AppState.earnAccount);
  LS.set('trafficTab', AppState.trafficTab); LS.set('trafficServiceFilter', AppState.trafficServiceFilter);
}

/* ---------------- earnings log ---------------- */
function addEarning(type, amount, meta) {
  AppState.earnings.unshift(Object.assign({ ts: now(), type, amount: Number(amount) || 0 }, meta || {}));
  if (AppState.earnings.length > 3000) AppState.earnings.length = 3000;
  LS.set('earnings', AppState.earnings);
}
function startOfToday() { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); }
function startOfDaysAgo(n) { return startOfToday() - n * DAY; }
function sumRange(from, to) {
  return AppState.earnings.filter(e => e.ts >= from && e.ts <= to).reduce((s, e) => s + (e.amount || 0), 0);
}
function countRange(from, to) { return AppState.earnings.filter(e => e.ts >= from && e.ts <= to).length; }

/* ---------------- cooldowns ---------------- */
function cdGlobalRemain() { return Math.max(0, AppState.cooldownUntil - now()); }
function cdServiceRemain(id) { return Math.max(0, (AppState.serviceCd[id] || 0) - now()); }
function cdEarnRemain() {
  const g = cdGlobalRemain();
  const s = AppState.activeServiceId ? cdServiceRemain(AppState.activeServiceId) : 0;
  return Math.max(g, s);
}
function setCdGlobal(sec) { AppState.cooldownUntil = now() + (Number(sec) || 60) * 1000; }
function setCdService(id, sec) {
  AppState.serviceCd[id] = now() + (Number(sec) || 60) * 1000;
  LS.set('serviceCd', AppState.serviceCd);
}

/* ---------------- toasts / fx ---------------- */
function toast(msg, type) {
  const el = document.createElement('div');
  el.className = 'toast ' + (type || 'info');
  el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .3s'; }, 3200);
  setTimeout(() => el.remove(), 3600);
}
function celebrate(text) {
  const el = document.createElement('div');
  el.className = 'float-pay';
  el.textContent = text;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 1400);
}
function setNet(state) {
  const dot = $('#net-dot');
  if (dot) dot.className = 'net-dot ' + (state || '');
}
function handleApiError(e, opts) {
  opts = opts || {};
  if (!(e instanceof ApiError)) { toast(String((e && e.message) || e), 'error'); return; }
  if (e.code === 'flood' && e.retryAfter) setCdGlobal(e.retryAfter);
  if (e.code === 'network') AppState.netHint = true;
  if (e.code === 'api_token_invalid') setNet('bad');
  if (!opts.silent) toast(errText(e.code, e.retryAfter), e.code === 'empty' ? 'info' : 'error');
  if (e.code === 'api_token_invalid' && AppState.route !== 'settings') go('settings');
}

/* ---------------- data loaders ---------------- */
async function ensureServices(force) {
  if (!force && AppState.services.length && now() - AppState.servicesAt < 60e3) return AppState.services;
  const data = await api('/services');
  AppState.services = data.services || [];
  AppState.servicesAt = now();
  AppState.servicesErr = null;
  return AppState.services;
}
function serviceById(id) { return AppState.services.find(s => Number(s.service_id) === Number(id)); }

async function ensureAccountsQuick(force) {
  if (!force && AppState.accounts.length && now() - AppState.accountsAt < 45e3) return AppState.accounts;
  const data = await api('/accounts', { params: { status: 'active', page: 1, limit: 100 } });
  AppState.accounts = data.accounts || [];
  AppState.accountsTotal = data.total || AppState.accounts.length;
  AppState.accountsAt = now();
  return AppState.accounts;
}
async function ensureAccountsFor(platform, force) {
  const c = AppState.accByPlatform[platform];
  if (!force && c && now() - c.at < 45e3) return c.list;
  const data = await api('/accounts', { params: { platform, status: 'active', page: 1, limit: 500 } });
  AppState.accByPlatform[platform] = { at: now(), list: data.accounts || [] };
  return AppState.accByPlatform[platform].list;
}
function eligibleAccounts(list) {
  return (list || []).filter(a =>
    a.status === 'active' && a.check_status !== 'failed' && a.check_status !== 'pending');
}

async function loadTrafficData(force) {
  if (!force && now() - AppState.trafficAt < 30e3) return;
  const [ts, orders] = await Promise.all([
    api('/traffic/services'),
    api('/traffic/orders', { params: AppState.trafficServiceFilter ? { service_ids: AppState.trafficServiceFilter, limit: 100 } : { limit: 100 } }),
  ]);
  AppState.trafficServices = ts.services || [];
  AppState.trafficOrders = orders.orders || [];
  AppState.trafficAt = now();
  AppState.trafficErr = null;
}
async function loadTrafficTaken() {
  const d = await api('/traffic/taken');
  AppState.trafficTaken = d.orders || [];
}
async function pingHealth() {
  try {
    const h = await api('/health');
    AppState.health = Object.assign({}, h, { at: now() });
    if (h && h.ok) setNet(h.redis === false ? 'warn' : 'ok');
    else setNet('warn');
  } catch (e) { setNet('bad'); }
}

/* ---------------- router ---------------- */
function go(route) { location.hash = '#/' + route; }
window.addEventListener('hashchange', () => {
  AppState.route = (location.hash || '').replace(/^#\/?/, '') || 'dashboard';
  if (AppState.route === 'more') AppState.route = 'dashboard';
  render();
});

const routes = {};
function render() {
  const y = window.scrollY || 0;
  try {
    const r = routes[AppState.route] || routes.dashboard;
    $('#view').innerHTML = r.html();
    const p = r.after && r.after();
    if (p && typeof p.catch === 'function') p.catch((err) => console.warn('after() error:', err));
  } catch (err) {
    console.error('render error:', err);
    $('#view').innerHTML = '<div class="banner-note" style="border-color:rgba(248,113,113,.4)">⚠️ Page failed to render: ' + esc((err && err.message) || err) + '</div>';
  }
  window.scrollTo(0, y);
  updateNav();
  tick();
}
function updateNav() {
  $$('#bottomnav .navbtn').forEach(b => {
    b.classList.toggle('active', b.dataset.route === AppState.route);
  });
}

/* ============================================================
   PAGE: dashboard
   ============================================================ */
let _dashStamp = '';
routes.dashboard = {
  html() {
    const today0 = startOfToday();
    const earnedToday = sumRange(today0, now());
    const tasksToday = countRange(today0, now());
    const earned7 = sumRange(startOfDaysAgo(6), now());
    const earnedAll = AppState.earnings.reduce((s, e) => s + (e.amount || 0), 0);
    const openOrders = AppState.services.reduce((s, x) => s + (Number(x.available) || 0), 0);
    const hour = new Date().getHours();
    const greet = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
    const recent = AppState.earnings.slice(0, 6);

    let html = '';
    if (!AppState.token) html += onboardingHtml();

    html += `
      <section class="hero card">
        <div class="hero-label">${greet} — today's earnings</div>
        <div class="hero-amount">${fmtUSD(earnedToday)}</div>
        <div class="hero-sub">${tasksToday} task${tasksToday === 1 ? '' : 's'} completed today · all time ${fmtUSD(earnedAll)}</div>
        <div class="hero-actions">
          <button class="btn primary" data-act="nav-go" data-route="earn">⚡ Start earning</button>
          <a class="btn ghost" href="#/history">History</a>
        </div>
      </section>
      <div class="stat-grid">
        <div class="stat"><div class="k">Last 7 days</div><div class="v accent">${fmtUSD(earned7)}</div></div>
        <div class="stat"><div class="k">Open orders</div><div class="v">${AppState.services.length ? fmtNum(openOrders) : '…'}</div></div>
        <div class="stat"><div class="k">Active accounts</div><div class="v">${AppState.accounts.length || AppState.accountsTotal ? fmtNum(AppState.accountsTotal || AppState.accounts.length) : '…'}</div></div>
        <div class="stat"><div class="k">Services live</div><div class="v">${AppState.services.length ? fmtNum(AppState.services.length) : '…'}</div></div>
      </div>`;

    html += `
      <section class="card">
        <div class="card-head"><h3>Recent activity</h3><a href="#/history">View all</a></div>
        ${recent.length ? recent.map(historyItemHtml).join('') : '<div class="empty">No earnings yet — complete your first task in the Earn tab ⚡</div>'}
      </section>`;

    const h = AppState.health;
    html += `
      <section class="card">
        <div class="card-head"><h3>API status</h3><button class="linkish" data-act="health-refresh">Refresh</button></div>
        ${h ? `
          <div class="kv"><span class="k">Service</span><span class="v">${esc(h.service || '—')}</span></div>
          <div class="kv"><span class="k">Version</span><span class="v">${esc(h.version || '—')}</span></div>
          <div class="kv"><span class="k">Order engine (Redis)</span><span class="v">${h.redis === false ? '⚠ down' : '✓ up'}</span></div>
          <div class="kv"><span class="k">Checked</span><span class="v">${timeAgo(h.at)}</span></div>
        ` : '<div class="empty">Checking…</div>'}
      </section>
      <div class="footer-note">PR Earn v1.0 · <a href="https://api.pr.social/docs/worker" target="_blank" rel="noopener">Worker API docs</a></div>`;
    return html;
  },
  async after() {
    const jobs = [];
    if (AppState.token) {
      jobs.push(ensureServices().catch(e => { AppState.servicesErr = e; }));
      jobs.push(ensureAccountsQuick().catch(() => {}));
    } else if (!AppState.health || now() - AppState.health.at > 60e3) {
      jobs.push(pingHealth());
    }
    await Promise.all(jobs);
    const stamp = AppState.servicesAt + ':' + AppState.accountsAt + ':' + (AppState.health && AppState.health.at || 0);
    if (AppState.route === 'dashboard' && stamp !== _dashStamp) { _dashStamp = stamp; render(); }
  },
};

function onboardingHtml() {
  return `
    <section class="card onboarding">
      <h3>👋 Welcome — set up in 2 minutes</h3>
      <ol class="steps" style="margin-top:10px">
        <li><b>Get your API key:</b> sign in on PR.SOCIAL and <a href="https://pr.social/support?do=new&amp;topic=api_key&amp;for=worker" target="_blank" rel="noopener">ask Support for a key</a> (ticket topic “API key”). It starts with <code>prsa_</code>.</li>
        <li><b>Paste it in Settings</b> — everything is stored only on this device.</li>
        <li><b>Link your accounts</b> in the Accounts tab, wait for the check to pass.</li>
        <li><b>Start earning:</b> open the Earn tab → get an order → do the action → tap Done. Paid instantly. 💸</li>
      </ol>
      <p class="hint">বাংলা: PR.SOCIAL এ লগইন করে Support-এ API key চান → Settings-এ বসান → Accounts ট্যাবে নিজের অ্যাকাউন্ট যোগ করেন → Earn ট্যাবে টাস্ক কমপ্লিট করে ইনকাম করেন।</p>
      <div style="display:flex;gap:10px;margin-top:14px;flex-wrap:wrap">
        <button class="btn primary" data-act="nav-go" data-route="settings">Open Settings</button>
        <a class="btn ghost" href="https://api.pr.social/docs/worker" target="_blank" rel="noopener">API docs ↗</a>
      </div>
    </section>`;
}

function historyItemHtml(e) {
  const label = (e.type === 'traffic'
    ? 'Traffic delivered' + (e.order_id ? ' · #' + e.order_id : '')
    : (e.action || 'task') + (e.platform ? ' · ' + e.platform : '') + (e.order_id ? ' · #' + e.order_id : ''))
    + (e.onCheck ? ' · ⏳ on check' : '');
  return `
    <div class="history-item">
      <div class="what">
        <div class="l1">${esc(label)}</div>
        <div class="l2">${e.account ? '@' + esc(e.account) + ' · ' : ''}${timeAgo(e.ts)}</div>
      </div>
      <div class="amt">+${fmtUSD(e.amount)}</div>
    </div>`;
}

/* ============================================================
   PAGE: earn
   ============================================================ */
let _earnStamp = '';
routes.earn = {
  html() {
    let html = '';
    if (AppState.netHint) {
      html += `<div class="banner-note">⚠️ Seeing network errors? The API may block direct browser calls — set a <b>CORS proxy</b> in <a href="#/settings">Settings</a>.</div>`;
    }
    if (AppState.confirmPrompt) {
      html += `<div class="banner-note" style="border-color:rgba(251,191,36,.45)">📸 <b>Instagram confirmation:</b> like our post before
        <span class="ttl" data-cdto="${new Date(AppState.confirmPrompt.until).getTime() || now()}">${AppState.confirmPrompt.until ? fmtDur((new Date(AppState.confirmPrompt.until).getTime() - now()) / 1000) : '—'}</span>
        — <a href="${esc(AppState.confirmPrompt.postUrl || 'https://example.com')}" target="_blank" rel="noopener">Open confirm post ↗</a>
        <span style="display:flex;gap:8px;margin-top:8px"><button class="btn sm ghost" data-act="confirm-dismiss">Dismiss</button></span></div>`;
    }
    html += `
      <div class="seg">
        <button class="${AppState.earnMode === 'single' ? 'active' : ''}" data-act="set-mode" data-mode="single">Single</button>
        <button class="${AppState.earnMode === 'batch' ? 'active' : ''}" data-act="set-mode" data-mode="batch">Batch (fleet)</button>
      </div>
      ${autoCardHtml()}
      <section class="card">
        <div class="card-head"><h3>1 · Pick a service</h3><button class="linkish" data-act="refresh-services">↻ Refresh</button></div>
        ${serviceSelectHtml('earn-service')}
        <div id="svc-meta" class="small muted" style="margin-top:8px">${svcMetaHtml()}</div>
      </section>`;

    const cd = cdEarnRemain();
    if (cd > 0 && AppState.activeServiceId) {
      html += `
        <div class="cd-banner">⏳ Cooldown — polling now answers flood. Next try in
          <span class="ttl" data-cdto="${now() + cd}" data-kind="cd">${fmtDur(cd / 1000)}</span>
        </div>`;
    }

    if (AppState.earnMode === 'single') {
      html += `
        <section class="card">
          <div class="card-head"><h3>2 · Pick account &amp; get order</h3></div>
          <label class="f">Account</label>
          <div id="earn-account-wrap"><select id="earn-account"><option value="__auto">Auto (least recently used)</option><option value="">Loading accounts…</option></select></div>
          <button class="btn primary block" style="margin-top:12px" data-act="get-order" ${cd > 0 || !AppState.activeServiceId ? 'disabled' : ''}>🎯 Get order</button>
          <p class="hint">The order is assigned to this account for <b>10 minutes</b> — do the action and tap Done before it expires.</p>
        </section>`;
    } else {
      html += `
        <section class="card">
          <div class="card-head"><h3>2 · Batch pull (up to 200)</h3></div>
          <label class="f">How many orders</label>
          <input id="batch-count" type="number" min="1" max="200" value="10" inputmode="numeric"/>
          <button class="btn primary block" style="margin-top:12px" data-act="get-batch" ${cd > 0 || !AppState.activeServiceId ? 'disabled' : ''}>⚡ Get orders</button>
          <p class="hint">Server picks your free eligible accounts automatically. Each order is paid separately — same order can appear for several accounts.</p>
        </section>`;
    }

    if (AppState.task) {
      const t = AppState.task;
      const until = t.issuedAt + TTL;
      html += `
        <section class="card task">
          <div class="task-top">
            <span class="badge platform">${esc(t.platform || '')}</span>
            <span class="badge action">${esc(t.action || 'task')}</span>
            <span class="ttl" data-cdto="${until}" data-kind="ttl">${fmtDur((until - now()) / 1000)}</span>
          </div>
          <div class="task-reward">${fmtUSD(t.reward)}</div>
          <div class="task-acc">@${esc(t.account)} · ${esc(host(t.url))}</div>
          <div class="task-actions">
            <a class="btn primary" href="${esc(t.url)}" target="_blank" rel="noopener">🔗 Open</a>
            <button class="btn success" data-act="task-done">✓ Done</button>
          </div>
          <div class="task-secondary">
            <button class="linkish" data-act="task-skip">Skip (can't do it)</button>
            <button class="linkish" data-act="task-broken">Report broken link</button>
          </div>
          <p class="hint">Open → do the <b>${esc(t.action || 'action')}</b> with this account → tap ✓ Done. Next order pulls instantly with the next free account.</p>
        </section>`;
    } else if (AppState.earnMode === 'single' && AppState.activeServiceId) {
      html += `<div class="empty card">No active order — tap <b>Get order</b> above to pull work 🎯</div>`;
    }

    if (AppState.earnMode === 'batch' && AppState.queue.length) {
      const working = AppState.queue.filter(q => q.status === 'working').length;
      html += `
        <section class="card">
          <div class="card-head"><h3>Queue · ${AppState.queue.length} order${AppState.queue.length === 1 ? '' : 's'}</h3><button class="linkish" data-act="clear-finished">Clear finished</button></div>
          <p class="hint" style="margin:0 0 6px">${working} working — open each link, do the action, tap Done (each Done reports &amp; pays).</p>
          ${AppState.queue.map((q, i) => queueItemHtml(q, i)).join('')}
        </section>`;
    }
    return html;
  },
  async after() {
    try { await ensureServices(); } catch (e) { AppState.servicesErr = e; }
    const svc = serviceById(AppState.activeServiceId);
    if (svc) {
      try {
        const list = eligibleAccounts(await ensureAccountsFor(svc.platform));
        const wrap = $('#earn-account-wrap');
        if (wrap) {
          const opts = ['<option value="__auto">Auto (least recently used)</option>']
            .concat(list.map(a => `<option value="${esc(a.username)}">@${esc(a.username)} · ${a.tasks_completed || 0} done</option>`));
          wrap.innerHTML = `<select id="earn-account">${opts.join('')}</select>`;
          $('#earn-account').value = AppState.earnAccount;
          $('#earn-account').addEventListener('change', (e) => {
            AppState.earnAccount = e.target.value; saveSettings();
          });
        }
      } catch (e) { handleApiError(e); }
    }
    const stamp = AppState.servicesAt + ':' + Object.keys(AppState.accByPlatform).map(k => AppState.accByPlatform[k].at).join(',');
    if (AppState.route === 'earn' && stamp !== _earnStamp) { _earnStamp = stamp; render(); }
  },
};

function serviceSelectHtml(id) {
  const groups = {};
  AppState.services.forEach(s => { (groups[s.platform] = groups[s.platform] || []).push(s); });
  let opts = `<option value="" ${!AppState.activeServiceId ? 'selected' : ''}>— select a service —</option>`;
  Object.keys(groups).sort().forEach(p => {
    opts += `<optgroup label="${esc(p)}">` + groups[p].map(s =>
      `<option value="${s.service_id}" ${Number(s.service_id) === Number(AppState.activeServiceId) ? 'selected' : ''}>${esc(s.name)} · ${fmtUSD(s.reward)} · ${s.available || 0} open</option>`
    ).join('') + '</optgroup>';
  });
  if (!AppState.services.length) opts += '<option value="" disabled>' + (AppState.token ? 'Loading services…' : 'Add API token first') + '</option>';
  return `<select id="${id}" data-change="svc-change">${opts}</select>`;
}

function svcMetaHtml() {
  const s = serviceById(AppState.activeServiceId);
  if (!s) return 'Pick a service to see reward & open orders.';
  return `reward <b>${fmtUSD(s.reward)}</b> · <b>${s.available || 0}</b> open orders · pause <b>${s.delay || 0}s</b> between actions on one account`;
}

function queueItemHtml(q, i) {
  return `
    <div class="q-item ${q.status === 'done' ? 'done' : ''}">
      <div class="q-top">
        <span class="badge action">${esc(q.action || '')}</span>
        <span class="q-reward">+${fmtUSD(q.reward)}</span>
      </div>
      <div class="task-url" style="margin:8px 0 0">
        <span class="u">${esc(host(q.url))} · <code>@${esc(q.account)}</code></span>
        <a class="btn sm" href="${esc(q.url)}" target="_blank" rel="noopener">Open ↗</a>
      </div>
      ${q.status === 'working' ? `
        <div class="q-actions">
          <button class="btn success sm" data-act="batch-done" data-idx="${i}">✓ Done</button>
          <button class="btn ghost sm" data-act="batch-skip" data-idx="${i}">Skip</button>
        </div>` : `<div class="subline">${q.status === 'done' ? '✓ paid' : q.status}</div>`}
    </div>`;
}

async function currentEarnAccount(svc) {
  const val = AppState.earnAccount;
  if (val && val !== '__auto') return val;
  const list = eligibleAccounts(await ensureAccountsFor(svc.platform));
  if (!list.length) throw new ApiError('account_not_linked');
  const sorted = list.slice().sort((a, b) => {
    const ta = a.last_task_at ? new Date(String(a.last_task_at).replace(' ', 'T')).getTime() || 0 : 0;
    const tb = b.last_task_at ? new Date(String(b.last_task_at).replace(' ', 'T')).getTime() || 0 : 0;
    return ta - tb;
  });
  return sorted[0].username;
}

async function fetchSingleOrder() {
  const svcId = Number(AppState.activeServiceId);
  if (!svcId) return toast('Pick a service first.', 'info');
  const svc = serviceById(svcId);
  if (!svc) return toast('Service not found — refresh services.', 'error');
  setBusy('[data-act="get-order"]', true);
  try {
    const acc = await currentEarnAccount(svc);
    const data = await api('/getOrder', { params: { service_id: svcId, account_identity: acc } });
    const r = data.response || {};
    if (!r.id) throw new ApiError('server_error');
    AppState.task = {
      order_id: r.id, url: r.url, account: acc, reward: r.reward || svc.reward,
      service_id: svcId, platform: r.platform || svc.platform, action: r.action || svc.action,
      issuedAt: now(),
    };
    AppState.earnAccount = acc; saveSettings();
    toast('Order assigned — you have 10 minutes ⏱', 'info');
    render();
  } catch (e) {
    if (e.code === 'empty') setCdService(svcId, e.retryAfter || 60);
    if (e.code === 'flood' && e.retryAfter) setCdService(svcId, e.retryAfter);
    handleApiError(e);
    render();
  }
}

async function completeSingleTask() {
  const t = AppState.task;
  if (!t) return;
  setBusy('[data-act="task-done"]', true);
  try {
    const d = await api('/check', { params: { order_id: t.order_id, account_identity: t.account } });
    const reward = (d && d.reward !== undefined) ? d.reward : t.reward;
    const onCheck = d && d.status === 'on_check';
    addEarning('task', reward, { order_id: t.order_id, account: t.account, service_id: t.service_id, platform: t.platform, action: t.action, onCheck });
    if (t.auto && AppState.auto.running) {
      AppState.auto.stats.done++;
      AppState.auto.stats.earned += Number(reward) || 0;
      autoLog((onCheck ? '⏳ on check · ' : '✓ paid ') + fmtUSD(reward) + ' · @' + t.account, onCheck ? 'warn' : 'ok');
    }
    if (onCheck) {
      celebrate('⏳ on check');
      toast('Instagram action reported — paid once our check sees it (likes: minutes, follows: hours).', 'info');
    } else {
      celebrate('+' + fmtUSD(reward));
      toast('Paid ' + fmtUSD(reward) + ' instantly ✓', 'success');
    }
    AppState.task = null;
    if (AppState.autoNext) {
      render();
      const svc = serviceById(t.service_id);
      const waitMs = Math.max(((svc && svc.delay) || 0) * 1000, 1500);
      setTimeout(fetchSingleOrder, waitMs);
    } else render();
  } catch (e) {
    if (e.code === 'order_not_taken' || e.code === 'completion_not_registered') AppState.task = null;
    handleApiError(e);
    render();
  }
}

async function releaseSingleTask(kind) {
  const t = AppState.task;
  if (!t) return;
  try {
    await api(kind === 'cancel' ? '/cancel' : '/ignore', { params: { order_id: t.order_id, account_identity: t.account } });
    toast(kind === 'cancel' ? 'Reported broken & released.' : 'Skipped — slot freed.', 'info');
  } catch (e) { handleApiError(e, { silent: e.code === 'order_not_taken' }); }
  AppState.task = null;
  render();
}

async function fetchBatch() {
  const svcId = Number(AppState.activeServiceId);
  if (!svcId) return toast('Pick a service first.', 'info');
  const count = Math.min(200, Math.max(1, Number(($('#batch-count') || {}).value) || 10));
  setBusy('[data-act="get-batch"]', true);
  try {
    const d = await api('/getOrders', { method: 'POST', body: { service_id: svcId, count } });
    const items = (d.orders || []).map(o => ({
      order_id: o.order_id, url: o.url, account: o.account, reward: o.reward,
      service_id: svcId, issuedAt: now(), status: 'working',
    }));
    if (!items.length) toast('No orders issued.', 'info');
    const seen = new Set(AppState.queue.map(q => q.order_id + '|' + q.account));
    items.forEach(it => { if (!seen.has(it.order_id + '|' + it.account)) AppState.queue.push(it); });
    if (items.length) toast(items.length + ' order' + (items.length === 1 ? '' : 's') + ' pulled — 10 min TTL ⏱', 'info');
    render();
  } catch (e) {
    if (e.code === 'empty') setCdService(svcId, e.retryAfter || 60);
    handleApiError(e);
    render();
  }
}

async function batchDone(idx) {
  const it = AppState.queue[idx];
  if (!it) return;
  setBusy(`[data-act="batch-done"][data-idx="${idx}"]`, true);
  try {
    const d = await api('/report', { method: 'POST', body: { reports: [{ order_id: it.order_id, account: it.account }] } });
    const res = (d.results || [])[0] || {};
    if (res.ok) {
      const reward = res.reward !== undefined ? res.reward : it.reward;
      const onCheck = res.status === 'on_check';
      addEarning('task', reward, { order_id: it.order_id, account: it.account, service_id: it.service_id, action: 'batch', onCheck });
      if (onCheck) { celebrate('⏳ on check'); toast('Instagram action on check — paid once seen ⏳', 'info'); }
      else { celebrate('+' + fmtUSD(reward)); }
      it.status = 'done';
    } else {
      toast(errText(res.error), 'error');
      if (res.error === 'order_not_taken' || res.error === 'completion_not_registered') it.status = 'expired';
    }
  } catch (e) { handleApiError(e); }
  render();
}
async function batchSkip(idx) {
  const it = AppState.queue[idx];
  if (!it) return;
  try { await api('/ignore', { params: { order_id: it.order_id, account_identity: it.account } }); } catch (e) {}
  AppState.queue.splice(idx, 1);
  render();
}

function setBusy(sel, on) {
  const el = $(sel);
  if (!el) return;
  if (on) { el.dataset.label = el.textContent; el.textContent = 'Working…'; el.classList.add('busy'); el.disabled = true; }
  else { el.classList.remove('busy'); el.disabled = false; if (el.dataset.label) el.textContent = el.dataset.label; }
}

/* ============================================================
   AUTO MODE — auto-pull loop (pulls orders, you perform the actions,
   live: pulls orders + you perform the action + auto continues)
   ============================================================ */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function autoCardHtml() {
  const A = AppState.auto;
  const stats = A.running || A.stats.pulled
    ? `<span>⏱ ${fmtDur((now() - (A.startedAt || now())) / 1000)}</span><span>⬇ ${A.stats.pulled}</span><span>✓ ${A.stats.done}</span><span class="earned">+${fmtUSD(A.stats.earned)}</span>`
    : '<span>idle</span>';
  return `
    <section class="card">
      <div class="card-head"><h3>🤖 Auto console</h3><span class="auto-stats" id="auto-stats">${stats}</span></div>
      <button class="btn ${A.running ? 'danger' : 'primary'} block" data-act="auto-toggle">${A.running ? '⏹ Stop auto run' : '▶ Start auto run'}</button>
      <div id="auto-log" class="auto-log">${A.log.length ? A.log.map((l) => `<div class="log-line ${l.cls}"><span>${new Date(l.t).toLocaleTimeString('en-GB')}</span>${esc(l.msg)}</div>`).join('') : '<div class="log-line">Ready. Pick a service, then press Start — orders pull automatically, pace limits & cooldowns respected, Instagram confirm flow handled.</div>'}</div>
      <p class="hint">Orders pull automatically — perform the action on the task card, tap ✓ Done, and the run continues. Stops after 3 empty cooldowns or on error.</p>
    </section>`;
}
function autoLog(msg, cls) {
  const A = AppState.auto;
  A.log.unshift({ t: now(), msg, cls: cls || '' });
  if (A.log.length > 60) A.log.length = 60;
  const box = $('#auto-log');
  if (box) box.innerHTML = A.log.map((l) => `<div class="log-line ${l.cls}"><span>${new Date(l.t).toLocaleTimeString('en-GB')}</span>${esc(l.msg)}</div>`).join('');
}
function autoStatsRender() {
  const el = $('#auto-stats');
  if (!el || !AppState.auto.running) return;
  const A = AppState.auto;
  el.innerHTML = `<span>⏱ ${fmtDur((now() - A.startedAt) / 1000)}</span><span>⬇ ${A.stats.pulled}</span><span>✓ ${A.stats.done}</span><span class="earned">+${fmtUSD(A.stats.earned)}</span>`;
}
function restAccount(u, sec) {
  const A = AppState.auto;
  A.rest = A.rest || {};
  A.rest[u] = now() + (Number(sec) || 600) * 1000;
}
async function ensureLimits(force) {
  if (!force && AppState.limitsCache && now() - AppState.limitsCache.at < 60e3) return AppState.limitsCache.data;
  const d = await api('/accounts/limits');
  AppState.limitsCache = { at: now(), data: d };
  return d;
}
async function pickAutoAccount(s) {
  const list = eligibleAccounts(await ensureAccountsFor(s.platform));
  if (!list.length) return { error: 'no_accounts' };
  const A = AppState.auto;
  A.rest = A.rest || {};
  const rest = A.rest;
  const usable = list.filter((a) => !((rest[a.username] || 0) > now()));
  if (!usable.length) {
    const soon = Math.min.apply(null, list.map((a) => rest[a.username] || (now() + 60e3)));
    return { error: 'all_resting', waitMs: Math.max(1000, Math.min(soon - now(), 60e3)) };
  }
  /* round-robin: never hammer the same account twice in a row */
  A.rot = A.rot || 0;
  const order = usable.map((_, i) => usable[(A.rot + i) % usable.length]);
  const igPace = s.platform === 'instagram' && (s.action === 'like' || s.action === 'follow');
  if (igPace) {
    try {
      const lim = await ensureLimits();
      const byName = {};
      (lim.accounts || []).forEach((a) => { byName[a.username] = a; });
      for (const cand of order) {
        const L = byName[cand.username];
        if (!L) break; /* limits missing for it — treat as free */
        if (L.rest_until) { restAccount(cand.username, 1800); continue; }
        const x = L[s.action];
        if (x && x.wait > 0) { restAccount(cand.username, Math.min(x.wait, 3600)); continue; }
        if (x && x.limit) { restAccount(cand.username, 600); continue; }
        A.rot = (A.rot + 1) % usable.length;
        return { username: cand.username };
      }
      return { error: 'all_resting', waitMs: 30e3 };
    } catch (e) { /* limits endpoint unavailable — rotate freely below */ }
  }
  const pick = order[0];
  A.rot = (A.rot + 1) % usable.length;
  return { username: pick.username };
}
async function handleAutoConfirm(s, e) {
  const conf = (e.data && e.data.confirm) || {};
  autoLog('📸 Instagram confirm needed · state ' + (conf.state || 'none') + ' · how ' + (conf.how || '?'), 'warn');
  try {
    if (conf.how === 'post' && conf.post_url) {
      AppState.confirmPrompt = { postUrl: conf.post_url, until: conf.until };
      autoLog('🔗 like our confirm post before ' + (conf.until || 'the deadline'), 'warn');
      render();
      return;
    }
    const c = await api('/accounts/confirm', { params: { post: '1' } });
    const acc = (c.accounts || []).find((x) => x.how === 'post') || (c.accounts || [])[0];
    if (acc && acc.how === 'post') {
      AppState.confirmPrompt = { postUrl: acc.post_url, until: acc.until };
      autoLog('🔗 confirm post given — like it before ' + (acc.until || 'the deadline'), 'warn');
      render();
    } else if (acc && acc.how === 'like_task') {
      autoLog('confirm via a like task — pulling a like for @' + acc.username + ' next', 'info');
      AppState.earnAccount = acc.username;
    } else {
      autoLog('confirm: ' + errText('confirm_unavailable'), 'warn');
    }
  } catch (err) {
    autoLog('confirm: ' + errText(err.code, err.retryAfter), 'bad');
  }
}
async function autoToggle() {
  const A = AppState.auto;
  if (A.running) {
    A.running = false;
    autoLog('⏹ Stopped by user', 'warn');
    render();
    return;
  }
  if (!AppState.activeServiceId) return toast('Pick a service first — the auto run works one service at a time.', 'info');
  A.running = true;
  A.pumping = false;
  A.startedAt = now();
  A.stats = { pulled: 0, done: 0, earned: 0 };
  A.rest = {};
  autoLog('▶ Auto run started · service #' + AppState.activeServiceId + ' · live (you do the actions)', 'ok');
  render();
  autoPump();
}
async function autoPump() {
  const A = AppState.auto;
  if (A.pumping) return;
  A.pumping = true;
  let fullCooldowns = 0;
  let popWarned = false;
  while (A.running) {
    const s = serviceById(AppState.activeServiceId);
    if (!s) { autoLog('No service selected — stopped', 'bad'); break; }
    const pick = await pickAutoAccount(s);
    if (pick.error) {
      if (pick.error === 'no_accounts') {
        autoLog('No eligible accounts on ' + s.platform + ' — stopped. Add accounts first.', 'bad');
        break;
      }
      autoLog('all accounts resting — next attempt in ' + fmtDur((pick.waitMs || 30000) / 1000), 'warn');
      await sleep(pick.waitMs || 30000);
      if (!A.running) break;
      continue;
    }
    const acc = pick.username;
    try {
      const d = await api('/getOrder', { params: { service_id: s.service_id, account_identity: acc } });
      const r = d.response;
      fullCooldowns = 0;
      AppState.task = {
        order_id: r.id, url: r.url, account: acc, reward: r.reward || s.reward,
        service_id: s.service_id, platform: r.platform || s.platform, action: r.action || s.action,
        issuedAt: now(), auto: true,
      };
      A.stats.pulled++;
      autoLog('#' + r.id + ' → @' + acc + ' · ' + fmtUSD(r.reward || s.reward), 'ok');
      render();
      if (AppState.autoOpen) {
        const win = window.open(r.url, '_blank');
        if (!win && !popWarned) { popWarned = true; autoLog('popup blocked — allow popups for auto-open, or tap Open on the card', 'warn'); }
      }
      let waited = 0;
      while (A.running && AppState.task && AppState.task.order_id === r.id && waited < 590e3) {
        await sleep(700);
        waited += 700;
      }
      if (AppState.task && AppState.task.order_id === r.id) {
        autoLog('#' + r.id + ' TTL expired — released', 'warn');
        try { await api('/ignore', { params: { order_id: r.id, account_identity: acc } }); } catch (e) {}
        AppState.task = null;
      }
      if (!A.running) break;
      await sleep(400); /* tiny breath — next pull uses the NEXT account */
    } catch (e) {
      const code = e && e.code;
      if (code === 'empty' || code === 'flood') {
        const raMs = (e.retryAfter || 60) * 1000;
        /* Account-scoped cooldown: rest this account, rotate to the next one RIGHT
           AWAY (the docs: keep asking with your other accounts). Only when every
           account is cooled do we actually wait — that's a real empty pool. */
        restAccount(acc, Math.min(raMs, 90e3) / 1000);
        autoLog('@' + acc + (code === 'empty' ? ' cooled' : ' pacing') + ' ' + fmtDur(Math.min(raMs, 90e3) / 1000) + ' — rotating', 'warn');
        await sleep(300);
        const list = await ensureAccountsFor(s.platform).catch(() => []);
        const rest = A.rest || {};
        const anyFree = eligibleAccounts(list).some((a) => !((rest[a.username] || 0) > now()));
        if (!anyFree) {
          fullCooldowns++;
          const waitMs = Math.min(raMs, 60e3);
          autoLog('whole pool cooled — waiting ' + fmtDur(waitMs / 1000) + (fullCooldowns >= 2 ? ' · stopping after this' : ''), 'warn');
          await sleep(waitMs);
          if (fullCooldowns >= 2) { autoLog('No orders available — auto stop', 'bad'); break; }
        }
      } else if (code === 'account_not_confirmed') {
        await handleAutoConfirm(s, e);
        restAccount(acc, 300); /* rotate; this account confirms meanwhile */
        await sleep(300);
      } else if (code === 'account_limit' || code === 'account_paused') {
        autoLog('@' + (acc || '?') + ' over pace — resting ' + ((e.retryAfter || 600) / 60 | 0) + 'min, rotating', 'warn');
        restAccount(acc, e.retryAfter || 600);
        await sleep(300);
      } else if (code === 'account_check_pending' || code === 'account_check_failed') {
        autoLog('account check: ' + errText(code) + ' — stopped', 'bad');
        break;
      } else if (code === 'no_token') {
        autoLog('No API token — stopped. Add your key in Settings.', 'bad');
        break;
      } else {
        autoLog('error: ' + errText(code, e.retryAfter), 'bad');
        await sleep(3000);
      }
    }
  }
  A.running = false;
  A.pumping = false;
  autoLog('■ Auto run ended · ' + A.stats.done + ' done · ' + fmtUSD(A.stats.earned) + ' earned', 'info');
  if (AppState.route === 'earn') render();
}

/* ============================================================
   PAGE: limits (Instagram pace)
   ============================================================ */
routes.limits = {
  html() {
    return `
      <section class="card">
        <div class="card-head"><h3>Instagram pace limits</h3><button class="linkish" data-act="limits-refresh">↻ Refresh</button></div>
        <div id="limits-body"><div class="empty">Loading…</div></div>
      </section>
      <p class="hint">Each Instagram account has an hourly & daily pace for likes and follows (half during the first week). The auto run plans by these — accounts over pace get <code>account_limit</code>/<code>account_paused</code> and rest.</p>`;
  },
  async after() {
    try { await loadLimits(); } catch (e) { handleApiError(e); }
  },
};

async function loadLimits() {
  const d = await api('/accounts/limits');
  AppState.limitsCache = { at: now(), data: d };
  renderLimits(d);
}
function limBar(label, x) {
  if (!x) return '';
  const pct = x.cap ? Math.min(100, Math.round((x.used / x.cap) * 100)) : 0;
  return `<div class="lim-cap"><b>${label}</b><div class="tr-progress"><i style="width:${pct}%"></i></div><span>${x.used}/${x.cap} · ${pct}%</span></div>`;
}
function renderLimits(d) {
  const box = $('#limits-body');
  if (!box) return;
  const list = (d && d.accounts) || [];
  if (!d || d.limited === false || !list.length) {
    box.innerHTML = '<div class="empty">No pace limits right now — accounts can work freely.</div>';
    return;
  }
  box.innerHTML = list.map((a) => {
    const rest = a.rest_until ? `<span class="badge warn">resting until ${esc(String(a.rest_until))}</span>` : '';
    return `
      <div class="lim-row">
        <div class="row-line" style="border:none;padding:0">
          <div class="username">@${esc(a.username)} ${a.warmup ? '<span class="badge info">warmup</span>' : ''} ${rest}</div>
          <span class="badge ok">wait ${a.like && a.like.wait ? a.like.wait + 's' : '0s'}</span>
        </div>
        ${limBar('like / hour', a.like && a.like.hour)}
        ${limBar('like / day', a.like && a.like.day)}
        ${limBar('follow / hour', a.follow && a.follow.hour)}
        ${limBar('follow / day', a.follow && a.follow.day)}
      </div>`;
  }).join('') || '<div class="empty">No Instagram accounts linked.</div>';
}

/* ============================================================
   PAGE: services
   ============================================================ */
routes.services = {
  html() {
    return `
      <section class="card">
        <div class="card-head"><h3>All services</h3><button class="linkish" data-act="refresh-services">↻ Refresh</button></div>
        <input class="search" id="svc-search" placeholder="Search name / platform / action…"/>
        <div class="chips" id="svc-chips"></div>
        <div id="svc-list"></div>
      </section>
      <div class="footer-note">service_id from this list is what the order methods use · reward is per completed action (USD)</div>`;
  },
  async after() {
    try { await ensureServices(); } catch (e) { AppState.servicesErr = e; handleApiError(e); }
    renderServiceList();
  },
};

let svcChip = 'all';
function renderServiceList() {
  const wrap = $('#svc-list'); if (!wrap) return;
  const search = $('#svc-search');
  if (search && !search.dataset.bound) {
    search.dataset.bound = '1';
    search.addEventListener('input', renderServiceList);
  }
  const q = (($('#svc-search') || {}).value || '').toLowerCase();
  const services = AppState.services;
  const platforms = ['all'].concat(Array.from(new Set(services.map(s => s.platform))).sort());
  const chips = $('#svc-chips');
  if (chips) {
    chips.innerHTML = platforms.map(p =>
      `<button class="chip ${svcChip === p ? 'active' : ''}" data-act="svc-chip" data-p="${esc(p)}">${esc(p)}</button>`).join('');
  }
  if (!services.length) {
    wrap.innerHTML = `<div class="empty">${AppState.servicesErr ? esc(errText(AppState.servicesErr.code || '')) : (AppState.token ? 'Loading…' : 'Add your API token in Settings first.')}</div>`;
    return;
  }
  const rows = services.filter(s =>
    (svcChip === 'all' || s.platform === svcChip) &&
    (!q || (s.name + ' ' + s.platform + ' ' + s.action).toLowerCase().includes(q)));
  wrap.innerHTML = rows.length ? rows.map(s => `
    <div class="svc-row">
      <div class="svc-main">
        <div class="svc-name">${esc(s.name)}</div>
        <div class="svc-meta"><span>#${s.service_id}</span><span>${esc(s.platform)} · ${esc(s.action)}</span><span>${s.available || 0} open</span><span>${s.delay || 0}s delay</span></div>
      </div>
      <div class="svc-reward">${fmtUSD(s.reward)}</div>
      <button class="btn sm primary" data-act="use-service" data-id="${s.service_id}">Use</button>
    </div>`).join('') : '<div class="empty">No services match.</div>';
}
function filterServices() { renderServiceList(); }

/* ============================================================
   PAGE: accounts
   ============================================================ */
routes.accounts = {
  html() {
    let html = '';
    if (!AppState.token) html += `<div class="banner-note">Add your API token in <a href="#/settings">Settings</a> first — then link your accounts here.</div>`;
    html += `
      <section class="card">
        <div class="card-head"><h3>Link accounts</h3><span class="small muted">${AppState.accountsTotal ? fmtNum(AppState.accountsTotal) + ' active' : ''}</span></div>
        <form data-form="add-accounts">
          <label class="f">Platform</label>
          <select name="platform">
            ${['instagram', 'tiktok', 'twitter', 'youtube', 'telegram', 'facebook', 'twitch', 'discord'].map(p => `<option value="${p}">${p}</option>`).join('')}
          </select>
          <label class="f">Usernames — one per line (name, @name or profile URL, up to 1000)</label>
          <textarea name="usernames" placeholder="user_one&#10;@user_two&#10;https://www.instagram.com/user_three"></textarea>
          <label class="f">Country (optional — 2 letters, e.g. BD / US; applies to all lines)</label>
          <input name="country" placeholder="BD" maxlength="2" style="text-transform:uppercase"/>
          <button class="btn primary block" style="margin-top:12px" type="submit">➕ Add accounts</button>
        </form>
        <div id="add-result"></div>
      </section>
      <section class="card">
        <div class="card-head"><h3>Your accounts</h3><button class="linkish" data-act="accounts-refresh">↻</button></div>
        <div class="filters">
          <select data-change="accounts-filter" id="acc-f-platform">
            <option value="">All platforms</option>
            ${['instagram', 'tiktok', 'twitter', 'youtube', 'telegram', 'facebook', 'twitch', 'discord'].map(p => `<option value="${p}" ${AppState.accFilterPlatform === p ? 'selected' : ''}>${p}</option>`).join('')}
          </select>
          <select data-change="accounts-filter" id="acc-f-status">
            ${['active', 'unlinked', 'banned'].map(s => `<option value="${s}" ${(AppState.accFilterStatus || 'active') === s ? 'selected' : ''}>${s}</option>`).join('')}
          </select>
        </div>
        <div id="acc-list"><div class="empty">Loading…</div></div>
        <button class="btn ghost block" style="margin-top:10px" data-act="accounts-loadmore" id="acc-more" hidden>Load more</button>
      </section>
      <p class="hint">check badges: <span class="badge ok">passed</span> gets orders · <span class="badge warn">pending</span> wait · <span class="badge bad">failed</span> never gets orders · <span class="badge info">skipped</span> platform not checkable. Re-adding the same usernames re-queues checks.</p>`;
    return html;
  },
  async after() {
    if (AppState.token) loadAccountsPage(true).catch(e => handleApiError(e)).then(() => refreshIgConfirm());
  },
};

/* Instagram confirm states (none / waiting / checking / failed / confirmed) */
async function refreshIgConfirm(force) {
  if (!AppState.token) return;
  if (!force && AppState.igConfirm && now() - AppState.igConfirm.at < 45e3) return;
  const hasIg = AppState.accounts.some(a => a.platform === 'instagram');
  if (!hasIg) return;
  try {
    const d = await api('/accounts/confirm');
    const byName = {};
    (d.accounts || []).forEach(a => { byName[a.username] = a; });
    AppState.igConfirm = { at: now(), byName };
    renderAccountList();
  } catch (e) { /* confirm endpoint may be off — ignore */ }
}
function igConfirmBadge(u) {
  const c = AppState.igConfirm && AppState.igConfirm.byName[u];
  if (!c) return '';
  const map = { none: ['warn', 'unconfirmed'], waiting: ['warn', 'waiting'], checking: ['info', 'checking'], failed: ['bad', 'confirm failed'], confirmed: ['ok', 'confirmed'] };
  const [cls, label] = map[c.state] || ['info', c.state];
  let extra = '';
  if (c.state === 'waiting' && c.post_url) extra = ` <a class="btn sm primary" style="margin-left:6px" href="${esc(c.post_url)}" target="_blank" rel="noopener">Like confirm post ↗</a>`;
  if (c.state === 'failed') extra = ' <span class="small muted">take a like task to retry</span>';
  return `<span class="badge ${cls}" title="Instagram confirmation">📸 ${label}</span>${extra}`;
}

async function loadAccountsPage(reset) {
  if (!AppState.token) return;
  if (reset) { AppState.accounts = []; AppState.accountsTotal = 0; }
  const data = await api('/accounts', {
    params: {
      page: reset ? 1 : Math.floor(AppState.accounts.length / 100) + 1,
      limit: 100,
      platform: AppState.accFilterPlatform || '',
      status: AppState.accFilterStatus || 'active',
    },
  });
  const list = data.accounts || [];
  AppState.accounts = reset ? list : AppState.accounts.concat(list);
  AppState.accountsTotal = data.total || AppState.accounts.length;
  renderAccountList();
}
function renderAccountList() {
  const wrap = $('#acc-list'); if (!wrap) return;
  const list = AppState.accounts;
  if (!list.length) { wrap.innerHTML = '<div class="empty">No accounts yet — link your fleet above ⬆</div>'; }
  else {
    wrap.innerHTML = list.map(a => `
      <div class="row-line">
        <div style="min-width:0">
          <div class="username">@${esc(a.username)}</div>
          <div class="subline">${esc(a.platform)} · ${fmtNum(a.followers)} followers · ${fmtNum(a.posts)} posts · ${a.tasks_completed || 0} tasks · last ${timeAgo(a.last_task_at ? new Date(String(a.last_task_at).replace(' ', 'T')).getTime() : 0)}</div>
          <div class="pill-row">
            <span class="badge ${a.check_status === 'passed' ? 'ok' : a.check_status === 'failed' ? 'bad' : a.check_status === 'pending' ? 'warn' : 'info'}">${esc(a.check_status)}</span>
            ${a.platform === 'instagram' ? igConfirmBadge(a.username) : ''}
            ${a.status !== 'active' ? `<span class="badge bad">${esc(a.status)}</span>` : ''}
            ${a.check_reason ? `<span class="badge bad">${esc(String(a.check_reason).split(':')[0])}</span>` : ''}
          </div>
        </div>
        <button class="btn sm danger" data-act="unlink-account" data-u="${esc(a.username)}" data-p="${esc(a.platform)}">Unlink</button>
      </div>`).join('');
  }
  const more = $('#acc-more');
  if (more) more.hidden = AppState.accounts.length >= AppState.accountsTotal;
}

/* ============================================================
   PAGE: traffic
   ============================================================ */
routes.traffic = {
  html() {
    let html = '';
    if (AppState.trafficErr && AppState.trafficErr.code === 'traffic_not_on_key') {
      html += `<div class="banner-note">🚦 Website traffic is not enabled on your key — <a href="https://pr.social/support?do=new&amp;topic=api_key&amp;for=worker" target="_blank" rel="noopener">ask Support</a> to switch it on. Everything else still works.</div>`;
    }
    html += `
      <div class="seg">
        <button class="${AppState.trafficTab === 'orders' ? 'active' : ''}" data-act="traffic-tab" data-tab="orders">Open orders</button>
        <button class="${AppState.trafficTab === 'taken' ? 'active' : ''}" data-act="traffic-tab" data-tab="taken">My work</button>
      </div>
      <div id="traffic-body">${trafficBodyHtml()}</div>
      <p class="hint">Traffic is taken a whole order at a time — no accounts needed. Open the URL from the service's country/source, stay the required seconds, then report your running delivered total. Every report pays instantly; the last one carries <b>done</b>.</p>`;
    return html;
  },
  async after() {
    if (AppState.token) {
      try { await loadTrafficData(); } catch (e) { AppState.trafficErr = e; }
      if (AppState.trafficTab === 'taken') { try { await loadTrafficTaken(); } catch (e) { handleApiError(e); } }
      if (AppState.route === 'traffic') { $('#traffic-body').innerHTML = trafficBodyHtml(); tick(); }
    }
  },
};

function trafficBodyHtml() {
  if (AppState.trafficTab === 'orders') {
    const sel = `<select data-change="traffic-filter">
      <option value="">All traffic services</option>
      ${AppState.trafficServices.map(s => `<option value="${s.service_id}" ${String(AppState.trafficServiceFilter) === String(s.service_id) ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
    </select>`;
    const rows = AppState.trafficOrders.length ? AppState.trafficOrders.map(o => {
      const s = AppState.trafficServices.find(x => Number(x.service_id) === Number(o.service_id)) || {};
      return `
        <div class="row-line">
          <div style="min-width:0">
            <div class="username" style="font-size:13px">${esc(s.name || ('service #' + o.service_id))}</div>
            <div class="subline">${esc(host(o.url))} · ${fmtNum(o.quantity)} visits · ${s.seconds ? s.seconds + 's/page · ' : ''}${s.rate_per_1000 ? '$' + s.rate_per_1000 + '/1k' : ''}</div>
          </div>
          <button class="btn sm primary" data-act="traffic-take" data-id="${o.order_id}">Take</button>
        </div>`;
    }).join('') : '<div class="empty">' + (AppState.token ? 'No open orders right now — try Refresh later.' : 'Add API token first.') + '</div>';
    return `<div class="inline-field" style="margin-bottom:8px">${sel}<button class="btn sm" data-act="traffic-refresh">↻</button></div>${rows}`;
  }
  // taken tab
  const rows = AppState.trafficTaken.length ? AppState.trafficTaken.map(o => {
    const qty = Number(o.quantity) || 0;
    const del = Number(o.delivered) || 0;
    const pct = qty > 0 ? Math.min(100, Math.round((del / qty) * 100)) : 0;
    return `
      <div class="q-item" style="margin-top:12px">
        <div class="q-top"><span class="badge info">#${o.order_id}</span><span class="q-reward">${del}/${qty} visits</span></div>
        <div class="task-url" style="margin:8px 0 0">
          <span class="u">${esc(host(o.url))}</span>
          <a class="btn sm" href="${esc(o.url)}" target="_blank" rel="noopener">Open ↗</a>
        </div>
        <div class="tr-progress"><i style="width:${pct}%"></i></div>
        <div class="inline-field">
          <input type="number" min="0" inputmode="numeric" placeholder="TOTAL delivered so far" data-tr-delivered="${o.order_id}" value="${del || ''}"/>
          <button class="btn sm primary" data-act="traffic-report" data-id="${o.order_id}">Report</button>
        </div>
        <div class="checkline"><input type="checkbox" data-tr-done="${o.order_id}"/> <span>finished everything — close the order (done)</span></div>
        <div style="margin-top:10px"><button class="btn sm danger" data-act="traffic-release" data-id="${o.order_id}">Release back to pool</button></div>
      </div>`;
  }).join('') : '<div class="empty">Nothing taken yet — grab orders from the Open orders tab.</div>';
  return `<div style="display:flex;justify-content:flex-end;margin-bottom:6px"><button class="linkish btn sm ghost" data-act="traffic-refresh">↻ Refresh</button></div>${rows}`;
}

async function trafficTake(id) {
  setBusy(`[data-act="traffic-take"][data-id="${id}"]`, true);
  try {
    const d = await api('/traffic/take', { method: 'POST', body: { order_ids: [Number(id)] } });
    const r = (d.results || [])[0] || {};
    if (r.ok) { toast('Order #' + id + ' is yours — deliver & report 🚚', 'success'); AppState.trafficTab = 'taken'; saveSettings(); await loadTrafficData(true); await loadTrafficTaken(); }
    else { toast(errText(r.error), 'error'); await loadTrafficData(true); }
  } catch (e) { handleApiError(e); }
  if (AppState.route === 'traffic') render();
}
async function trafficReport(id) {
  const inp = $(`[data-tr-delivered="${id}"]`);
  const doneEl = $(`[data-tr-done="${id}"]`);
  const delivered = Number(inp && inp.value);
  if (!delivered && delivered !== 0) return toast('Enter the total delivered count.', 'info');
  setBusy(`[data-act="traffic-report"][data-id="${id}"]`, true);
  try {
    const body = { order_id: Number(id), delivered };
    if (doneEl && doneEl.checked) body.done = true;
    const d = await api('/traffic/report', { method: 'POST', body: { reports: [body] } });
    const r = (d.results || [])[0] || {};
    if (r.ok) {
      const earned = Number(r.earned) || 0;
      if (earned > 0) { addEarning('traffic', earned, { order_id: Number(id) }); celebrate('+' + fmtUSD(earned)); }
      toast((r.closed ? 'Order closed ✓' : 'Progress saved ✓') + (earned ? ' · paid ' + fmtUSD(earned) : ''), 'success');
      await loadTrafficTaken(); await loadTrafficData(true);
    } else { toast(errText(r.error), 'error'); }
  } catch (e) { handleApiError(e); }
  if (AppState.route === 'traffic') render();
}
async function trafficRelease(id) {
  if (!confirm('Release order #' + id + ' back to the pool? (What you already reported stays paid.)')) return;
  try {
    await api('/traffic/release', { method: 'POST', body: { order_ids: [Number(id)] } });
    toast('Released.', 'info');
    await loadTrafficTaken(); await loadTrafficData(true);
  } catch (e) { handleApiError(e); }
  if (AppState.route === 'traffic') render();
}

/* ============================================================
   PAGE: history
   ============================================================ */
routes.history = {
  html() {
    const today0 = startOfToday();
    const days = [];
    for (let i = 6; i >= 0; i--) {
      const from = startOfToday() - i * DAY;
      const to = i === 0 ? now() : from + DAY;
      days.push({ from, to, sum: sumRange(from, to), label: new Date(from).toLocaleDateString('en', { weekday: 'short' }).slice(0, 2) });
    }
    const max = Math.max(...days.map(d => d.sum), 0.0001);
    const total = AppState.earnings.reduce((s, e) => s + (e.amount || 0), 0);
    const shown = AppState.earnings.slice(0, 100);
    return `
      <section class="card">
        <div class="card-head"><h3>Last 7 days</h3><span class="small muted">${fmtUSD(sumRange(startOfDaysAgo(6), now()))}</span></div>
        <div class="chart">
          ${days.map(d => `
            <div class="barwrap" title="${fmtUSD(d.sum)}">
              <div class="bar" style="height:${Math.max(3, Math.round((d.sum / max) * 100))}%"></div>
              <div class="day">${d.label}</div>
            </div>`).join('')}
        </div>
      </section>
      <div class="stat-grid">
        <div class="stat"><div class="k">Today</div><div class="v accent">${fmtUSD(sumRange(today0, now()))}</div></div>
        <div class="stat"><div class="k">All time</div><div class="v">${fmtUSD(total)}</div></div>
      </div>
      <section class="card">
        <div class="card-head"><h3>Activity</h3><button class="linkish" data-act="export-csv">⬇ CSV</button></div>
        ${shown.length ? shown.map(historyItemHtml).join('') : '<div class="empty">Nothing yet — your completed tasks & traffic payments appear here.</div>'}
        ${AppState.earnings.length > shown.length ? `<div class="empty small">showing latest ${shown.length} of ${AppState.earnings.length}</div>` : ''}
      </section>`;
  },
};

function exportCsv() {
  const rows = [['time', 'type', 'order_id', 'account', 'platform', 'action', 'amount_usd']];
  AppState.earnings.forEach(e => rows.push([
    new Date(e.ts).toISOString(), e.type, e.order_id || '', e.account || '', e.platform || '', e.action || '', e.amount,
  ]));
  const csv = rows.map(r => r.map(c => '"' + String(c).replace(/"/g, '""') + '"').join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'pr-earn-earnings.csv';
  a.click();
  URL.revokeObjectURL(a.href);
}

/* ============================================================
   PAGE: settings
   ============================================================ */
routes.settings = {
  html() {
    return `
      <section class="card">
        <div class="card-head"><h3>API connection</h3></div>
        <form data-form="settings">
          <label class="f">API token (prsa_…)</label>
          <div class="inline-field">
            <input name="token" type="password" autocomplete="off" spellcheck="false" value="${esc(AppState.token)}" placeholder="prsa_YOUR_API_KEY"/>
            <button class="btn sm" type="button" data-act="toggle-token-vis">👁</button>
          </div>
          <label class="f">CORS proxy (optional — only if you see network errors)</label>
          <input name="proxy" value="${esc(AppState.proxy)}" placeholder="https://corsproxy.io/?url=" spellcheck="false"/>
          <p class="hint">The token is stored only in this browser and sent only to api.pr.social. Prefer a proxy you trust — it would see your token.</p>
          <div class="checkline"><input type="checkbox" name="autonext" ${AppState.autoNext ? 'checked' : ''}/> <span>Auto-fetch the next order after a completed one</span></div>
          <div class="checkline"><input type="checkbox" name="autoopen" ${AppState.autoOpen ? 'checked' : ''}/> <span>Auto-open the target link when an order arrives (allow popups for this site)</span></div>
          <p class="hint">☁️ Hosted on Cloudflare Pages? API calls go through your own /api/v1 proxy automatically — no CORS proxy needed. On other hosts, set a CORS proxy above.</p>
          <label class="f">Theme</label>
          <select name="theme">
            <option value="dark" ${AppState.theme === 'dark' ? 'selected' : ''}>Dark</option>
            <option value="light" ${AppState.theme === 'light' ? 'selected' : ''}>Light</option>
          </select>
          <button class="btn primary block" style="margin-top:14px" type="submit">💾 Save settings</button>
        </form>
        <button class="btn ghost block" style="margin-top:10px" data-act="test-connection">🔌 Test connection</button>
        <div id="test-result"></div>
      </section>
      <section class="card">
        <div class="card-head"><h3>Key &amp; limits</h3></div>
        <div class="kv"><span class="k">Get a key</span><a href="https://pr.social/support?do=new&amp;topic=api_key&amp;for=worker" target="_blank" rel="noopener">Support ticket ↗</a></div>
        <div class="kv"><span class="k">Developer area</span><a href="https://pr.social/worker/key" target="_blank" rel="noopener">pr.social/worker/key ↗</a></div>
        <div class="kv"><span class="k">Rate limit</span><span class="v">60 req/min</span></div>
        <div class="kv"><span class="k">Daily requests</span><span class="v">50,000</span></div>
        <div class="kv"><span class="k">Daily tasks</span><span class="v">25,000</span></div>
        <div class="kv"><span class="k">Max accounts</span><span class="v">500</span></div>
        <div class="kv"><span class="k">Assignment TTL</span><span class="v">600 s</span></div>
        <p class="hint">Limits are per key and can be raised via Support. Need a higher cap? Ask for your key's settings to be increased.</p>
      </section>
      <section class="card">
        <div class="card-head"><h3>Danger zone</h3></div>
        <div style="display:grid;gap:10px">
          <button class="btn danger block" data-act="reset-earnings">Reset local earnings log</button>
          <button class="btn danger block" data-act="clear-all">Clear ALL app data</button>
        </div>
      </section>`;
  },
};

/* ============================================================
   actions & forms
   ============================================================ */
const actions = {
  'nav-go': (el) => go(el.dataset.route),
  'auto-toggle': () => autoToggle(),
  'confirm-dismiss': () => { AppState.confirmPrompt = null; render(); },
  'limits-refresh': () => { loadLimits().catch(e => handleApiError(e)); },
  'open-sheet': () => { $('#sheet').hidden = false; },
  'close-sheet': () => { $('#sheet').hidden = true; },
  'sheet-go': (el) => { $('#sheet').hidden = true; go(el.dataset.route); },
  'theme-toggle': () => {
    AppState.theme = AppState.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = AppState.theme;
    LS.set('theme', AppState.theme);
  },
  'set-mode': (el) => {
    AppState.earnMode = el.dataset.mode; saveSettings(); render();
  },
  'refresh-services': async (el) => {
    try { await ensureServices(true); toast(AppState.services.length + ' services loaded', 'success'); }
    catch (e) { handleApiError(e); }
    render();
  },
  'svc-chip': (el) => { svcChip = el.dataset.p; renderServiceList(); },
  'use-service': (el) => {
    AppState.activeServiceId = Number(el.dataset.id);
    AppState.earnAccount = '__auto'; saveSettings(); go('earn');
  },
  'get-order': () => fetchSingleOrder(),
  'task-done': () => completeSingleTask(),
  'task-skip': () => releaseSingleTask('ignore'),
  'task-broken': () => { if (confirm('Report this link as broken (dead/private)?')) releaseSingleTask('cancel'); },
  'get-batch': () => fetchBatch(),
  'batch-done': (el) => batchDone(Number(el.dataset.idx)),
  'batch-skip': (el) => batchSkip(Number(el.dataset.idx)),
  'clear-finished': () => { AppState.queue = AppState.queue.filter(q => q.status === 'working'); render(); },
  'accounts-refresh': () => loadAccountsPage(true).then(render).catch(e => handleApiError(e)),
  'accounts-loadmore': () => loadAccountsPage(false).catch(e => handleApiError(e)),
  'unlink-account': async (el) => {
    const u = el.dataset.u, p = el.dataset.p;
    if (!confirm('Unlink @' + u + '? It stops receiving orders and can be linked by anyone again.')) return;
    try {
      const d = await api('/accounts/unlink', { method: 'POST', body: { platform: p, usernames: [u] } });
      toast('Unlinked @' + u + (d.not_found && d.not_found.length ? ' (was not active)' : ''), 'success');
      delete AppState.accByPlatform[p];
      await loadAccountsPage(true);
    } catch (e) { handleApiError(e); }
    render();
  },
  'traffic-tab': (el) => { AppState.trafficTab = el.dataset.tab; saveSettings(); render(); },
  'traffic-refresh': async () => {
    try { await loadTrafficData(true); if (AppState.trafficTab === 'taken') await loadTrafficTaken(); }
    catch (e) { AppState.trafficErr = e; }
    if (AppState.route === 'traffic') render();
  },
  'traffic-take': (el) => trafficTake(el.dataset.id),
  'traffic-report': (el) => trafficReport(el.dataset.id),
  'traffic-release': (el) => trafficRelease(el.dataset.id),
  'export-csv': () => exportCsv(),
  'test-connection': async () => {
    const box = $('#test-result');
    box.innerHTML = '<div class="empty">Testing…</div>';
    try {
      const h = await api('/health');
      const mode = window.PR.Api.mode();
      let out = `✓ API up · v${esc(h.version || '?')} · redis ${h.redis === false ? 'down ⚠' : 'ok'}<br>
        connection: ${mode === 'local' ? '☁️ same-origin proxy (Cloudflare — no CORS issues)' : '🌐 direct to api.pr.social'}`;
      if (AppState.token) {
        try {
          const s = await ensureServices(true);
          out += ` · token valid ✓ · ${s.length} services`;
          setNet('ok');
        } catch (e) { out += `<br><span style="color:var(--danger)">✗ ${esc(errText(e.code, e.retryAfter))}</span>`; }
      } else {
        out += ' · <b>no token set yet</b>';
      }
      box.innerHTML = `<div class="banner-note" style="margin-top:10px">${out}</div>`;
    } catch (e) {
      box.innerHTML = `<div class="banner-note" style="margin-top:10px;border-color:rgba(248,113,113,.4)">✗ ${esc(errText(e.code, e.retryAfter))}</div>`;
    }
  },
  'toggle-token-vis': () => {
    const inp = $('form[data-form="settings"] input[name="token"]');
    if (inp) inp.type = inp.type === 'password' ? 'text' : 'password';
  },
  'reset-earnings': () => {
    if (!confirm('Delete the local earnings log? (Balance on PR.SOCIAL is not affected.)')) return;
    AppState.earnings = []; LS.set('earnings', []); toast('Earnings log cleared.', 'info'); render();
  },
  'clear-all': () => {
    if (!confirm('Clear ALL app data (token, accounts cache, earnings)?')) return;
    Object.keys(localStorage).filter(k => k.startsWith('prearn_')).forEach(k => localStorage.removeItem(k));
    location.reload();
  },
  'health-refresh': () => { pingHealth().then(render); },
};

const forms = {
  'settings': (f) => {
    const g = (n) => { const el = f.elements[n]; return el ? el.value : ''; };
    const gc = (n) => { const el = f.elements[n]; return !!el && el.checked; };
    AppState.token = g('token').trim();
    AppState.proxy = g('proxy').trim();
    AppState.theme = g('theme') || 'dark';
    AppState.autoNext = gc('autonext');
    AppState.autoOpen = gc('autoopen');
    saveToken(); saveSettings();
    document.documentElement.dataset.theme = AppState.theme;
    toast('Saved ✓' + (AppState.token ? ' · live API' : ''), 'success');
    pingHealth();
    render();
  },
  'add-accounts': async (f) => {
    const E = f.elements;
    const platform = E.platform.value.trim();
    const lines = E.usernames.value.split('\n').map(s => s.trim()).filter(Boolean).slice(0, 1000);
    const country = (E.country.value || '').trim().toUpperCase();
    const box = $('#add-result');
    if (!lines.length) { box.innerHTML = '<div class="banner-note" style="border-color:rgba(248,113,113,.4);margin-top:10px">Enter at least one username.</div>'; return; }
    const usernames = lines.map(l => country ? { username: l, country } : l);
    const btn = f.querySelector('button[type="submit"]');
    btn.disabled = true; btn.textContent = 'Adding…';
    try {
      const d = await api('/accounts/add', { method: 'POST', body: { platform, usernames } });
      const bits = [];
      if (d.added) bits.push(`✅ added ${d.added}`);
      if (d.reactivated) bits.push(`🔁 reactivated ${d.reactivated}`);
      if (d.already_yours) bits.push(`already yours ${d.already_yours}`);
      if (d.check_queued) bits.push(`🔍 checks queued ${d.check_queued}`);
      box.innerHTML = `
        <div class="banner-note" style="margin-top:10px">${bits.join(' · ') || 'No changes'}<br>
          <span class="small muted">active now ${d.total_active}/${d.max_accounts} · check_mode ${d.check_mode ? 'ON' : 'off'}</span>
        </div>
        ${(d.taken && d.taken.length) ? `<div class="banner-note" style="border-color:rgba(248,113,113,.4);margin-top:8px">⛔ taken by another operator: ${esc(d.taken.join(', '))}</div>` : ''}
        ${(d.invalid && d.invalid.length) ? `<div class="banner-note" style="border-color:rgba(251,191,36,.4);margin-top:8px">⚠ invalid: ${esc(d.invalid.join(', '))}</div>` : ''}
        ${(d.limit_reached && d.limit_reached.length) ? `<div class="banner-note" style="border-color:rgba(251,191,36,.4);margin-top:8px">⚠ cap reached for: ${esc(d.limit_reached.join(', '))}</div>` : ''}
        ${d.check_mode ? '<p class="hint">Accounts must pass the quality check before they get orders — watch the Accounts list below.</p>' : ''}`;
      E.usernames.value = '';
      delete AppState.accByPlatform[platform];
      await loadAccountsPage(true);
    } catch (e) {
      box.innerHTML = `<div class="banner-note" style="border-color:rgba(248,113,113,.4);margin-top:10px">✗ ${esc(errText(e.code, e.retryAfter))}</div>`;
    }
    btn.disabled = false; btn.textContent = '➕ Add accounts';
  },
};

document.addEventListener('click', (e) => {
  if (e.target.closest('#sheet') && !e.target.closest('.sheet')) { $('#sheet').hidden = true; return; }
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const fn = actions[el.dataset.act];
  if (fn) { if (el.closest('#sheet') && el.dataset.act === 'open-sheet') return; fn(el, e); }
});
document.addEventListener('submit', (e) => {
  const f = e.target.closest('[data-form]');
  if (!f) return;
  e.preventDefault();
  const fn = forms[f.dataset.form];
  if (fn) fn(f);
});
document.addEventListener('change', (e) => {
  const el = e.target.closest('[data-change]');
  if (!el) return;
  switch (el.dataset.change) {
    case 'svc-change': {
      AppState.activeServiceId = el.value ? Number(el.value) : null;
      AppState.earnAccount = '__auto'; saveSettings(); render(); break;
    }
    case 'accounts-filter': {
      AppState.accFilterPlatform = $('#acc-f-platform').value;
      AppState.accFilterStatus = $('#acc-f-status').value;
      loadAccountsPage(true).then(render).catch(x => handleApiError(x)); break;
    }
    case 'traffic-filter': {
      AppState.trafficServiceFilter = el.value; saveSettings();
      loadTrafficData(true).then(() => { if (AppState.route === 'traffic') render(); }).catch(x => handleApiError(x));
      break;
    }
  }
});

/* ---------------- ticker ---------------- */
function tick() {
  const t = now();
  let expired = false;
  $$('[data-cdto]').forEach(el => {
    const until = Number(el.dataset.cdto) || 0;
    const s = Math.max(0, Math.ceil((until - t) / 1000));
    el.textContent = fmtDur(s);
    if (el.dataset.kind === 'ttl') el.classList.toggle('hot', s <= 60);
    if (el.dataset.kind === 'cd' && s === 0) expired = true;
  });
  if (expired && (AppState.route === 'earn' || AppState.route === 'traffic')) render();
  autoStatsRender();
}
setInterval(tick, 1000);

/* ---------------- init ---------------- */
document.documentElement.dataset.theme = AppState.theme;
render();
pingHealth();
})();
