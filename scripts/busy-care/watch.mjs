// Keeps running: asks the API every minute when BUSY last changed (1 call) and syncs the website only if it did.
// The API has no push, so this is the closest thing to a trigger. A sync also runs every FULL_EVERY_MS whatever the API
// says, which keeps the site's "Stock updated at" fresh and covers a change the two times below don't show.
import { setTimeout as sleep } from "node:timers/promises";
import { SyncError } from "../busy-sync/busy.mjs";
import { createApi } from "./api.mjs";
import { createCareReader } from "./reader.mjs";
import { runCare } from "./run.mjs";

const CHECK_EVERY_MS = 60_000;
const FULL_EVERY_MS = 10 * 60_000;
const MAX_WAIT_MS = 10 * 60_000; // after failures in a row the wait doubles up to this, so an outage can't use up the day's calls
const LOW_CALLS = 1000; // of about 10,000 a day: below this, only the regular sync runs until the count resets

const clock = () => new Date().toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata" });
/** When BUSY's bills and items last changed on the API side. null = the API no longer says. */
const marker = (s) => (s?.last_voucher_change || s?.last_masters_refresh ? `${s.last_voucher_change} | ${s.last_masters_refresh}` : null);

/** `rounds` and the two intervals are only for the self-check; normally it never ends. */
export async function watch({ env = process.env, dataDir, rounds = Infinity, checkEvery = CHECK_EVERY_MS, fullEvery = FULL_EVERY_MS, log = console.log } = {}) {
  const api = createApi({ keyId: env.BUSYCARE_KEY_ID, secret: env.BUSYCARE_SECRET, base: env.BUSYCARE_BASE || undefined });
  const reader = createCareReader({ api, company: env.BUSYCARE_COMPANY, log: () => {} });
  let synced = null; // BUSY's change times as of the last good sync
  let lastSync = -Infinity;
  let problem = null;
  let failures = 0;
  let warned = false;
  log(`${clock()} watching BUSY every ${Math.round(checkEvery / 1000)} seconds. Keep this window open. Ctrl+C stops it.`);

  for (let n = 0; n < rounds; n++) {
    if (n) await sleep(Math.min(checkEvery * 2 ** failures, Math.max(checkEvery, MAX_WAIT_MS)));
    try {
      const due = Date.now() - lastSync >= fullEvery;
      const spare = api.stats.dayRemaining === null || Number(api.stats.dayRemaining) > LOW_CALLS;
      let now = null;
      if (due || spare) {
        await reader.checkCompany();
        now = marker(await reader.syncStatus()); // read before the sync: a bill made during it is picked up next minute
        if (now === null && !warned) log(`${clock()} NOTE: the API no longer says when BUSY changed, so the website updates every ${Math.round(fullEvery / 60_000)} minutes only.`);
        warned = now === null;
      }
      if (due || (now !== null && now !== synced)) {
        const r = await runCare({ action: "sync", env, dataDir, log: () => {} });
        if (r.status === "SKIPPED") continue; // another sync is running
        if (r.status !== "OK") throw new SyncError(r.status, r.error ?? "The website is not on company 001 yet. Run: sync.mjs switch");
        synced = now;
        lastSync = Date.now();
        log(`${clock()} OK, ${r.rows_changed} changes saved to the website`);
        for (const { from, to } of r.renamed) log(`         renamed in BUSY, photos kept: "${from}" is now "${to}"`);
        if (r.new_items.length) log(`         new items: ${r.new_items.join(", ")}`);
        if (r.gone_items.length) log(`         no longer in BUSY: ${r.gone_items.join(", ")}`);
      }
      problem = null;
      failures = 0;
    } catch (err) {
      const text = `${err.status ?? "ERROR"} ${err.message}`;
      if (text !== problem) log(`${clock()} PROBLEM: ${text}. Trying again by itself.`);
      problem = text;
      failures++;
      if (err.status === "CONFIG_ERROR") throw err;
    }
  }
}
