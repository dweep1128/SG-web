// Self-check for the quotation maths, wording and page breaks. The fixture is BUSY's own quotation 1176 (26-12-2026).
// Run: npm run check:quotation            exits non-zero on failure
//      npm run check:quotation -- out.pdf  also writes the PDF, to compare by eye
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { paginateLines, printable, renderOrderPdf } from "../src/lib/quotation-pdf.ts";
import { amount, amountInWords, previewTotal, taxSummary, type OrderLine, type PublicOrder } from "../src/lib/web-order.ts";

const row = (name: string, qty: number, hsn: string, unit: string, price: number, gst: number, tax: number, total: number): OrderLine =>
  ({ sku: "0", name, qty, hsn, unit, price, gst, taxable: qty * price, tax, amount: total });
export const lines: OrderLine[] = [
  row("INDICATOR HOLDER (SINGLE POINT)", 5, "8466", "Pcs.", 25, 18, 22.5, 147.5),
  row("HEAD LIGHT HOLDER", 2, "8466", "Pcs.", 50, 18, 18, 118),
  row("SL FRONT HOLDER ASSY.", 2, "8714", "SET", 70, 18, 25.2, 165.2),
  row("CONVATER SMALL 10AMP 4 PIN WITH USB", 4, "8714", "Pcs.", 200, 18, 144, 944),
  row("DC CONVERTER 36-72 SMALL WITH USB (3PIN)", 2, "8536", "Pcs.", 220, 18, 79.2, 519.2),
  row("DRUM PLATE FRONT", 2, "8714", "Pcs.", 290, 18, 104.4, 684.4),
  row("CONVERTER 36-72 10AMP SMALL", 2, "8536", "Pcs.", 200, 18, 72, 472),
  row("REAR BRAKE CABLE 84''", 2, "8714", "Pcs.", 70, 18, 25.2, 165.2),
  row("SCOOTER RAIN COVER", 5, "8714", "Pcs.", 130, 5, 32.5, 682.5),
  row("SWITCH ASSY MAGNUS TYPE", 2, "8714", "SET", 550, 18, 198, 1298),
  row("FRONT SHOCKER DISC 27MM", 2, "8714", "SET", 1250, 18, 450, 2950),
];

// BUSY's printed figures
assert.equal(previewTotal(lines, 690), 8836);
assert.equal(lines.reduce((s, l) => s + l.amount!, 690), 8836);
assert.deepEqual(taxSummary(lines), [{ rate: 18, taxable: 6325, tax: 1138.5 }, { rate: 5, taxable: 650, tax: 32.5 }]);
assert.equal(amountInWords(8836), "Rupees Eight Thousand Eight Hundred Thirty Six Only");

assert.equal(amountInWords(0), "Rupees Zero Only");
assert.equal(amountInWords(100000), "Rupees One Lakh Only");
assert.equal(amountInWords(12345678.05), "Rupees One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight and Five Paise Only");
assert.equal(amount(123456.5), "1,23,456.50");
assert.equal(printable("श्री “RK” Motors – 60V × 2 ₹5"), '"RK" Motors - 60V x 2 Rs. 5');

// every line lands on exactly one page, and the last page always has room for the totals
for (let n = 1; n <= 200; n++) {
  const pages = paginateLines(n);
  assert.equal(pages.reduce((a, b) => a + b, 0), n);
  assert.ok(pages.at(-1)! <= 15);
}
assert.equal(paginateLines(15).length, 1);

const order: PublicOrder = {
  quote_no: "WEB-1001", status: "new", party_name: "SP MOTORS", party_address: null, party_state: null, party_gstin: null,
  lines, freight: 690, total: 8836, unpriced: 0, invoice_no: null, invoice_date: null, created_at: "2026-12-26T06:00:00Z",
};
const pdf = await renderOrderPdf(order, "quotation");
assert.equal(Buffer.from(pdf.slice(0, 5)).toString(), "%PDF-");
await renderOrderPdf({ ...order, party_name: "श्री राम", lines: Array.from({ length: 60 }, (_, i) => ({ ...lines[i % 11], name: `${"LONG NAME ".repeat(12)}₹` })) }, "quotation");

const out = process.argv[2];
if (out) writeFileSync(out, pdf);
console.log("quotation checks passed");
