// Self-check for the BUSY import file: columns, one row per item, totals. Run: npm run check:excel [-- out.xlsx]
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { busyExcelFile } from "../src/lib/busy-excel-file.ts";
import { COLUMNS, exportRows, type ExportOrder } from "../src/lib/busy-excel.ts";

const line = (busy_name: string, qty: number, price: number, gst: number) =>
  ({ sku: "1", name: busy_name, busy_name, hsn: "8714", unit: "Pcs.", qty, price, gst, taxable: qty * price, tax: (qty * price * gst) / 100, amount: qty * price * (1 + gst / 100), source: "busy" as const, key: "1" });
const order: ExportOrder = {
  bill_no: "W1/2026-27", bill_date: "2026-12-30", quote_no: "WEB-1001", party_name: "TEST PARTY", party_state: "06", phone: "919812012345",
  lines: [line("CHARGER  60V", 2, 330, 18), line("DL FOOTBOARD", 5, 100, 18)], freight: 100, total: 1468.8, paid_amount: 1468.8,
};

// the letters mapped in BUSY's Sales import format
const letter = (title: string) => String.fromCharCode(65 + COLUMNS.findIndex((c) => c.title === title));
assert.deepEqual(["Bill Date", "Bill No", "Party Name", "Item Name", "Qty", "Unit", "Price", "Amount"].map(letter), ["A", "C", "E", "G", "H", "I", "J", "K"]);

const rows = exportRows([order]);
assert.equal(rows.length, 2);
assert.equal(rows[0][6], "CHARGER  60V"); // BUSY's double space survives
assert.deepEqual(rows.map((r) => [r[2], r[4]]), [["W1/2026-27", "TEST PARTY"], ["W1/2026-27", "TEST PARTY"]]);
assert.deepEqual([rows[0][14], rows[1][14]], [1468.8, null]); // totals once per bill
assert.equal(rows.reduce((s, r) => s + Number(r[10]) + Number(r[12]), 100), 1468.8); // goods + GST + freight = what was quoted

const file = await busyExcelFile([order]);
assert.equal(file.subarray(0, 2).toString(), "PK");
const out = process.argv[2];
if (out) writeFileSync(out, file);
console.log("busy excel checks passed");
