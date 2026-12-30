// Website sync for BUSY company 001. Reads the Bharat Busy Care API, writes Supabase. Never writes to BUSY.
//   node scripts/busy-care/sync.mjs switch --dry-run   what moving the site to 001 would do; changes nothing
//   node scripts/busy-care/sync.mjs switch --live      ONCE: moves the site from company 003 to 001
//   node scripts/busy-care/sync.mjs delta  --live      every run after that (.github/workflows/busy-sync.yml)
// Its log is public on GitHub (public repo): print counts and field names only, never item names or quantities.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { assertServerSideKey, loadConfig, loadDotEnv, runSync } from "../busy-sync/index.mjs";
import { createSupabaseStore } from "../busy-sync/store.mjs";
import { createApi } from "./api.mjs";
import { createCareReader } from "./reader.mjs";

/** Rows not in 001 that staff put work into: they leave the site but keep their photos in the database. */
async function writeSwitchReport(cfg, matching) {
  const { createClient } = await import("@supabase/supabase-js");
  const db = createClient(cfg.supabaseUrl, cfg.serviceKey, { auth: { persistSession: false } });
  const withPhotos = new Set();
  const PAGE = 1000;
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db.from("product_media").select("product_key").eq("source", "busy").order("id").range(from, from + PAGE - 1);
    if (error) throw new Error(`read product_media: ${error.message}`);
    for (const m of data) withPhotos.add(Number(m.product_key));
    if (data.length < PAGE) break;
  }
  const lost = matching.notIn001.filter((r) => withPhotos.has(r.busy_code)).map(({ busy_code, busy_name }) => ({ busy_code, busy_name }));
  await mkdir(cfg.dataDir, { recursive: true });
  await writeFile(join(cfg.dataDir, "switch-photos-not-in-001.json"), JSON.stringify(lost, null, 1));
  return { products_with_photos: withPhotos.size, photos_not_in_001: lost.length };
}

async function main() {
  loadDotEnv();
  const [job, ...flags] = process.argv.slice(2);
  const switching = job === "switch";
  const env = process.env;
  const cfg = { ...loadConfig([switching ? "full" : job, ...flags]), switchCompany: switching, expectedDb: `busycare:${env.BUSYCARE_COMPANY || "only"}` };
  assertServerSideKey(cfg); // a dry-run needs it too: it compares with what the website has now
  const api = createApi({ keyId: env.BUSYCARE_KEY_ID, secret: env.BUSYCARE_SECRET, base: env.BUSYCARE_BASE || undefined });
  const reader = createCareReader({ api, company: env.BUSYCARE_COMPANY });
  const live = await createSupabaseStore(cfg);

  const run = await runSync(cfg, { openReader: () => reader, loadState: live.loadItemState });
  const c = run.counts ?? {};
  const matching = reader.matching();
  const summary = {
    status: run.status,
    error: run.error,
    dry_run: run.dry_run,
    rows_changed: run.changes,
    items: c.items && { in_busy: c.items.busy_item_codes, active_before: c.items.previous_active, active_after: c.items.active, without_price: c.items.price_zero_or_missing },
    matching: matching && { same_name_kept: matching.matched, new_on_site: matching.created, leaving_site: matching.notIn001.length },
    warnings: run.details?.warnings,
    api_calls: api.stats.requests,
    api_calls_left_today: api.stats.dayRemaining,
  };
  if (switching && run.status === "OK") Object.assign(summary.matching, await writeSwitchReport(cfg, matching));
  console.log(JSON.stringify(summary, null, 2));
  if (run.status !== "OK" && run.status !== "SKIPPED") process.exitCode = 1;
}

main().catch((err) => {
  console.error(`SYNC FAILED: ${err.status ?? "ERROR"} ${err.message}`);
  process.exitCode = 1;
});
