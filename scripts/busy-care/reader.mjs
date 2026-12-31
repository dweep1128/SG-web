// BUSY company 001 (SK TRADERS, on BUSY Cloud) read through the Bharat Busy Care API. Same shape as createBusyReader in
// ../busy-sync/busy.mjs, so ../busy-sync/index.mjs does the diffing, safety checks and saving for both.
//
// Item identity: photos, display names and portal links hang on busy_items.busy_code, which holds company 0003's codes.
// The same code in 001 can be a different part, so codes from BUSY are never used here. An item is matched by NAME to
// the row the website already has and keeps that row's busy_code; a new item gets a number from NEW_CODE_START up.
import { createHash } from "node:crypto";
import { COST_COLUMN_PATTERN } from "../busy-sync/mapping.mjs";
import { SyncError } from "../busy-sync/busy.mjs";
import { listIn } from "./api.mjs";

export const NEW_CODE_START = 1_000_000; // far above BUSY's own codes, so old and new can't collide
const MAX_STAMP_HEX = 7; // 28 bits: fits a Postgres integer

// Our field → names the API may use for it, first match wins. The docs don't list response fields, so a required field
// that isn't found stops the run and prints the names that were there. Never add an unlabelled "price", "rate" or
// "value": in BUSY those can be the PURCHASE price.
export const ITEM_MAP = {
  busy_name: { names: ["name", "item_name", "item"], type: "text", required: true },
  sale_price: { names: ["sale_price", "sales_price", "selling_price", "sale_rate"], type: "number", required: true },
  gst_pct: { names: ["gst_pct", "gst_percent", "gst_rate", "tax_pct", "tax_rate"], type: "number" },
  hsn_code: { names: ["hsn_code", "hsn", "hsn_sac"], type: "text" },
  unit_name: { names: ["unit_name", "unit", "main_unit"], type: "text" },
  busy_group_name: { names: ["group_name", "group", "item_group", "parent_group"], type: "text" },
  busy_alias: { names: ["alias"], type: "text" },
  busy_print_name: { names: ["print_name"], type: "text" },
  busy_deactivated: { names: ["deactivated", "inactive", "is_deactivated"], type: "bool" },
  busy_blocked: { names: ["blocked", "is_blocked"], type: "bool" },
};
export const STOCK_MAP = {
  busy_name: { names: ["name", "item_name", "item"], type: "text", required: true },
  stock_qty: { names: ["closing_qty", "closing_quantity", "qty", "quantity", "stock_qty"], type: "number", required: true },
};

const squash = (name) => name.toLowerCase().replace(/\s+/g, ""); // "BRAKE SHOE 160MM" = "Brake Shoe 160 MM"

function convert(value, type, where) {
  if (value === null || value === undefined || value === "") return type === "bool" ? false : null;
  if (type === "text") return String(value);
  if (type === "number") {
    const n = typeof value === "number" ? value : /^-?\d+(\.\d+)?$/.test(value) ? Number(value) : NaN;
    if (Number.isFinite(n)) return n;
  } else if ([true, 1, "1", "Y", "true"].includes(value)) return true;
  else if ([false, 0, "0", "N", "false"].includes(value)) return false;
  throw new SyncError("PARSE_FAILED", `${where} is not a valid ${type}`); // the value itself is never printed
}

/** API rows → our fields. Optional fields the API doesn't send are left out, so a save keeps what the website has. */
export function mapRows(rows, map, label) {
  if (!rows.length) throw new SyncError("PARSE_FAILED", `${label}: BUSY returned no rows`);
  const present = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const source = {};
  for (const [field, { names, required }] of Object.entries(map)) {
    source[field] = names.find((n) => present.includes(n));
    if (required && !source[field]) throw new SyncError("SCHEMA_CHANGED", `${label}: no field for ${field}. The API sent: ${present.join(", ")}`);
    if (source[field] && COST_COLUMN_PATTERN.test(source[field])) throw new SyncError("COST_FIELD_BLOCKED", `${label}: ${source[field]} is a cost field`);
  }
  const fields = Object.entries(map).filter(([field, { type }]) => source[field] || type === "bool");
  return rows.map((r, i) =>
    Object.fromEntries(
      fields.map(([field, { type, required }]) => {
        const value = source[field] ? convert(r[source[field]], type, `${label} row ${i}: ${source[field]}`) : false;
        if (field === "busy_name" && required && !value) throw new SyncError("PARSE_FAILED", `${label} row ${i}: empty name`);
        return [field, value];
      }),
    ),
  );
}

function assertUniqueNames(rows, label) {
  if (new Set(rows.map((r) => r.busy_name)).size !== rows.length) throw new SyncError("PARSE_FAILED", `${label}: the same item name came twice`);
}

/**
 * Gives every BUSY item a website code. Exact name first, then the name ignoring case and spaces, but only when
 * that points at one row on each side. Everything else is a new item: a missing photo is better than a wrong one.
 */
