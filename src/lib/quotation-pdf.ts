// The SK Traders quotation / invoice as a PDF, laid out like the one BUSY prints (positions measured from BUSY's own
// quotation 1176, in points from the top-left of an A4 page). Server only: called by /q/[token]/[doc].
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { SELLER } from "./seller.ts";
import { amount, amountInWords, GST_STATES, taxSummary, type DocKind, type PublicOrder } from "./web-order.ts";

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const LEFT = 21.5;
const RIGHT = 566.4;
const TOP = 21.5;
const BOTTOM = 749.5;
const HEAD_BOTTOM = 111.1; // company block
const PARTY_BOTTOM = 204.7;
const TABLE_TOP = 227.9; // below the column titles
const ROW_H = 23.8;
const GOODS_BOTTOM = 586.8; // last page: freight + totals start here
const FREIGHT_BOTTOM = 610.6;
const TOTAL_BOTTOM = 632.7;
const SIGN_TOP = 703.6;
const MONEY_X = 496.9; // left edge of the freight / grand total boxes
// Column edges: S.N. | Description | Qty | HSN | Unit | Price | Gst % | GST Amt | Amount
const COLS = [LEFT, 43.9, 213.4, 256.8, 300.2, 335.6, 390.9, 434.3, 489.5, RIGHT];
const PAD = 2;
const THIN = 0.6;
const RED = rgb(0.93, 0.05, 0.05);
const BLACK = rgb(0, 0, 0);
const ROWS_LAST = Math.floor((GOODS_BOTTOM - TABLE_TOP) / ROW_H); // rows that fit above the totals
const ROWS_FULL = Math.floor((BOTTOM - TABLE_TOP) / ROW_H) - 1; // a page that only continues (one row for "Continued")

type Fonts = { regular: PDFFont; bold: PDFFont; italic: PDFFont; boldItalic: PDFFont };
type TextStyle = { font?: PDFFont; size?: number; color?: ReturnType<typeof rgb>; align?: "left" | "right" | "center"; maxWidth?: number };

const date = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", year: "numeric" });
const ddmmyyyy = (d: Date) => date.format(d).replace(/\//g, "-");

/** The built-in PDF fonts only know Western letters. Swap look-alikes and drop the rest, so no name can break the PDF. */
export function printable(text: string): string {
  return text
    .replace(/[\u2018\u2019\u2032]/g, "'").replace(/[\u201C\u201D\u2033]/g, '"').replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/\u20B9/g, "Rs. ").replace(/\u00D7/g, "x")
    .normalize("NFKD").replace(/[^\x20-\x7E]/g, "").replace(/\s+/g, " ").trim();
}

/** Goods per page. Every page but the last is full; the last one also has to hold the totals. */
export function paginateLines(count: number): number[] {
  const pages: number[] = [];
  let left = count;
  while (left > ROWS_LAST) {
    const take = Math.min(left, ROWS_FULL);
    pages.push(take);
    left -= take;
  }
  pages.push(left); // may be 0: a last page with only the totals
  return pages;
}

export async function renderOrderPdf(order: PublicOrder, kind: DocKind): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const [regular, bold, italic, boldItalic] = await Promise.all(
    [StandardFonts.Helvetica, StandardFonts.HelveticaBold, StandardFonts.HelveticaOblique, StandardFonts.HelveticaBoldOblique].map((f) => pdf.embedFont(f)),
  );
  const fonts: Fonts = { regular, bold, italic, boldItalic };
  const invoice = kind === "invoice";
  const number = invoice ? order.invoice_no! : order.quote_no;
  pdf.setTitle(`${SELLER.name} ${invoice ? "Invoice" : "Quotation"} ${printable(number)}`);
  pdf.setAuthor(SELLER.name);

  const pages = paginateLines(order.lines.length);
  let next = 0;
  pages.forEach((count, i) => {
    const page = pdf.addPage([PAGE_W, PAGE_H]);
    const d = pen(page, fonts);
    const last = i === pages.length - 1;
    drawHead(d, fonts, order, invoice, number, pages.length > 1 ? `Page ${i + 1} of ${pages.length}` : null);
    drawLines(d, fonts, order, next, count, last ? GOODS_BOTTOM : BOTTOM);
    next += count;
    if (last) drawTotals(d, fonts, order);
    else d.text("Continued on the next page", RIGHT - 6, BOTTOM - 15, { font: fonts.italic, size: 8, align: "right" });
  });
  return pdf.save();
}

