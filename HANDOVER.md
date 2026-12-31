# Handover

Everything the new owner needs to run, pay for and repair the S.K. Traders parts site. Values (passwords, keys) are
never written here — only where they live. Items marked **CONFIRM** were not visible from the code and must be filled in
by the person handing over.

## 1. Accounts and services

| Service | What it does | Who should own it | Cost / free-tier limits (verify current pricing) |
|---|---|---|---|
| **Vercel** (team "dweep's projects", project `sg-web`) | Hosts the website + SK-image; builds on every push to GitHub | Business owner's account; developer invited as member | Currently **Hobby (free)**. Hobby is for **non-commercial** use only — a business site should be on **Pro (~US$20/user/month)**. |
| **Supabase** (one project) | Database (products, photos list, sync log), staff logins | Business owner (org owner), developer as member | Free: 500 MB DB, 50k monthly users, 5 GB egress, **no backups**, project pauses after ~7 days with no traffic. Pro ~US$25/month adds daily backups. |
| **Cloudinary** | Stores and resizes product photos | Business owner | Free: 25 credits/month (1 credit ≈ 1 GB storage or 1 GB bandwidth or 1,000 transformations), 10 MB max image upload. |
| **GitHub** (`dweep1128/SG-web`) | Source code; pushes trigger Vercel deploys | Transfer the repo to the business owner's account/org | Free |
| **Domain** | Public web address | Business owner | **CONFIRM** — none connected yet; site runs on `sg-web-bice.vercel.app`. A `.in` domain is ~₹700–1,000/year. |
| **BUSY** (desktop billing software on the shop PC) | Source of items, prices, stock. Its built-in Web Service (port 981) is what the sync reads | Business owner (existing licence) | Existing BUSY licence |
| **Sync machine / server** | Runs `scripts/busy-sync` on a schedule; must reach BUSY on the LAN | Business owner | **CONFIRM** which PC/server and its OS. |
| **Tailscale** | Private network so a remote machine can reach BUSY/SQL Server without opening ports | Business owner | Personal plan free (3 users). **CONFIRM** whether it is in use. |
| **n8n** | Automation/scheduling | Business owner | **CONFIRM** whether it is in use and what it runs. Self-hosted is free; n8n Cloud is paid. Nothing in this repo depends on it. |
| **Healthchecks.io** (recommended) | Emails you when the sync stops pinging | Business owner | Free (20 checks) |

## 2. Environment variables

**Website (Vercel → Project → Settings → Environment Variables, Production + Preview)**

| Name | Purpose |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (or `NEXT_PUBLIC_SUPABASE_ANON_KEY`) | Public Supabase key. Either name works; the publishable one wins |
| `NEXT_PUBLIC_WHATSAPP_NUMBER` | Shop WhatsApp number, digits with country code (`91…`). Empty = WhatsApp buttons disabled |
| `NEXT_PUBLIC_SITE_URL` | Public address for canonical URLs/sitemap, e.g. `https://www.example.in`. Optional |
| `NEXT_PUBLIC_ALLOW_INDEXING` | `true` lets Google index the site. Anything else = hidden from search engines |
| `NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME` | Cloudinary cloud name (SK-image uploads + image URLs) |
| `CLOUDINARY_API_KEY` | Cloudinary API key — server only |
| `CLOUDINARY_API_SECRET` | Cloudinary API secret — server only, **never** `NEXT_PUBLIC_` |

Set automatically by Vercel: `VERCEL_ENV`, `VERCEL_PROJECT_PRODUCTION_URL`.

**Sync machine (`.env` in the repo folder on that machine)**

