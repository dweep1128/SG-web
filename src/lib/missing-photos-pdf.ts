// The staff checklist of products that still have no photo, as an A4 PDF. Server only.
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { printable } from "./quotation-pdf.ts";

export type MissingPhotoItem = {
  code: string; // BUSY code, or the portal product's SKU
  portal: boolean; // added in SK-image, not in BUSY
  name: string; // BUSY name (or the portal product's name)
  displayName: string | null;
  group: string; // BUSY group / category
  unit: string | null;
  price: number | null;
  stock: number | null;
};

const W = 595.28;
const H = 841.89;
const M = 28;
const FOOT = 40;
const SIZE = 9;
const SMALL = 7.5;
const LINE = 11;
const GREY = rgb(0.42, 0.42, 0.42);
const RULE = rgb(0.8, 0.8, 0.8);
const BAND = rgb(0.93, 0.93, 0.9);
// x of each column: No. | BUSY code | Item name | Price | Stock | Done
const X = { no: M, code: M + 30, name: M + 92, price: 420, stock: 472, done: W - M - 14 };
const NAME_W = X.price - X.name - 40;

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    const next = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(next, size) <= width) { line = next; continue; }
    if (line) lines.push(line);
    line = word;
    while (font.widthOfTextAtSize(line, size) > width && line.length > 1) { // one word wider than the column
      let cut = line.length - 1;
      while (cut > 1 && font.widthOfTextAtSize(line.slice(0, cut), size) > width) cut--;
      lines.push(line.slice(0, cut));
      line = line.slice(cut);
    }
  }
  if (line) lines.push(line);
  return lines.length ? lines : [""];
}

const money = (n: number | null) => (n != null && n > 0 ? n.toLocaleString("en-IN", { maximumFractionDigits: 2 }) : "-");

export async function renderMissingPhotosPdf(items: MissingPhotoItem[], date: string): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  pdf.setTitle(`Items without photos - ${date}`);

  const sorted = [...items].sort((a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name));
  let page!: PDFPage;
  let y = 0;
  const text = (s: string, x: number, atY: number, font = regular, size = SIZE, color = rgb(0, 0, 0)) =>
    page.drawText(s, { x, y: atY, font, size, color });
  const right = (s: string, x: number, atY: number) => text(s, x - regular.widthOfTextAtSize(s, SIZE), atY);
  const band = (label: string) => {
    page.drawRectangle({ x: M, y: y - 5, width: W - 2 * M, height: 16, color: BAND });
    text(label, M + 4, y, bold, SIZE);
    y -= 19;
  };
  const newPage = () => {
    page = pdf.addPage([W, H]);
    y = H - M - 12;
    text("Items without photos", M, y, bold, 15);
    text(`${sorted.length} items  |  ${date}`, W - M - regular.widthOfTextAtSize(`${sorted.length} items  |  ${date}`, SIZE), y, regular, SIZE, GREY);
    y -= 15;
    text("Find the item in SK-image by its BUSY code or name, add the photo, then tick the box.", M, y, regular, SMALL, GREY);
    y -= 20;
    text("No.", X.no, y, bold);
    text("BUSY code", X.code, y, bold);
    text("Item name", X.name, y, bold);
    text("Price (Rs)", X.price - 24, y, bold);
    text("Stock", X.stock, y, bold);
    text("Done", X.done - 10, y, bold);
    y -= 7;
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 1 });
    y -= 13;
  };

  newPage();
  let group: string | null = null;
  sorted.forEach((item, i) => {
    const name = wrap(printable(item.name) || `Item ${item.code}`, bold, SIZE, NAME_W);
    const shown = printable(item.displayName ?? "");
    const alias = shown ? wrap(`On website: ${shown}`, regular, SMALL, NAME_W) : [];
    const height = (name.length + alias.length) * LINE + 7;
    const groupName = printable(item.group) || "Other";
    const newGroup = groupName !== group;
    if (y - height - (newGroup ? 19 : 0) < FOOT) {
      newPage();
      band(newGroup ? groupName : `${groupName} (continued)`);
    } else if (newGroup) band(groupName);
    group = groupName;

    right(String(i + 1), X.no + 20, y);
    text(printable(item.code), X.code, y, bold, 10);
    if (item.portal) text("not in BUSY", X.code, y - LINE, regular, SMALL, GREY);
    name.forEach((l, n) => text(l, X.name, y - n * LINE, bold));
    alias.forEach((l, n) => text(l, X.name, y - (name.length + n) * LINE, regular, SMALL, GREY));
    right(money(item.price), X.price + 22, y);
    const unit = printable(item.unit ?? "").replace(/\.$/, "").toLowerCase();
    text(item.stock == null ? "-" : `${item.stock} ${unit}`.trim(), X.stock, y);
    page.drawRectangle({ x: X.done - 4, y: y - 3, width: 11, height: 11, borderWidth: 0.8, borderColor: rgb(0, 0, 0) });
    y -= Math.max(height, item.portal ? 2 * LINE + 7 : 0);
    page.drawLine({ start: { x: M, y: y + LINE - 1 }, end: { x: W - M, y: y + LINE - 1 }, thickness: 0.4, color: RULE });
    y -= 2;
  });

  const pages = pdf.getPages();
  pages.forEach((p, i) => {
    const label = `Page ${i + 1} of ${pages.length}`;
    p.drawText(label, { x: W - M - regular.widthOfTextAtSize(label, SMALL), y: 22, font: regular, size: SMALL, color: GREY });
  });
  return pdf.save();
}
