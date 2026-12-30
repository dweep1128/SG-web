// The Excel file staff import into BUSY: Administration → Data Export Import → Import Vouchers From Excel, type "Sales".
// Columns A C E G H I J K are the ones in SK Traders' existing BUSY import format: don't move them. BUSY ignores the
// others; they let staff check each bill against what the customer was quoted and paid.
import type { WebOrder } from "./web-order.ts";
import { GST_STATES, showPhone } from "./web-order.ts";

export type ExportOrder = Pick<WebOrder, "quote_no" | "party_name" | "party_state" | "phone" | "lines" | "freight" | "total" | "paid_amount"> & { bill_no: string; bill_date: string };
export type ExportData = { orders: ExportOrder[]; skipped: string[] };

type Value = string | number | Date | null;
export const COLUMNS: { title: string; width: number; value: (o: ExportOrder, l: ExportOrder["lines"][number]) => Value; once?: true }[] = [
  { title: "Bill Date", width: 12, value: (o) => new Date(`${o.bill_date}T00:00:00Z`) }, // A
  { title: "Quotation No", width: 13, value: (o) => o.quote_no },
  { title: "Bill No", width: 14, value: (o) => o.bill_no }, // C
  { title: "Phone", width: 14, value: (o) => showPhone(o.phone) },
  { title: "Party Name", width: 30, value: (o) => o.party_name }, // E
  { title: "State", width: 16, value: (o) => (o.party_state ? GST_STATES[o.party_state] ?? o.party_state : null) },
  { title: "Item Name", width: 44, value: (_, l) => l.busy_name }, // G: exactly as in BUSY, double spaces included
  { title: "Qty", width: 8, value: (_, l) => l.qty }, // H
  { title: "Unit", width: 8, value: (_, l) => l.unit }, // I
  { title: "Price", width: 11, value: (_, l) => l.price }, // J: before GST
  { title: "Amount", width: 12, value: (_, l) => l.taxable ?? null }, // K: qty x price
  { title: "GST %", width: 8, value: (_, l) => l.gst },
  { title: "GST Amount", width: 12, value: (_, l) => l.tax ?? null },
  { title: "Freight", width: 10, once: true, value: (o) => o.freight ?? 0 },
  { title: "Total quoted", width: 13, once: true, value: (o) => o.total },
  { title: "Paid", width: 12, once: true, value: (o) => o.paid_amount },
];

/** One row per item; bill, date and party are repeated on each, which is how BUSY groups rows into one bill. */
export const exportRows = (orders: ExportOrder[]): Value[][] =>
  orders.flatMap((o) => o.lines.map((l, i) => COLUMNS.map((c) => (c.once && i > 0 ? null : c.value(o, l)))));