| Name | Purpose |
|---|---|
| `BUSY_HOST`, `BUSY_PORT` | Where the BUSY Web Service listens (port 981 by default) |
| `BUSY_USERNAME`, `BUSY_PASSWORD` | BUSY user the Web Service accepts |
| `BUSY_EXPECTED_DB` | Exact BUSY company database, e.g. `BusyComp0003_db12026` (S.K. TRADERS, FY suffix). Sync refuses any other |
| `PRICE_VERIFIED`, `STOCK_VERIFIED` | `true` shows BUSY prices / stock on the site. Anything else hides them |
| `ALLOW_LIVE_WRITE` | Must be `true` (plus the `--live` flag) for the sync to write. Keep `false` on every other computer |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Where the sync writes. The service-role key bypasses all security — this machine only |
| `HEALTHCHECK_URL` | Optional URL pinged after each successful run (e.g. Healthchecks.io) |
| `SYNC_DATA_DIR` | Folder for dry-run output and logs (default `local-data`) |
| `BUSY_SQL_*` | Only for the one-off `scripts/busy-sql/discover.mjs` (read-only SQL login). Not used by the sync |

## 3. Database setup (Supabase → SQL Editor)

Run order. ✅ = already applied on the live project (checked 2026-09-28).

1. ✅ `supabase/schema.sql` + `finish-setup.sql` — legacy demo tables (see AUDIT.md: recommended cleanup)
2. ✅ `supabase/busy-sync.sql` — `busy_items`, `sync_runs`, stock RPC
3. ✅ `supabase/busy-catalog-list.sql` — `public_catalog_list()`
4. ✅ `supabase/sk-image.sql` — `products_manual`, `product_media`, `catalog_view`
5. ⬜ **`supabase/handover-audit.sql`** — photo-folder safety check + `sync_health()` (shows sync status in SK-image)
6. ⬜ **`supabase/web-orders.sql`** — orders, quotations, payment confirmation (§10). Run after `stock-status-only.sql`
7. ⛔ `supabase/photo-identification.sql` — legacy, not used by the site; do **not** run

## 4. SK-image staff users