export function assignCodes(state, items) {
  const byName = new Map();
  for (const r of state) {
    const seen = byName.get(r.busy_name);
    if (!seen || (seen.missing_from_busy && !r.missing_from_busy)) byName.set(r.busy_name, r); // a live row beats a retired one
  }
  const codeByName = new Map();
  const used = new Set();
  const take = (name, code) => {
    codeByName.set(name, code);
    used.add(code);
  };
  for (const { busy_name } of items) if (byName.has(busy_name)) take(busy_name, byName.get(busy_name).busy_code);

  const group = (rows) => {
    const m = new Map();
    for (const r of rows) m.set(squash(r.busy_name), [...(m.get(squash(r.busy_name)) ?? []), r]);
    return m;
  };
  const freeRows = group(state.filter((r) => !used.has(r.busy_code)));
  for (const [key, same] of group(items.filter((i) => !codeByName.has(i.busy_name)))) {
    const rows = freeRows.get(key);
    if (same.length === 1 && rows?.length === 1) take(same[0].busy_name, rows[0].busy_code);
  }

  const matched = codeByName.size;
  let next = state.reduce((max, r) => Math.max(max, r.busy_code), NEW_CODE_START - 1) + 1;
  for (const { busy_name } of items) if (!codeByName.has(busy_name)) take(busy_name, next++);
  return { codeByName, matched, created: items.length - matched };
}

export function createCareReader({ api, company, log = console.log }) {
  const stats = { get requests() { return api.stats.requests; }, timings: [], warnings: [] };
  let companyCode = null;
  let state = null;
  let items = null;
  let assignment = null;
  let stock = null;

  const unused = {}; // names of the fields the API sends that we don't use, to see what else is there
  async function timed(label, path, map) {
    const started = Date.now();
    const raw = await api.getAll(path, { company: companyCode });
    const rows = mapRows(raw, map, label);
    const known = new Set(Object.values(map).flatMap((m) => m.names));
    unused[label] = [...new Set(raw.flatMap((r) => Object.keys(r)))].filter((k) => !known.has(k));
    assertUniqueNames(rows, label);
    stats.timings.push({ label, ms: Date.now() - started, rows: rows.length });
    log(`[busy] ${label}: ${rows.length} rows`);
    return rows;
  }

  async function loadItems() {
    if (items) return items;
    if (!state) throw new SyncError("INTERNAL_ERROR", "useState() must run before items are read");
    const rows = await timed("items", "/v1/items", ITEM_MAP);
    assignment = assignCodes(state, rows);
    items = rows.map((r) => ({
      ...r,
      busy_code: assignment.codeByName.get(r.busy_name),
      ...("busy_group_name" in r && { busy_group_code: null }), // 003's group code would be wrong next to 001's group name
      // The API has no edit counter, so the stamp is a fingerprint of the item: any change re-saves the row.
      busy_stamp: parseInt(createHash("sha256").update(JSON.stringify(r)).digest("hex").slice(0, MAX_STAMP_HEX), 16),
    }));
    return items;
  }

  return {
    stats,
    /** The website's current rows: needed to keep each item on the code its photos hang on. */
    useState(rows) {
      state = rows;
    },
    /** The key must be able to open the company; every later call names it, so no other company can answer. */
    async checkCompany() {
      if (companyCode) return;
      const list = listIn(await api.get("/v1/companies"), "companies").map((c) => (typeof c === "object" ? c : { code: c }));
      const codeOf = (c) => String(c.code ?? c.company ?? c.company_code ?? "");
      const found = company ? list.find((c) => codeOf(c) === company) : list.length === 1 ? list[0] : null;
      if (!found || !codeOf(found)) {
        const seen = list.map((c) => `${codeOf(c) || `fields: ${Object.keys(c).join("/")}`} ${c.name ?? ""}`.trim()).join(", ");
        throw new SyncError("WRONG_DATABASE", `BUSYCARE_COMPANY is ${company ? `"${company}"` : "not set"}. This key can open: ${seen}`);
      }
      companyCode = codeOf(found);
      log(`[busy] company: ${companyCode} ${found.name ?? found.company_name ?? ""}`);
    },
    async checkSchema() {
      return { ok: true, observed: {}, diffs: [] }; // mapRows checks the fields on every read
    },
    async pullItemCodes() {
      return (await loadItems()).map(({ busy_code, busy_stamp }) => ({ busy_code, busy_stamp }));
    },
    async pullItems(codes) {
      const wanted = new Set(codes);
      return (await loadItems()).filter((r) => wanted.has(r.busy_code));
    },
    async pullStock() {
      const all = await loadItems();
      const qty = new Map((await timed("stock", "/v1/stock", STOCK_MAP)).map((r) => [r.busy_name, r.stock_qty ?? 0]));
      const noRow = all.filter((r) => !qty.has(r.busy_name)).length;
      if (noRow) stats.warnings.push(`${noRow} items have no stock row in BUSY; saved as 0`);
      stock = all.map((r) => ({ busy_code: r.busy_code, stock_qty: qty.get(r.busy_name) ?? 0 }));
      return stock;
    },
    /** Items in stock with their price and quantity, for the owner to compare with the BUSY screen. */
    async preview() {
      const byCode = new Map((stock ?? []).map((s) => [s.busy_code, s.stock_qty]));
      return (items ?? []).map((r) => ({ name: r.busy_name, price: r.sale_price, stock: byCode.get(r.busy_code) ?? 0 })).filter((r) => r.stock > 0);
    },
    /** Website codes of the items with these BUSY names. */
    codesByName(names) {
      return names.filter((n) => assignment?.codeByName.has(n)).map((n) => [assignment.codeByName.get(n), n]);
    },
    unusedFields: () => unused,
    /** How fresh BUSY's data on the API side is, exactly as the API words it. */
    async syncStatus() {
      return api.get("/v1/sync-status", { company: companyCode });
    },
    /** What the name matching did (used for the switch report). */
    matching() {
      if (!assignment) return null;
      const kept = new Set(assignment.codeByName.values());
      return { matched: assignment.matched, created: assignment.created, notIn001: state.filter((r) => !kept.has(r.busy_code)) };
    },
  };
}
