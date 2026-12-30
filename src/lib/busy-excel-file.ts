// Server only: writes the rows of busy-excel.ts as an .xlsx file.
import writeExcelFile from "write-excel-file/node";
import { COLUMNS, exportRows, type ExportOrder } from "./busy-excel.ts";

export async function busyExcelFile(orders: ExportOrder[]): Promise<Buffer> {
  const header = COLUMNS.map((c) => ({ value: c.title, fontWeight: "bold" as const }));
  const rows = exportRows(orders).map((row) =>
    row.map((v) => (v === null ? null : v instanceof Date ? { value: v, type: Date, format: "dd-mm-yyyy" } : typeof v === "number" ? { value: v, type: Number } : { value: v, type: String })),
  );
  return writeExcelFile([header, ...rows], { sheet: "Sales", columns: COLUMNS.map((c) => ({ width: c.width })), stickyRowsCount: 1 }).toBuffer();
}
