// One run of the website sync for BUSY company 001. Used by the website (src/lib/busy-sync.ts) and the command line
// (sync.mjs). Reads the Bharat Busy Care API, writes Supabase. Never writes to BUSY.
import { createClient } from "@supabase/supabase-js";
import { assertServerSideKey, loadConfig, runSync } from "../busy-sync/index.mjs";
import { SyncError } from "../busy-sync/busy.mjs";
import { createSupabaseStore } from "../busy-sync/store.mjs";
import { createApi, diagnoseBlock } from "./api.mjs";
import { createCareReader } from "./reader.mjs";

const RUN_TAG = "busycare:"; // sync_runs.busy_db of every 001 run
const PAGE = 1000;
const SAMPLE_SIZE = 10;
export const ACTIONS = ["test", "switch", "sync"];

const must = ({ data, error }, what) => {
  if (error) throw new SyncError("ERROR", `Supabase ${what}: ${error.message}`);
  return data;
};

/** Items that staff added photos to but that 001 doesn't have. They leave the site; their photos stay in the database. */
async function photosNotIn001(db, notIn001) {
  const withPhotos = new Set();
  for (let from = 0; ; from += PAGE) {
    const rows = must(await db.from("product_media").select("product_key").eq("source", "busy").order("id").range(from, from + PAGE - 1), "read product_media");
    for (const m of rows) withPhotos.add(Number(m.product_key));
    if (rows.length < PAGE) break;
  }
  return notIn001.filter((r) => withPhotos.has(r.busy_code)).map((r) => r.busy_name);
}

/**
 * action: "test"   reads everything, compares it with the website, writes nothing.
 *         "switch" moves the website from company 003 to 001. Needed once; later it is refused.
 *         "sync"   the normal run. Does nothing until the switch has been done.
 * minGapMs: "sync" only — skip if another run started less than this long ago. Claimed in the database in one step, so
 *           many calls at once still start one run.
 */
export async function runCare({ action, env = process.env, dataDir, exclusions, minGapMs = 0, log = console.log }) {
  if (!ACTIONS.includes(action)) throw new SyncError("CONFIG_ERROR", `Unknown action. Use ${ACTIONS.join(", ")}.`);
  const live = action !== "test";
  const cfg = {
    ...loadConfig([action === "sync" ? "delta" : "full", live ? "--live" : "--dry-run"], { ...env, ALLOW_LIVE_WRITE: "true", ...(dataDir && { SYNC_DATA_DIR: dataDir }) }),
    supabaseUrl: env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL,
    expectedDb: RUN_TAG + (env.BUSYCARE_COMPANY || "only"),
  };
  assertServerSideKey(cfg, env);
  const db = createClient(cfg.supabaseUrl, cfg.serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  const switched = must(await db.from("sync_runs").select("id").eq("status", "OK").like("busy_db", `${RUN_TAG}%`).limit(1), "read sync_runs").length > 0;
  if (action === "sync" && !switched) return { status: "NOT_SWITCHED", switched };
  if (action === "switch" && switched) return { status: "ALREADY_SWITCHED", switched };
  cfg.switchCompany = !switched;
  if (action === "sync" && minGapMs > 0) {
    const now = Date.now();
    const claimed = must(
      await db.from("sync_status").update({ last_run_at: new Date(now).toISOString() }).eq("id", true).lt("last_run_at", new Date(now - minGapMs).toISOString()).select("id"),
      "claim run",
    );
    if (!claimed.length) return { status: "SKIPPED", switched };
  }

  const api = createApi({ keyId: env.BUSYCARE_KEY_ID, secret: env.BUSYCARE_SECRET, base: env.BUSYCARE_BASE || undefined });
  const reader = createCareReader({ api, company: env.BUSYCARE_COMPANY, log, findRenamed: switched });
  const state = await (await createSupabaseStore(cfg)).loadItemState();
  // The site keeps showing (or hiding) prices and stock as it does now. PRICE_VERIFIED / STOCK_VERIFIED are ignored
  // here: old copies of them are still set on Vercel and would silently hide everything.
  const shown = (flag) => state.some((r) => r.is_active && r[flag]);
  cfg.priceVerified = shown("price_visible");
  cfg.stockVerified = shown("stock_visible");

  const run = await runSync(cfg, { openReader: () => reader, loadState: async () => state, exclusions, log });
  const items = run.counts?.items;
  const matching = reader.matching();
  const result = {
    status: run.status,
    error: run.error,
    switched: switched || (action === "switch" && run.status === "OK"),
    rows_changed: run.changes ?? 0,
    prices_shown: cfg.priceVerified,
    stock_shown: cfg.stockVerified,
    items: items ? { in_busy: items.busy_item_codes, on_site_before: items.previous_active, on_site_after: items.active, without_price: items.price_zero_or_missing } : null,
    matching: matching && { same_name_kept: matching.matched, new_on_site: matching.created, leaving_site: matching.notIn001.filter((r) => r.is_active).length },
    renamed: matching?.renamed ?? [],
    api_calls: api.stats.requests,
    ...(action === "sync" && matching && { new_items: matching.newNames, gone_items: matching.notIn001.filter((r) => !r.missing_from_busy).map((r) => r.busy_name) }),
    api_calls_left_today: api.stats.dayRemaining,
  };
  if (action === "test" && run.status === "BUSY_BLOCKED") result.diagnosis = await diagnoseBlock(env.BUSYCARE_BASE || undefined);
  if (action !== "sync" && run.status === "OK") {
    result.photos_not_in_001 = await photosNotIn001(db, matching.notIn001);
    result.fields_not_used = reader.unusedFields();
    result.busy_data_status = await reader.syncStatus().catch((err) => err.message);
    result.sample = (await reader.preview()).slice(0, SAMPLE_SIZE);
  }
  return result;
}
