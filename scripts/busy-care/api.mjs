// Bharat Busy Care API client (https://api.bharatbusycare.com/docs). GET only: this file cannot write to BUSY.
import { createHash, createHmac, randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { SyncError } from "../busy-sync/busy.mjs";

const BASE = "https://api.bharatbusycare.com";
const TIMEOUT_MS = 20_000;
const MAX_TRIES = 3; // with MAX_WAIT_S this stays inside the sync's 4 min deadline
const MAX_WAIT_S = 45;
const DEFAULT_WAIT_S = 5;
const PAGE_LIMIT = 500;
const MAX_PAGES = 200;
const USER_AGENT = "SKTraders-Website-Sync/1.0 (+https://www.sktraders.org.in)"; // says who we are, so they can allow it
const INDIA_OFFSET_MS = 5.5 * 3600e3;

const enc = (s) =>
  encodeURIComponent(String(s))
    .replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase())
    .replace(/%20/g, "+"); // same output as Python's urlencode, which the API's own example signs
export const buildQuery = (q) => Object.keys(q).sort().map((k) => `${enc(k)}=${enc(q[k])}`).join("&");

/** DD-MM-YYYY HH:MM:SS in India time, whatever the machine's own time zone is. */
export function indiaTime(now = Date.now()) {
  const [d, t] = new Date(now + INDIA_OFFSET_MS).toISOString().split("T");
  return `${d.split("-").reverse().join("-")} ${t.slice(0, 8)}`;
}

export function sign({ secret, method, path, query, time, nonce, body = "" }) {
  const bodyHash = createHash("sha256").update(body).digest("hex");
  return createHmac("sha256", secret).update([method, path, query, time, nonce, bodyHash].join("\n")).digest("hex");
}

/** The one list inside a response, whatever its key is called. Refuses to guess between two. */
export function listIn(json, label) {
  if (Array.isArray(json)) return json;
  const lists = Object.values(json ?? {}).filter(Array.isArray);
  if (lists.length !== 1) throw new SyncError("PARSE_FAILED", `${label}: expected one list, found ${lists.length} (keys: ${Object.keys(json ?? {}).join(", ")})`);
  return lists[0];
}

/** A web page instead of JSON comes from something in front of the API (a firewall): say who sent it and what it says. */
function describePage(res, text) {
  const words = text.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
  return `(not from the API itself; server: ${res.headers.get("server") ?? "unknown"}${res.headers.get("cf-mitigated") ? `, cf-mitigated: ${res.headers.get("cf-mitigated")}` : ""}, Ray ID: ${res.headers.get("cf-ray") ?? "none"}, ${indiaTime()} India time) ${words}`;
}

/**
 * After a block: is it our request or our server? Asks for the public docs page and the API with nothing of ours in the
 * request (no key, signature or name). Blocked as well = it is the server's address, not our code. One try each.
 */
export async function diagnoseBlock(base = BASE) {
  const out = [];
  for (const path of ["/docs", "/v1/companies"]) {
    try {
      const res = await fetch(base + path, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      const blocked = Boolean(res.headers.get("cf-mitigated"));
      out.push(`${path} without key or headers: HTTP ${res.status}, ${blocked ? "blocked by Cloudflare" : "reached their server"} (Ray ID ${res.headers.get("cf-ray") ?? "none"})`);
      await res.body?.cancel();
    } catch (err) {
      out.push(`${path} without key or headers: ${err.message}`);
    }
  }
  return out;
}

const statusFor = (http, json) => http === 403 && !json ? "BUSY_BLOCKED" : (http === 401 || http === 403 ? "BUSY_LOGIN_FAILED" : http === 409 ? "BUSY_REFRESHING" : http === 429 ? "RATE_LIMITED" : "BUSY_QUERY_FAILED");

export function createApi({ keyId, secret, base = BASE, fetch: doFetch = fetch, wait = (s) => sleep(s * 1000) }) {
  if (!keyId || !secret) throw new SyncError("CONFIG_ERROR", "BUSYCARE_KEY_ID and BUSYCARE_SECRET are not set.");
  const stats = { requests: 0, dayRemaining: null };

  async function get(path, params = {}) {
    const query = buildQuery(params);
    for (let tries = 1; ; tries++) {
      const time = indiaTime();
      const nonce = randomBytes(16).toString("hex"); // a nonce works once, so every try signs again
      const headers = { accept: "application/json", "user-agent": USER_AGENT, "X-Key-Id": keyId, "X-Time": time, "X-Nonce": nonce, "X-Signature": sign({ secret, method: "GET", path, query, time, nonce }) };
      stats.requests++;
      let res;
      let text;
      try {
        res = await doFetch(base + path + (query ? `?${query}` : ""), { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
        text = await res.text();
      } catch (err) {
        throw new SyncError("BUSY_UNREACHABLE", `${path}: ${err.message}`);
      }
      stats.dayRemaining = res.headers.get("x-day-remaining") ?? stats.dayRemaining;
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {
        // a non-JSON body falls through to the error below
      }
      if (res.ok && json && json.ok !== false) return json;
      const seconds = Number(res.headers.get("retry-after")) || DEFAULT_WAIT_S;
      if ((res.status === 409 || res.status === 429) && tries < MAX_TRIES && seconds <= MAX_WAIT_S) {
        await wait(seconds);
        continue;
      }
      throw Object.assign(new SyncError(statusFor(res.status, json), `${path}: HTTP ${res.status} ${json ? `${json.error ?? ""} ${json.message ?? ""}` : describePage(res, text)}`.trim()), { http: res.status });
    }
  }

  async function pages(path, params) {
    const rows = [];
    let page = 1;
    for (let n = 0; n < MAX_PAGES; n++) {
      const json = await get(path, { ...params, page });
      rows.push(...listIn(json, path));
      if (!json.next_page) return rows;
      const next = Number(json.next_page);
      if (!(next > page)) throw new SyncError("PARSE_FAILED", `${path}: next_page did not move past ${page}`);
      page = next;
    }
    throw new SyncError("PARSE_FAILED", `${path}: more than ${MAX_PAGES} pages`);
  }

  /** Every row of a page / next_page list. */
  async function getAll(path, params) {
    try {
      return await pages(path, { ...params, limit: PAGE_LIMIT });
    } catch (err) {
      if (err.http !== 400 && err.http !== 422) throw err;
      return pages(path, params); // this list doesn't take PAGE_LIMIT: use the API's own page size
    }
  }

  return { get, getAll, stats };
}
