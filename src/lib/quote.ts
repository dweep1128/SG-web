"use client";
// Quote list, persisted in localStorage and synced across tabs. Snapshots of name/price are stored so the
// quote page renders instantly without refetching the catalog; the dealer confirms final prices on WhatsApp anyway.
import { useSyncExternalStore } from "react";
import type { Part } from "./catalog-types";
import { SITE } from "./site";
import { amount } from "./web-order";

export type QuoteLine = Pick<Part, "code" | "sku" | "name" | "price" | "gst" | "unit"> & { qty: number };

export const MIN_QTY = 1;
export const MAX_QTY = 999;
const STORAGE_KEY = "parts-quote-v1";

let lines: QuoteLine[] | null = null; // null = not yet read from storage
const listeners = new Set<() => void>();
const EMPTY: QuoteLine[] = [];

export const clampQty = (n: number) => Math.min(MAX_QTY, Math.max(MIN_QTY, Math.round(Number.isFinite(n) ? n : MIN_QTY)));

function read(): QuoteLine[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    // Lines saved before manual products had numeric codes and no sku: the BUSY code doubles as both.
    return Array.isArray(parsed)
      ? parsed
          .filter((l) => (typeof l?.code === "number" || typeof l?.code === "string") && typeof l?.name === "string")
          .map((l) => ({ ...l, code: String(l.code), sku: String(l.sku ?? l.code), qty: clampQty(l.qty) }))
      : [];
  } catch {
    return []; // private mode / corrupt JSON: start empty rather than crash
  }
}

function write(next: QuoteLine[]) {
  lines = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* storage full or blocked — quote still works for this tab */
  }
  listeners.forEach((l) => l());
}

function snapshot(): QuoteLine[] {
  if (lines === null) lines = read();
  return lines;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY) {
      lines = read();
      listener();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function useQuote(): QuoteLine[] {
  return useSyncExternalStore(subscribe, snapshot, () => EMPTY);
}

export function addToQuote(part: Pick<Part, "code" | "sku" | "name" | "price" | "gst" | "unit">, qty: number) {
  const current = snapshot();
  const existing = current.find((l) => l.code === part.code);
  write(
    existing
      ? current.map((l) => (l.code === part.code ? { ...l, qty: clampQty(l.qty + qty) } : l))
      : [...current, { code: part.code, sku: part.sku, name: part.name, price: part.price, gst: part.gst, unit: part.unit, qty: clampQty(qty) }],
  );
}

export const setQty = (code: string, qty: number) => write(snapshot().map((l) => (l.code === code ? { ...l, qty: clampQty(qty) } : l)));
export const removeLine = (code: string) => write(snapshot().filter((l) => l.code !== code));
export const clearQuote = () => write([]);

export type QuoteContact = { name: string; phone: string; state: string; gstin: string; notes: string };
/** What POST /api/quote answers. missing = codes that are no longer in the catalog, so not on the quotation. */
export type SavedQuote = { token: string; quote_no: string; total: number; unpriced: number; missing: string[] };

// WhatsApp cuts very long messages, and the PDF has the full list anyway.
const MAX_MESSAGE_LINES = 15;

/** The normal message: quotation number + PDF link, with a short list so staff can read it without opening the PDF. */
export function buildOrderMessage(quoteLines: QuoteLine[], contact: QuoteContact, saved: SavedQuote, pdfUrl: string): string {
  const missing = new Set(saved.missing);
  const listed = quoteLines.filter((l) => !missing.has(l.code));
  const left = quoteLines.filter((l) => missing.has(l.code));
  const more = listed.length - MAX_MESSAGE_LINES;
  return [
    `Hello ${SITE.name}, I want to place this order.`,
    "",
    `*Quotation ${saved.quote_no}*`,
    pdfUrl,
    "",
    ...listed.slice(0, MAX_MESSAGE_LINES).map((l, i) => `${i + 1}. ${l.name} × ${l.qty}`),
    ...(more > 0 ? [`+ ${more} more in the quotation`] : []),
    "",
    `Total: ₹${amount(saved.total)} incl. GST, freight extra${saved.unpriced ? ` (${saved.unpriced} on request)` : ""}`,
    `Name / Shop: ${contact.name.trim()}`,
    `WhatsApp: ${contact.phone.trim()}`,
    ...(contact.notes.trim() ? [`Notes: ${contact.notes.trim()}`] : []),
    ...(left.length ? ["", "Not on the quotation, please check:", ...left.map((l) => `- ${l.name} × ${l.qty}`)] : []),
  ].join("\n");
}

/** Fallback when the quotation couldn't be saved: the whole list as text, so the order still reaches the shop. */

export function buildQuoteMessage(quoteLines: QuoteLine[], contact: QuoteContact): string {
  const totalQty = quoteLines.reduce((sum, l) => sum + l.qty, 0);
  const items = quoteLines.map((l, i) => `${i + 1}. ${l.name}\n   Code ${l.sku} · Qty ${l.qty}${l.unit ? ` ${l.unit}` : ""}`);
  return [
    `Hello ${SITE.name}, please send me a quote for:`,
    "",
    ...items,
    "",
    `Total: ${quoteLines.length} part${quoteLines.length === 1 ? "" : "s"}, ${totalQty} qty`,
    `Name / Shop: ${contact.name.trim()}`,
    ...(contact.phone.trim() ? [`Phone: ${contact.phone.trim()}`] : []),
    ...(contact.notes.trim() ? [`Notes: ${contact.notes.trim()}`] : []),
  ].join("\n");
}
