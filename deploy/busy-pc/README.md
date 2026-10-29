# Moving the website sync onto the BUSY PC

The website shows prices and stock from BUSY. A small program (the "sync") reads BUSY every minute and updates the
website. It only **reads** BUSY. It never changes anything in BUSY.

Today the sync runs on the developer's laptop and reaches BUSY over Tailscale. That stops whenever the laptop is
off or asleep. Running it on the BUSY PC itself is better: BUSY data only changes while that PC is on, and the sync
then doesn't need Tailscale.

## What runs, and when

| Task | When | What it does |
|---|---|---|
| `SKT-sync-delta` | every minute | Stock, plus any item whose price or details changed |
| `SKT-sync-full` | 10:30 and 19:30 | Re-reads every item (a safety net) |

- If a run is still going, the next one is not started. Two runs never overlap.
- Any run is stopped after 5 minutes.
- When the PC is off, nothing runs and the website keeps the last data, with a note that it may be out of date.

## You need

- Windows on the BUSY PC, with BUSY's SQL Server running (it starts with Windows).
- The `webapp_readonly` SQL login (read-only), which already exists.
- Internet on the BUSY PC.
- Node.js 22 or newer (LTS) from https://nodejs.org. Use the default install options.
- The `.env` values from the developer. They are secret.

## Steps

1. **Developer laptop:** build the package.
   `powershell -ExecutionPolicy Bypass -File deploy\busy-pc\build.ps1`
   This creates `deploy\busy-pc\dist\sk-busy-sync.zip`. The zip contains no secrets.
2. **BUSY PC:** unzip it to `C:\sk-busy-sync`.
3. Open **PowerShell** in that folder and install the two libraries:
   `npm ci --omit=dev`
4. Copy `.env.example` to `.env` and fill in the blanks. Keep `PRICE_VERIFIED` and `STOCK_VERIFIED` as they are.
5. Test it. Nothing on the website changes yet:
   `npm run check` should end with `busy-sync checks passed`.
   `npm run dry-run` should show `"status": "OK"`.
6. **Developer laptop:** remove the temporary tasks there **first**, so two PCs never sync at once:
   `Get-ScheduledTask -TaskName "SKT-sync-TEMP-*" | Unregister-ScheduledTask -Confirm:$false`
7. **BUSY PC:** open PowerShell **as Administrator** in `C:\sk-busy-sync` and run:
   `powershell -ExecutionPolicy Bypass -File .\register-tasks.ps1`
8. Check within 2 minutes:
   - `https://sg-web-bice.vercel.app/api/sync-status` shows `"status":"OK"` with a fresh `last_success_at`.
   - The SK-image portal's home page shows the sync line in green.
9. **Power:** set the BUSY PC so it doesn't sleep during shop hours: Settings → System → Power → Screen and sleep → "When plugged in, put my device to sleep after: Never".

## Everyday

- **To see what happened:** Task Scheduler → Task Scheduler Library → `SKT-sync-delta` → History. On the website side, check `/api/sync-status` or Supabase → `sync_runs`.
- **To stop the sync:**
  `Get-ScheduledTask -TaskName "SKT-sync-*" | Unregister-ScheduledTask -Confirm:$false`
- **New financial year in BUSY:** the sync stops with `NEW_FY_DETECTED`. Change both database names in `.env` (e.g. `…_db12027`), then run `npm run dry-run`. The tasks pick the change up on their next run.
- **Error codes and fixes:** see HANDOVER.md §8 in the website repo.
