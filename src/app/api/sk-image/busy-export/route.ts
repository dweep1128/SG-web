import type { ExportData } from "@/lib/busy-excel";
import { busyExcelFile } from "@/lib/busy-excel-file";
import { SHOP_TIME_ZONE } from "@/lib/site";
import { requireStaff } from "@/lib/supabase-server";

// "Download for BUSY" on the Orders page: every paid order that isn't billed yet, as an Excel file. POST, because the
// first download gives each order its bill number (web_orders_export in supabase/web-orders.sql).
export async function POST() {
  const supabase = await requireStaff();
  if (!supabase) return Response.json({ error: "Not signed in" }, { status: 401 });
  const { data, error } = await supabase.rpc("web_orders_export");
  if (error) {
    console.error("[busy-export]", error);
    return Response.json({ error: "Could not read the orders. Try again in a minute." }, { status: 503 });
  }
  const { orders, skipped } = data as ExportData;
  if (!orders.length) return Response.json({ error: skipped.length ? `Not possible for ${skipped.join(", ")}: they have items that are not in BUSY. Bill them by hand.` : "No paid orders are waiting for a bill." }, { status: 409 });

  const day = new Intl.DateTimeFormat("en-CA", { timeZone: SHOP_TIME_ZONE }).format(new Date());
  return new Response(new Uint8Array(await busyExcelFile(orders)), {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="BUSY-sales-${day}.xlsx"`,
      "cache-control": "no-store",
      "x-orders": String(orders.length),
      "x-skipped": skipped.join(", "),
    },
  });
}
