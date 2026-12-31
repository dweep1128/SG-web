// Offline self-check for the company 001 sync: request signing, field mapping, name matching, and whole runs against
// a fake BUSY API and a fake Supabase on localhost. Run: npm run care:check
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, createHmac } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildQuery, indiaTime, listIn, sign } from "./api.mjs";
import { runCare } from "./run.mjs";
import { watch } from "./watch.mjs";
import { assignCodes, ITEM_MAP, mapRows, NEW_CODE_START, STOCK_MAP } from "./reader.mjs";

const status = (fn) => {
  try {
    fn();
  } catch (e) {
    return e.status ?? `untyped: ${e.message}`;
  }
  return "no error";
};

// --- signing: expected values come from the Python example in the API docs ---
const query = buildQuery({ name: "Brake Shoe (E-Rick) 12'~*&", company: "001", limit: 3 });
assert.equal(query, "company=001&limit=3&name=Brake+Shoe+%28E-Rick%29+12%27~%2A%26");
assert.equal(
  sign({ secret: "bs_test", method: "GET", path: "/v1/items", query, time: "30-12-2026 11:26:00", nonce: "a".repeat(32) }),
  "efe2142a8fc406f6b2dfdfbbc957eb5ab19b50840712769c4ffa722496f6daca",
);
assert.equal(indiaTime(Date.UTC(2026, 11, 30, 20)), "31-12-2026 01:30:00");
assert.deepEqual(listIn({ ok: true, items: [1] }), [1]);
assert.equal(status(() => listIn({ a: [], b: [] }, "x")), "PARSE_FAILED");

// --- fields: an unlabelled price is refused, missing optional fields are left out ---
assert.equal(status(() => mapRows([{ name: "A", price: 5 }], ITEM_MAP, "items")), "SCHEMA_CHANGED");
assert.equal(status(() => mapRows([{ name: "A", sale_price: "abc" }], ITEM_MAP, "items")), "PARSE_FAILED");
assert.equal(status(() => mapRows([], ITEM_MAP, "items")), "PARSE_FAILED");
assert.deepEqual(mapRows([{ name: "A", sale_price: "5.50" }], ITEM_MAP, "items"), [{ busy_name: "A", sale_price: 5.5, busy_deactivated: false, busy_blocked: false }]);
assert.deepEqual(mapRows([{ name: "A", qty: -2, value: 99 }], STOCK_MAP, "stock"), [{ busy_name: "A", stock_qty: -2 }]);

// --- matching: by name only, never by BUSY code ---
const was = (busy_code, busy_name, missing_from_busy = false) => ({ busy_code, busy_name, missing_from_busy });
const m = assignCodes(
  [was(10, "CHARGER  60V"), was(11, "Tyre 10"), was(12, "tube"), was(13, "TUBE"), was(14, "OLD")],
  [{ busy_name: "CHARGER 60V" }, { busy_name: "Tyre 10" }, { busy_name: "Tube" }, { busy_name: "NEW" }],
);
assert.deepEqual([...m.codeByName], [["Tyre 10", 11], ["CHARGER 60V", 10], ["Tube", NEW_CODE_START], ["NEW", NEW_CODE_START + 1]]); // Tube: two candidates → new
assert.equal(assignCodes([was(1, "A", true), was(2, "A")], [{ busy_name: "A" }]).codeByName.get("A"), 2);
assert.equal(assignCodes([was(NEW_CODE_START + 5, "X")], [{ busy_name: "Y" }]).codeByName.get("Y"), NEW_CODE_START + 6);