**First, once:** Supabase → Authentication → Sign In / Providers → turn **off** "Allow new users to sign up".
(It is currently **on** — see AUDIT.md #2.)

**Add a staff member**
1. Supabase → Authentication → Users → **Add user** → **Create new user**.
2. Enter their email and a strong password; tick **Auto Confirm User**.
3. Send them the site address + `/sk-image` and their password (in person or by phone, not in a group chat).

**Remove a staff member:** Authentication → Users → find the email → ⋯ → **Delete user**. A phone that is already
logged in keeps working until its login token expires (up to about an hour), then is logged out.

**Reset a password:** Users → ⋯ → **Send password recovery**, or delete and re-create the user.

## 5. Rotating keys

Do one at a time; after each, open the site and SK-image to check.

| Key | Steps |
|---|---|
| Supabase publishable key | Supabase → Settings → API Keys → create a new publishable key → paste into Vercel `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (and `NEXT_PUBLIC_SUPABASE_ANON_KEY` if set) → Redeploy → delete the old key. |
| Supabase service-role / secret key | Supabase → Settings → API Keys → create a new **secret** key → put it in the sync machine's `.env` as `SUPABASE_SERVICE_ROLE_KEY` → run `npm run sync:stock -- --live` once → revoke the old key. (Also remove it from Vercel — the site never uses it; AUDIT.md #6.) If the project still uses the legacy JWT `service_role` key, rotating means rotating the JWT secret, which logs every staff user out. |
| Cloudinary API key/secret | Cloudinary → Settings → API Keys → **Generate new API key** → update `CLOUDINARY_API_KEY` + `CLOUDINARY_API_SECRET` in Vercel → Redeploy → test one upload → delete the old key. |
| BUSY Web Service user | In BUSY, change the password of the user used by the sync → update `BUSY_PASSWORD` on the sync machine → run a dry run: `npm run sync:stock -- --dry-run`. |
| BUSY SQL read-only login | SQL Server Management Studio → Security → Logins → change password → update `BUSY_SQL_READONLY_PASSWORD` where the discovery script runs. |
| Staff passwords | See §4. |

## 6. Deploying

- **Normal deploy:** merge/push to `main` on GitHub → Vercel builds and publishes automatically (~1 minute).
- **Preview:** any other branch gets its own preview URL (Vercel → Deployments). Previews are behind Vercel login.
- **Redeploy without code changes** (e.g. after changing an env var): Vercel → Deployments → latest Production → ⋯ →
  **Redeploy**. Env var changes only take effect after a redeploy.
- **Before merging a branch that adds SQL:** run its SQL file first (§3), then merge.

## 7. Undoing a bad deploy

1. Vercel → Deployments → pick the last deployment that worked (Production, Ready) → ⋯ → **Instant Rollback** /
   **Promote to Production**. Takes seconds; no rebuild.
2. Then fix the code: `git revert <bad commit>` → push to `main`.
3. Database changes are **not** rolled back by this. On the Free plan there are no automatic backups — export important
   tables (Table editor → Export CSV) before running new SQL, or upgrade to Pro for daily backups.

## 8. BUSY sync

**The live site syncs from BUSY company 001 (SK TRADERS, BUSY Cloud)** through the Bharat Busy Care API. It runs on
Vercel, so no laptop has to be on. It never writes to BUSY. (Until the switch below is done, nothing syncs.)

**Settings:** Vercel → project `sg-web` → Settings → Environment Variables (Production). Redeploy after a change.

| Name | Value |
|---|---|
| `BUSYCARE_KEY_ID`, `BUSYCARE_SECRET` | From Bharat Busy Care |
| `BUSYCARE_COMPANY` | 001's code. Only if the key can open more than one company; the test tells you |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase → Settings → API Keys. Server only, never `NEXT_PUBLIC_` |

**Moving the site from 003 to 001 (once):** sign in to `/sk-image` as **owner** → **BUSY sync**.
1. **Test company 001.** Changes nothing. Compare the listed prices and stock with the BUSY screen.
2. **Switch website to 001.** After this it syncs by itself; **Sync now** runs it at once.

- **Where it runs:** a small Ubuntu server with a fixed IP (AWS, Mumbai), because the BUSY API
  accepts the key only from addresses on its allowed list and Vercel has no fixed one. Bharat Busy Care must allow that IP
  for the key **and** in their Cloudflare. Set up: `deploy/sync-server/setup.sh`. On the server:
  `sudo skt-sync keys` (enter the four values), `test`, `switch` (once), `sync` (now), `status` (log), `update` (new code).
- **How often:** `scripts/busy-care/watch.mjs` keeps running. Every minute it asks the API when BUSY last changed (1 call) and
  syncs (7 calls) only if it did, plus once every 10 minutes regardless. The API has no push. Bills reach the API only when
  Bharat Busy Care's own sync picks them up, so that delay comes on top. Under 1,000 calls left in a day it drops to the
  10-minute sync; after errors it waits longer each time, up to 10 minutes.
- **Until the server exists** it runs on the developer's laptop, in the project folder:
  `node --dns-result-order=ipv6first scripts/busy-care/sync.mjs watch`
- **From the website instead:** the buttons on `/sk-image/sync` and `.github/workflows/busy-sync.yml` run the same sync on
  Vercel. They only work if Bharat Busy Care allows any address and stops blocking Vercel.
- **Server location:** `vercel.json` runs the site's functions in Mumbai (`bom1`), close to its customers.
- **`BUSY_BLOCKED`:** Cloudflare in front of the BUSY API gives servers a browser check they can't pass. Seen from Vercel in the US
  and Mumbai (Dec 2026), while a laptop in India got through. Only Bharat Busy Care can fix it, in their Cloudflare settings.
- **Photos and display names** hang on `busy_items.busy_code`, which holds 003's codes. 001 items are matched by **name**
  and keep that code; new ones get 1000000 and up. So the code on the site is not 001's BUSY code. An item
  **renamed in BUSY** keeps its code and photos: the API sends no item number, so `findRenames` in `reader.mjs` pairs one
  vanished item with one new one when unit and group agree and two of price, stock and a similar name do. If that isn't
  clear (name, price and stock all changed at once, or several alike items renamed together) it becomes a new item without photo.
  The log names every rename, new item and item that left. A display name typed in SK-image still wins over BUSY's name.
- **Items that aren't in 001** leave the site but stay in the database with their photos.
- **Prices and stock** stay shown or hidden as they were at the switch (`price_visible`, `stock_visible`).
- **Fields:** the API docs don't list them. If one is missing or renamed, the run stops with `SCHEMA_CHANGED` and says
  what the API sent; update `scripts/busy-care/reader.mjs`. Never map an unlabelled price: it can be the purchase price.
- **Checks:** `npm run care:check` and `npm run sync:check`, both offline.
- More statuses: `BUSY_REFRESHING` (BUSY data was being refreshed) and `RATE_LIMITED` retry on the next run.
  `BUSY_LOGIN_FAILED` means the API key or its permission for 001.

### Old sync: company 003 over SQL (retired)

`scripts/busy-sync/index.mjs --live` now refuses to run, so an old scheduled task can't bring 003 back once its folder is
updated. **Copies made earlier still can: remove their tasks** (command below). The safety checks and statuses below are
shared by both syncs.

The sync reads BUSY's SQL Server with the read-only login `webapp_readonly` and writes the website database. It never
writes to BUSY. It runs from Windows Task Scheduler:

| Task | When | Command |
|---|---|---|
| `<prefix>-delta` | every 1 min | `node scripts/busy-sync/index.mjs delta --live`: stock + items whose price/details changed |
| `<prefix>-full` | 10:30 and 19:30 | `node scripts/busy-sync/index.mjs full --live`: re-reads every item |

- **Where:** **for now** on the developer laptop (`D:\SG-web`, tasks `SKT-sync-TEMP-*`, only while logged on, reaching BUSY
  over Tailscale). **Target:** the BUSY PC itself (tasks `SKT-sync-*`, run whether logged on or not, BUSY at
  127.0.0.1). Step-by-step: [deploy/busy-pc/README.md](deploy/busy-pc/README.md). Remove the laptop tasks **before**
  registering on the BUSY PC: the overlap lock only works within one machine.
- **Register / remove:** `deploy/busy-pc/register-tasks.ps1` (see its header).
  Remove: `Get-ScheduledTask -TaskName "SKT-sync-TEMP-*" | Unregister-ScheduledTask -Confirm:$false`.
- **Safety:** one run at a time (Task Scheduler skips a start while one is running, plus a lock file in `local-data/`
  that a full waits up to 60 s on). A run past 4 min records `TIMEOUT` and exits; Task Scheduler kills anything past 5 min.
  Supabase calls give up after 20 s.
- **BUSY doesn't need to be open.** The sync talks to SQL Server, which runs as a Windows service. The PC just has to be on.
- Optional alerts: set `HEALTHCHECK_URL` to a Healthchecks.io check (period 1 min, grace 15 min, schedule = shop hours).
  The n8n setup in NOTES.md (`server.mjs` + `n8n/busy-sync-workflow.json`) is an alternative to Task Scheduler. Never run both.

**Is it working?** `https://<site>/api/sync-status` → `"status":"OK"`, `last_success_at` under a few minutes old.
The SK-image home shows the sync line ("Sync is late" past 10 min). The public site shows "· data may be out of date"
past 15 min. History: Supabase → `sync_runs` (every full, and a delta only when it changed data or its status changed).

**If a run fails** (`last_status` in `/api/sync-status`, details in `sync_runs.error`). Any failure before the save
writes nothing, and the site keeps showing the last good data. The next run retries on its own.

| Status | Meaning | Fix |
|---|---|---|
| `BUSY_UNREACHABLE` | Can't reach SQL Server (PC off/asleep, Tailscale down on either side) | Turn on the PC / check network |
| `BUSY_LOGIN_FAILED` | `webapp_readonly` login refused | Check the password in `.env`, and that the login is enabled in SQL Server |
| `WRONG_DATABASE` | `.env` names a database that isn't S.K. TRADERS (Comp0003) or doesn't exist | Fix `BUSY_SQL_DATABASE` / `BUSY_EXPECTED_DB` |
| `NEW_FY_DETECTED` | BUSY moved to a new financial year | Set both DB names to the new one (e.g. `…_db12027`), run `npm run sync:full -- --dry-run`, check `local-data`, then let the tasks run |
| `SCHEMA_CHANGED` | BUSY update changed its tables | Developer: compare `local-data/busy-schema-observed.json`, re-verify `scripts/busy-sync/mapping.mjs`, then update the baseline. Don't bypass |
| `SANITY_FAILED` | Item pull looked wrong (active items fell > 10%, zero prices jumped) | Check BUSY data; if the change is real, run once with a developer |
| `STOCK_GUARD_TRIPPED` | Items with stock fell > 20% in one run (likely a bad read) | Check stock in BUSY; if the drop is real, a developer runs one sync with the guard reviewed |
| `TIMEOUT` | A run took over 4 min | Usually network; if repeated, developer |
| `SKIPPED` | Another sync run held the lock for over 60 s | Normal now and then; not recorded as a failure |
| `PARSE_FAILED` / `BUSY_QUERY_FAILED` | Odd response from BUSY | Usually transient; if repeated, developer |
| `CONFIG_ERROR` | Missing/wrong `.env` value | Read the error text; fix `.env` |
| `ERROR` | Supabase error (down, timeout, key) | Usually transient; check the key if it repeats |

**If BUSY changes** (upgrade, new company, new PC): update `BUSY_SQL_SERVER`/`BUSY_SQL_DATABASE`/`BUSY_EXPECTED_DB`,
run `npm run sync:check` (offline self-test), then a `--dry-run`, then `--live`.

## 9. Everyday checks

- Weekly: SK-image home sync line is green; Vercel → Deployments has no failed production builds.
- Monthly: Cloudinary → Dashboard credit usage; Supabase → Usage.
- After any BUSY update: watch the next sync run.

## 10. Orders: quotation → payment → invoice

| Step | Who | What happens |
|---|---|---|
| 1. Order | Customer | Sends the cart from `/quote`. It is saved as `WEB-1001`, `WEB-1002` … and WhatsApp opens with the quotation PDF link |
| 2. Check | Staff or owner | `/sk-image/orders`: search the phone number, change prices / freight / party details, resend the quotation. The same link always shows the latest version |
| 3. Payment | **Owner only** | "Confirm payment received". The order locks and joins the BUSY queue (`busy_status = 'pending'`) |
| 4. Bill | Staff or owner | "Download for BUSY" gives an Excel file of every paid, unbilled order to import into BUSY (that takes the stock out). Or make the sale by hand. Then create the invoice in the order |
| 5. Invoice | Staff or owner | "Send invoice on WhatsApp" opens the customer's chat with the invoice PDF link |

- **Install:** run `supabase/web-orders.sql`, then deploy. No new environment variables. Until the SQL has run, the cart
  works as before (plain WhatsApp text) and the Orders page shows an error.
- **Phone number:** it is what the customer types on the form. A wa.me link can't tell the website who sent the message.
- **Printed details** (name, GSTIN, address, phone) are in `src/lib/seller.ts`.
- **Excel file for BUSY:** `web_orders_export()` gives each order a permanent bill number (`W1/2026-27` …, no gaps, new from
  April), so a file imported twice carries the same numbers. Columns A C E G H I J K match SK Traders' own Sales import
  format in BUSY; don't move them (`src/lib/busy-excel.ts`, `npm run check:excel`). The rest are for checking by eye. The
  sale type (GST) is picked on BUSY's import screen. Orders with an item that isn't in BUSY are left out and named.
- **Automatic BUSY connection (not built):** it takes orders with `status = 'paid'` and `busy_status = 'pending'`, sets `posting`, creates
  a **Sales** voucher (a Sales Order does not reduce stock), then saves the invoice number and `posted`. It must skip
  `manual`: staff already billed those. Match items by `busy_name`, not by item code: codes belong to one BUSY company.
- **Checks:** `npm run check:quotation` compares the PDF maths with BUSY's own quotation 1176.
