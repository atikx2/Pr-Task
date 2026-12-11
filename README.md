# ⚡ PR Earn — Personal Earning Dashboard

A modern, mobile-first earning dashboard for the **[PR.SOCIAL Worker API](https://api.pr.social/docs/worker)**.
Pull orders (follow / like / subscribe / view …), complete them with your own accounts, deliver website traffic, and track your USD earnings — all from your phone.

**🌐 Live app (GitHub Pages):** https://atikx2.github.io/Pr-Task/

---

## ✨ Features

| Tab | What it does |
|---|---|
| **Home** | Today / 7-day / all-time earnings, open-order stats, recent activity feed, live API status |
| **Earn** | Single mode (`/getOrder` → `/check`) and Batch mode (`/getOrders` → `/report`, up to 200 orders). Task cards with target link, account, reward, 10-min TTL countdown, Done / Skip / Broken-link actions, auto-next option |
| **Traffic** | Browse open traffic orders by service, take them (`/traffic/take`), deliver visits, report running totals (`/traffic/report`), release, track progress |
| **Accounts** | Link up to 1000 accounts per call (`/accounts/add`, with optional country), check-status badges (passed / pending / failed / skipped), unlink, filter & paginate |
| **Services** | Full searchable list of every active service with reward, open orders, delay |
| **History** | 7-day earnings chart, activity log, CSV export |
| **Settings** | API token (stored only in your browser), connection test, CORS-proxy fallback, theme, auto-next, limit reference |

Worker-API rules are built in: **600 s assignment TTL** countdown, `retry_after` cooldowns on `empty`/`flood`, idempotent reporting, per-item error handling.

🤖 **Auto Mode (Auto Console)** — one tap in the Earn tab starts an auto-run: orders are pulled automatically for your eligible accounts, pace limits (`/accounts/limits`), `retry_after` cooldowns and the Instagram confirmation flow (`/accounts/confirm`) are respected, and every completion is reported & logged live. It pulls and hands each order to you to perform, then continues automatically after ✓ Done.

📸 **Instagram support per the updated API** — account confirmation states (none / waiting / checking / failed / confirmed) with a confirm-post assistant, `on_check` payout status on likes & follows, pace-limit dashboard (hour/day caps with progress bars), and the new error codes (`account_limit`, `account_paused`, `account_not_confirmed`, `platform_not_allowed`, …).

## ☁️ Deploy on Cloudflare (recommended)

Cloudflare runs the site **and** a tiny Worker (`worker.js`) that proxies API calls to `api.pr.social` server-to-server. The browser talks to its own origin — **no CORS blocks, no third-party proxy, your token goes only through your own worker**. Config lives in `wrangler.jsonc` (static assets = repo root, worker entry = `worker.js`, `.assetsignore` keeps repo internals out of the public bundle).

**New Cloudflare dashboard (Workers):**
1. Push this repo to GitHub (already done) → open **dash.cloudflare.com** → **Workers & Pages → Create application → From Git repository**
2. Select `atikx2/Pr-Task`, project name of your choice (e.g. `pr-task`)
3. Leave the default **Deploy command** (`npx wrangler deploy`) — `wrangler.jsonc` wires everything
4. Deploy → your site is live at `https://<project>.<subdomain>.workers.dev`. Every push auto-deploys.

**Classic Pages flow (if your dashboard still shows Pages):** Workers & Pages → **Pages** → Connect to Git → build command *(empty)*, output directory `/` → the `functions/api/v1/[[path]].js` proxy deploys the same way.

The app works on any static host too (GitHub Pages included): there it calls the API directly, with an optional manual CORS proxy in Settings as fallback. **Test connection** in Settings reports which mode is active (`☁️ same-origin proxy` vs `🌐 direct`).

## 🚀 Getting started

1. **Get an API key** — sign in on [PR.SOCIAL](https://pr.social) and [ask Support](https://pr.social/support?do=new&topic=api_key&for=worker) (ticket topic *API key*). Keys start with `prsa_`.
2. Deploy on Cloudflare (see above) and open the site → **Settings** → paste your token → **Test connection**.
3. **Accounts** tab → add your accounts (they must pass the quality check if `check_mode` is on).
4. **Earn** tab → pick a service → **▶ Start auto run** → orders pull automatically → do the action with the assigned account → tap **✓ Done** → paid instantly 💸

> **Note:** the API issues orders, verifies completions and pays — the actual like/follow action is performed by *you* (or your own automation) with the assigned account.

## 🔧 Tech

- Pure **HTML + CSS + vanilla JS** — no build step, no dependencies; deployable on any static host (GitHub Pages ready, `.nojekyll` included).
- PWA manifest + SVG icon → installable on mobile ("Add to Home Screen").
- Hash-based SPA routing, event-delegated actions, localStorage persistence.

## 🔒 Security

- Your `api_token` never leaves the browser **except** to `https://api.pr.social` (or the optional CORS proxy you configure).
- PR.SOCIAL recommends keeping tokens server-side for large fleets — this app is designed for personal / small-fleet use.
- If your browser hits CORS/network errors calling the API directly, set a trusted CORS proxy in Settings.

## 📚 API reference

Full docs: https://api.pr.social/docs/worker

---
*PR Earn v1.0 — built with ❤️ for PR.SOCIAL workers.*