// --- renames: [old name, price, stock] gone and [new name, price, stock] new → which pairs count as the same item ---
const renames = (gone, fresh, extraStock = []) => {
  const rows = gone.map(([busy_name, sale_price, stock_qty, unit_name = "Pcs"], i) => ({ busy_code: i + 1, busy_name, sale_price, stock_qty, unit_name, missing_from_busy: false }));
  const items = fresh.map(([busy_name, sale_price, , unit_name = "Pcs"]) => ({ busy_name, sale_price, unit_name }));
  const stock = new Map([...fresh.filter((f) => f[2] !== undefined).map((f) => [f[0], f[2]]), ...extraStock]);
  return assignCodes(rows, items, stock).renamed.map((r) => `${r.from} > ${r.to}`);
};
assert.deepEqual(renames([["CHARGER 60V", 900, 12]], [["CHARGER 60V 5AMP", 900, 12]]), ["CHARGER 60V > CHARGER 60V 5AMP"]);
assert.deepEqual(renames([["CHARGER 60V", 900, 12]], [["CHARGER 60V 5AMP", 950, 12]]).length, 1); // name and price changed together
assert.deepEqual(renames([["CHARGER 60V", 900, 12]], [["CHARGER 60V 5AMP", 900, 10]]).length, 1); // sold two meanwhile
assert.deepEqual(renames([["ALARM KIT", 300, 7]], [["REMOTE LOCK", 300, 7]]).length, 1); // whole new name, same price and stock
assert.deepEqual(renames([["TUBE 10", 80, 0]], [["TUBE 10 INCH", 80]]).length, 1); // never had stock
assert.deepEqual(renames([["CHARGER 60V", 900, 12]], [["CHARGER 60V 5AMP", 900]], [["CHARGER 60V", 12]]).length, 1); // stock list still has the old name
assert.deepEqual(renames([["CHARGER 60V", 900, 12]], [["CHARGER 72V", 900]]), []); // old one had stock, new one has none: another item
assert.deepEqual(renames([["ALARM KIT", 300, 7]], [["BRAKE SHOE", 300, 9]]), []); // only the price agrees
assert.deepEqual(renames([["CHARGER 60V", 900, 12, "Pcs"]], [["CHARGER 60V 5AMP", 900, 12, "Box"]]), []);
assert.deepEqual(renames([["GUARD RED", 240, 0], ["GUARD BLUE", 240, 0]], [["GUARD FRONT", 240], ["GUARD REAR", 240]]), []); // can't tell which: no guess
assert.deepEqual(renames([["GUARD RED", 240, 4], ["GUARD BLUE", 240, 4]], [["GUARD RED NEW", 240, 4], ["GUARD BLUE NEW", 240, 4]]), []);
assert.deepEqual(renames([["GUARD RED", 240, 5], ["GUARD BLUE", 240, 9]], [["GUARD R", 240, 5], ["GUARD B", 240, 9]]).length, 2); // stock tells them apart
assert.deepEqual(assignCodes([was(1, "A OLD"), was(2, "A NEW", true)], [{ busy_name: "A NEW" }]).renamed, []); // not looked for during a switch

// --- whole runs ---
const SECRET = "bs_check";
const care = { items: [], stock: [], companies: [{ code: "C1", name: "SK TRADERS" }], busyOnce: true };
const nonces = new Set();
const db = { busy_items: [], sync_runs: [], product_media: [{ id: 1, source: "busy", product_key: "10" }, { id: 2, source: "busy", product_key: "1" }], sync_status: [{ id: true, last_run_at: "2020-01-01T00:00:00.000Z" }], writes: 0 };
const reply = (res, code, body, headers = {}) => res.writeHead(code, { "content-type": "application/json", ...headers }).end(JSON.stringify(body));
const PAGE = 7;

const careServer = createServer((req, res) => {
  const [path, q = ""] = req.url.split("?");
  const h = req.headers;
  const hash = createHash("sha256").update("").digest("hex");
  const good = createHmac("sha256", SECRET).update(["GET", path, q, h["x-time"], h["x-nonce"], hash].join("\n")).digest("hex");
  if (h["x-signature"] !== good || nonces.has(h["x-nonce"])) return reply(res, 401, { ok: false, error: "bad_signature" });
  nonces.add(h["x-nonce"]);
  const p = new URLSearchParams(q);
  care.calls = (care.calls ?? 0) + 1;
  if (care.down) return reply(res, 500, { ok: false, error: "down" });
  if (path === "/v1/companies") return reply(res, 200, { ok: true, companies: care.companies });
  if (p.get("company") !== "C1") return reply(res, 403, { ok: false, error: "not_allowed" });
  if (care.busyOnce) return (care.busyOnce = false), reply(res, 409, { ok: false, error: "refreshing" }, { "retry-after": "1" });
  if (path === "/v1/sync-status" && care.status) return reply(res, 200, { ok: true, ...care.status, server_time: String(Math.random()) }, { "x-day-remaining": care.left ?? "9000" });
  const list = care[path.slice(4)];
  const page = Number(p.get("page"));
  reply(res, 200, { ok: true, rows: list.slice((page - 1) * PAGE, page * PAGE), ...(list.length > page * PAGE && { next_page: page + 1 }) }, { "x-day-remaining": "900" });
});