type Pen = ReturnType<typeof pen>;
// Everything below thinks in "points from the top"; PDF counts from the bottom, so the pen flips it.
function pen(page: PDFPage, fonts: Fonts) {
  return {
    /** y = top of the text. Too long for maxWidth → shrinks to 6 pt, then cuts with "...". */
    text(raw: string, x: number, y: number, { font = fonts.regular, size = 8, color = BLACK, align = "left", maxWidth }: TextStyle = {}) {
      let s = printable(raw);
      let pt = size;
      if (maxWidth) {
        while (pt > 6 && font.widthOfTextAtSize(s, pt) > maxWidth) pt -= 0.25;
        if (font.widthOfTextAtSize(s, pt) > maxWidth) {
          while (s && font.widthOfTextAtSize(`${s}...`, pt) > maxWidth) s = s.slice(0, -1);
          s = `${s.trimEnd()}...`;
        }
      }
      const w = font.widthOfTextAtSize(s, pt);
      const left = align === "right" ? x - w : align === "center" ? x - w / 2 : x;
      page.drawText(s, { x: left, y: PAGE_H - y - size * 0.8, size: pt, font, color });
      return { left, right: left + w };
    },
    line(x0: number, y0: number, x1: number, y1: number) {
      page.drawLine({ start: { x: x0, y: PAGE_H - y0 }, end: { x: x1, y: PAGE_H - y1 }, thickness: THIN, color: BLACK });
    },
  };
}

function drawHead(d: Pen, f: Fonts, order: PublicOrder, invoice: boolean, number: string, pageLabel: string | null) {
  d.line(LEFT, TOP, RIGHT, TOP);
  d.line(LEFT, BOTTOM, RIGHT, BOTTOM);
  d.line(LEFT, TOP, LEFT, BOTTOM);
  d.line(RIGHT, TOP, RIGHT, BOTTOM);

  const mid = (LEFT + RIGHT) / 2;
  d.text(`GSTIN  :  ${SELLER.gstin}`, 26.1, 28.1, { font: f.bold, size: 10 });
  if (pageLabel) d.text(pageLabel, RIGHT - 4.6, 28.1, { align: "right" });
  const title = d.text(invoice ? "Invoice" : "Estimate/Quotation", mid, 40.3, { font: f.bold, size: 11, align: "center" });
  d.line(title.left, 50.8, title.right, 50.8);
  d.text(SELLER.name, mid, 53.6, { font: f.bold, size: 18, color: RED, align: "center" });
  d.text(SELLER.address[0], mid, 71.8, { size: 10, align: "center" });
  d.text(SELLER.address[1], mid, 83.6, { size: 10, align: "center" });
  d.text(`Tel. : ${SELLER.phone}   email : ${SELLER.email}`, mid, 95.2, { font: f.boldItalic, align: "center" });
  d.line(LEFT, HEAD_BOTTOM, RIGHT, HEAD_BOTTOM);

  d.line(291.7, HEAD_BOTTOM, 291.7, PARTY_BOTTOM);
  d.text("Party Details :", 26.1, 118.9, { font: f.boldItalic, size: 10 });
  const party = 260;
  d.text(printable(order.party_name) || "Customer", 26.1, 130.8, { size: 10, maxWidth: party });
  wrap(printable(order.party_address ?? ""), f.regular, 10, party).slice(0, 3).forEach((l, i) => d.text(l, 26.1, 142.7 + i * 11.9, { size: 10, maxWidth: party }));
  if (order.party_state) d.text(`State : ${GST_STATES[order.party_state] ?? order.party_state} (${order.party_state})`, 26.1, 178.4, { size: 10, maxWidth: party });
  d.text("GSTIN / UIN", 26.1, 190.3, { size: 10 });
  d.text(":", 109.7, 190.3, { size: 10 });
  d.text(order.party_gstin ?? "", 120.8, 190.3, { size: 10 });

  const rows: [string, string][] = [
    [invoice ? "Invoice No." : "Quotation No.", number],
    ["Dated", invoice ? order.invoice_date!.split("-").reverse().join("-") : ddmmyyyy(new Date(order.created_at))],
    ...(invoice ? [["Quotation No.", order.quote_no] as [string, string]] : []),
  ];
  rows.forEach(([label, value], i) => {
    const y = 118.9 + i * 11.9;
    d.text(label, 295.1, y, { size: 10 });
    d.text(":", 378.7, y, { size: 10 });
    d.text(value, 389.8, y, { size: 10, maxWidth: 172 });
  });
  d.line(LEFT, PARTY_BOTTOM, RIGHT, PARTY_BOTTOM);
}

const CELLS = ["right", "left", "right", "left", "left", "right", "right", "right", "right"] as const;

function drawRow(d: Pen, y: number, cells: string[], font: PDFFont) {
  cells.forEach((c, i) => {
    const gap = i === cells.length - 1 ? 10 : i === 0 ? 3 : PAD; // the Amount column sits a little off the frame, as in BUSY
    d.text(c, CELLS[i] === "right" ? COLS[i + 1] - gap : COLS[i] + PAD, y, { font, align: CELLS[i], maxWidth: COLS[i + 1] - COLS[i] - PAD - gap });
  });
}