const dbServer = createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  body = body && JSON.parse(body);
  const url = new URL(req.url, "http://x");
  const table = url.pathname.replace("/rest/v1/", "");
  if (req.method !== "GET") db.writes++;
  if (table === "rpc/record_sync_run") return db.sync_runs.push(body.p_run), reply(res, 200, null);
  if (table === "rpc/apply_busy_stock") {
    for (const s of body.p_stock) Object.assign(db.busy_items.find((r) => r.busy_code === s.busy_code), { stock_qty: s.stock_qty, stock_visible: body.p_visible });
    return reply(res, 200, body.p_stock.length);
  }
  if (table === "sync_runs" && url.searchParams.has("busy_db")) return reply(res, 200, db.sync_runs.filter((r) => r.status === "OK" && r.busy_db.startsWith("busycare:")).map(() => ({ id: 1 })));
  if (table === "sync_status") {
    const hit = db.sync_status[0].last_run_at < url.searchParams.get("last_run_at").replace("lt.", "");
    if (hit) Object.assign(db.sync_status[0], body);
    return reply(res, 200, hit ? [{ id: true }] : []);
  }
  if (table === "sync_runs") return reply(res, 200, db.sync_runs.filter((r) => r.status === "OK" && r.counts.items).slice(-1).map((r) => ({ counts: r.counts })));
  if (req.method === "GET") return reply(res, 200, db[table].slice(Number(url.searchParams.get("offset") ?? 0)));
  if (req.method === "POST") {
    for (const row of body) {
      const old = db.busy_items.find((r) => r.busy_code === row.busy_code);
      if (old) Object.assign(old, row);
      else db.busy_items.push({ stock_qty: null, ...row });
    }
    return reply(res, 201, null);
  }
  const codes = url.searchParams.get("busy_code").match(/\d+/g).map(Number);
  for (const r of db.busy_items) if (codes.includes(r.busy_code)) Object.assign(r, body);
  reply(res, 200, null);
});
const listen = (s) => new Promise((ok) => s.listen(0, "127.0.0.1", () => ok(`http://127.0.0.1:${s.address().port}`)));
const [careUrl, dbUrl] = [await listen(careServer), await listen(dbServer)];
const dir = await mkdtemp(join(tmpdir(), "care-check-"));

const ENV = { PRICE_VERIFIED: "false", BUSYCARE_KEY_ID: "bk_check", BUSYCARE_SECRET: SECRET, BUSYCARE_BASE: careUrl, SUPABASE_URL: dbUrl, SUPABASE_SERVICE_ROLE_KEY: "service" };
const care1 = (action, env = {}, more = {}) => runCare({ action, env: { ...ENV, ...env }, dataDir: dir, ...more });
const oldSync = () =>
  new Promise((done) =>
    execFile(process.execPath, [join(import.meta.dirname, "../busy-sync/index.mjs"), "delta", "--live"], {
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, SYNC_DATA_DIR: dir, ALLOW_LIVE_WRITE: "true", BUSY_EXPECTED_DB: "BusyComp0003_db12026" },
    }, (_err, out, errOut) => done(out + errOut)),
  );
const row = (code) => db.busy_items.find((r) => r.busy_code === code);

try {
  care["sync-status"] = [];
  // 003 has 40 items (codes 1–40). 001 has 20 of them by name plus 2 new ones.
  db.busy_items = Array.from({ length: 40 }, (_, i) => ({
    busy_code: i + 1, busy_name: `PART ${i + 1}`, display_name: i === 9 ? "Nice name" : null, busy_stamp: 1, sale_price: 100, price_visible: true, is_active: true,
    busy_blocked: false, busy_deactivated: false, missing_from_busy: false, exclude_from_catalog: false, stock_qty: 5, stock_visible: true, gst_pct: 18,
  }));
  const before = JSON.stringify(db.busy_items);
  const names = [...Array.from({ length: 20 }, (_, i) => `PART ${i + 10}`), "NEW A", "EMPTY"];
  care.items = names.map((name, i) => ({ code: i + 1, name, sale_price: 200 + i, unit: "Pcs" })); // 001's own codes clash with 003's on purpose
  care.stock = names.slice(0, -1).map((name, i) => ({ name, closing_qty: i, closing_value: 1 }));

  let r = await care1("test");
  assert.equal(r.status, "OK", r.error);
  assert.deepEqual(r.matching, { same_name_kept: 20, new_on_site: 2, leaving_site: 20 });
  assert.deepEqual(r.photos_not_in_001, ["PART 1"]);
  assert.deepEqual(r.fields_not_used, { items: ["code"], stock: ["closing_value"] });
  assert.deepEqual(r.sample[0], { name: "PART 11", price: 201, stock: 1 }); // out-of-stock PART 10 is not a useful sample
  assert.deepEqual([r.switched, r.prices_shown], [false, true]); // PRICE_VERIFIED=false left on Vercel doesn't hide prices
  assert.equal(JSON.stringify(db.busy_items), before);
  assert.equal(db.writes, 0); // a test writes nothing at all

  assert.equal((await care1("sync")).status, "NOT_SWITCHED"); // the schedule can't move the site by itself
  assert.equal(db.writes, 0);

  r = await care1("switch");
  assert.equal(r.status, "OK", r.error);
  assert.equal(r.switched, true);
  const { sale_price, stock_qty, display_name, gst_pct, unit_name, price_visible } = row(10);
  assert.deepEqual(
    { sale_price, stock_qty, display_name, gst_pct, unit_name, price_visible },
    { sale_price: 200, stock_qty: 0, display_name: "Nice name", gst_pct: 18, unit_name: "Pcs", price_visible: true },
  );
  assert.deepEqual([row(1).is_active, row(1).missing_from_busy], [false, true]); // kept, not shown
  assert.deepEqual([row(NEW_CODE_START).busy_name, row(NEW_CODE_START).stock_qty, row(NEW_CODE_START + 1).stock_qty], ["NEW A", 20, 0]);
  assert.equal(db.busy_items.length, 42);
  assert.deepEqual([row(NEW_CODE_START).exclude_from_catalog, row(NEW_CODE_START + 1).exclude_from_catalog], [false, true]); // "EMPTY" is on the not-a-part list
  assert.equal((await care1("switch")).status, "ALREADY_SWITCHED");

  care.stock[5].closing_qty = 77;
  care.items[3].sale_price = 999;
  r = await care1("sync");
  assert.deepEqual([r.status, r.rows_changed], ["OK", 2]);
  assert.deepEqual([row(15).stock_qty, row(13).sale_price], [77, 999]);
  assert.equal((await care1("sync")).rows_changed, 0);

  // many calls at once start one run, and the next one has to wait for the gap
  const burst = [];
  for (let i = 0; i < 5; i++) burst.push(care1("sync", {}, { minGapMs: 600_000 }));
  assert.deepEqual((await Promise.all(burst)).map((x) => x.status).sort(), ["OK", "SKIPPED", "SKIPPED", "SKIPPED", "SKIPPED"]);

  // watch: syncs at the start, then only when BUSY's change time moves
  const runs = () => db.sync_runs.length;
  const watching = async (rounds, atRound = {}, opts = {}) => {
    const lines = [];
    const from = runs();
    const seen = [];
    const steps = Object.entries(atRound).map(([ms, fn]) => setTimeout(() => (seen.push(runs() - from), fn()), Number(ms)));
    await watch({ env: ENV, dataDir: dir, rounds, checkEvery: 150, log: (l) => lines.push(l), ...opts });
    steps.forEach(clearTimeout);
    return { lines, seen, synced: runs() - from };
  };
  care.status = { last_voucher_change: "t1", last_masters_refresh: "m1" };
  let w = await watching(4);
  assert.equal(w.synced, 1); // nothing changed in BUSY: only the first round synced
  w = await watching(12, { 700: () => { care.stock[5].closing_qty = 70; care.status.last_voucher_change = "t2"; } });
  assert.deepEqual([w.seen, w.synced, row(15).stock_qty], [[1], 2, 70]);
  assert.match(w.lines.at(-1), /OK, 1 changes/);
  w = await watching(12, { 700: () => { care.items[3].sale_price = 998; care.status.last_masters_refresh = "m2"; } });
  assert.deepEqual([w.synced, row(13).sale_price], [2, 998]);
  assert.equal((await watching(3, {}, { fullEvery: 0 })).synced, 3); // the regular sync doesn't need a change
  // the owner edits BUSY: a new name keeps the website code (so its photos and display name), a new price comes through
  const code = row(14).busy_code;
  care.items[4].name = care.stock[4].name = "PART 14 HEAVY DUTY";
  care.status.last_masters_refresh = "m3";
  w = await watching(1);
  assert.deepEqual([row(code).busy_name, row(code).search_name, row(code).is_active, db.busy_items.length], ["PART 14 HEAVY DUTY", "part 14 heavy duty", true, 42]);
  assert.match(w.lines.join(), /photos kept: "PART 14" is now "PART 14 HEAVY DUTY"/);
  care.items[4].name = care.stock[4].name = "PART 14 XL";
  care.items[4].sale_price = 555;
  w = await watching(1);
  assert.deepEqual([row(code).busy_name, row(code).sale_price, db.busy_items.length], ["PART 14 XL", 555, 42]);
  assert.equal((await care1("sync")).rows_changed, 0);
  care.items[4].name = care.stock[4].name = "SOMETHING ELSE"; // new name, price and stock at once: a new item, and it says so
  care.items[4].sale_price = 1;
  care.stock[4].closing_qty = 3;
  w = await watching(1);
  assert.match(w.lines.join(), /new items: SOMETHING ELSE.*no longer in BUSY: PART 14 XL/);
  assert.equal(row(code).is_active, false);
  care.left = "500"; // few calls left today: no minute checks
  care.calls = 0;
  w = await watching(2);
  const firstRound = care.calls;
  care.calls = 0;
  await watching(6);
  assert.equal(care.calls, firstRound);
  care.left = undefined;
  care.status = { state: "ok" }; // the change times disappear from the API
  w = await watching(4);
  assert.deepEqual([w.synced, w.lines.filter((l) => /NOTE/.test(l)).length], [1, 1]);
  care.status = { last_voucher_change: "t3", last_masters_refresh: "m3" };
  care.down = true; // an outage: said once, waits longer each time, then carries on
  const began = Date.now();
  w = await watching(4, { 800: () => { care.down = false; } });
  assert.ok(Date.now() - began > 1000);
  assert.deepEqual([w.lines.filter((l) => /PROBLEM/.test(l)).length, w.synced], [1, 1]);
  assert.match(w.lines.at(-1), /OK/);
  await assert.rejects(watch({ env: { ...ENV, BUSYCARE_SECRET: "" }, dataDir: dir, rounds: 1, log: () => {} }), /not set/);
  care.status = null;

  const good = JSON.stringify(db.busy_items);
  assert.equal((await care1("sync", { BUSYCARE_COMPANY: "C9" })).status, "WRONG_DATABASE");
  assert.match((await care1("sync", { BUSYCARE_COMPANY: "C9" })).error, /C1 SK TRADERS/);
  assert.equal((await care1("sync", { BUSYCARE_SECRET: "wrong" })).status, "BUSY_LOGIN_FAILED");
  await assert.rejects(care1("sync", { BUSYCARE_SECRET: "" }), /BUSYCARE_KEY_ID and BUSYCARE_SECRET/);
  care.items = care.items.slice(0, 10); // half the list goes missing: refused
  assert.equal((await care1("sync")).status, "SANITY_FAILED");
  assert.match(await oldSync(), /Company 003 is retired/);
  assert.equal(JSON.stringify(db.busy_items), good);
} finally {
  careServer.close();
  dbServer.close();
  await rm(dir, { recursive: true, force: true });
}
console.log("busy-care checks passed");