function drawLines(d: Pen, f: Fonts, order: PublicOrder, from: number, count: number, bottom: number) {
  drawRow(d, 213.1, ["S.N.", "Description of Goods", "Qty.", "HSN/SAC", "Unit", "Price", "Gst %", "GST Amt.", "Amount (Rs.)"], f.bold);
  d.line(LEFT, TABLE_TOP, RIGHT, TABLE_TOP);
  const end = TABLE_TOP + count * ROW_H;
  order.lines.slice(from, from + count).forEach((l, i) => {
    const y = TABLE_TOP + i * ROW_H;
    const priced = l.amount != null;
    drawRow(d, y + 8.5, [
      `${from + i + 1}.`, l.name, l.qty.toFixed(2), l.hsn ?? "", l.unit,
      l.price == null ? "On request" : amount(l.price), l.gst == null ? "" : `${l.gst}%`, priced ? amount(l.tax!) : "", priced ? amount(l.amount!) : "",
    ], f.regular);
    d.line(LEFT, y + ROW_H, RIGHT, y + ROW_H);
  });
  COLS.slice(1, -1).forEach((x) => d.line(x, PARTY_BOTTOM, x, end));
  if (bottom === GOODS_BOTTOM) d.line(LEFT, GOODS_BOTTOM, RIGHT, GOODS_BOTTOM);
}

function drawTotals(d: Pen, f: Fonts, order: PublicOrder) {
  const units = order.lines.reduce((s, l) => s + l.qty, 0);
  d.text("Add  :  Freight & Forwarding Charges", 417, 594, { font: f.italic, align: "right" });
  d.text(order.freight == null ? "To be added" : amount(order.freight), RIGHT - 4, 594, { align: "right" });
  d.line(LEFT, FREIGHT_BOTTOM, RIGHT, FREIGHT_BOTTOM);
  d.line(MONEY_X, GOODS_BOTTOM, MONEY_X, TOTAL_BOTTOM);
  d.line(MONEY_X, TOTAL_BOTTOM, RIGHT, TOTAL_BOTTOM);

  d.text("Grand Total", 219.1, 617.5, { font: f.bold, align: "right" });
  d.text(units.toFixed(2), 262.5, 617.5, { font: f.bold, align: "right" });
  d.line(222, TOTAL_BOTTOM - 4, 262.5, TOTAL_BOTTOM - 4);
  d.text("Units", 267, 617.5, { font: f.bold });
  if (order.unpriced > 0) d.text(`+ ${order.unpriced} item${order.unpriced === 1 ? "" : "s"} on request`, 400, 617.5, { font: f.italic, align: "right" });
  d.text("Rs.", MONEY_X - 6, 617.5, { font: f.bold, align: "right" });
  d.text(amount(order.total), RIGHT - 4, 617.5, { font: f.bold, align: "right" });

  // Same state as the shop → CGST + SGST, otherwise IGST (also when the state isn't known, as on BUSY's quotations).
  const local = order.party_state === SELLER.stateCode;
  const taxes = local ? ["CGST Amt.", "SGST Amt."] : ["IGST Amt."];
  const right = [116.8, 160.2, ...(local ? [204, 252] : [207.5])];
  const row = (y: number, label: string, taxable: number, tax: number, font: PDFFont) => {
    const half = Math.round(tax * 50) / 100;
    d.text(label, 26.1, y, { font });
    [taxable, ...(local ? [half, tax - half] : [tax]), tax].forEach((n, i) => d.text(amount(n), right[i], y, { font, align: "right" }));
  };
  const summary = taxSummary(order.lines);
  const step = Math.min(11.4, 34.2 / Math.max(3, summary.length + 1)); // many GST rates: tighter rows, same box
  d.text("Tax Rate", 26.1, 640, { font: f.bold });
  ["Taxable Amt.", ...taxes, "Total Tax"].forEach((t, i) => d.text(t, right[i], 640, { font: f.bold, size: 7.5, align: "right" }));
  const end = right[right.length - 1];
  d.line(26.1, 650.3, end, 650.3);
  summary.forEach((s, i) => row(652.5 + i * step, `${s.rate}%`, s.taxable, s.tax, f.regular));
  const totalY = 652.5 + Math.max(2, summary.length) * step;
  d.line(26.1, totalY - 1.6, end, totalY - 1.6);
  row(totalY, "Total", summary.reduce((a, s) => a + s.taxable, 0), summary.reduce((a, s) => a + s.tax, 0), f.bold);
  d.line(26.1, totalY + 9, end, totalY + 9);
  d.text(amountInWords(order.total), 26.1, 689.5, { font: f.bold, size: 10, maxWidth: RIGHT - 32 });

  d.line(LEFT, SIGN_TOP, RIGHT, SIGN_TOP);
  d.text(`For ${SELLER.name}`, RIGHT - 13, 712, { font: f.bold, size: 10, align: "right" });
  d.text("Authorised Signatory", RIGHT - 13, 736, { font: f.bold, size: 10, align: "right" });
}

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = [];
  for (const word of text.split(" ").filter(Boolean)) {
    const joined = out.length ? `${out[out.length - 1]} ${word}` : word;
    if (out.length && font.widthOfTextAtSize(joined, size) <= width) out[out.length - 1] = joined;
    else out.push(word);
  }
  return out;
}
