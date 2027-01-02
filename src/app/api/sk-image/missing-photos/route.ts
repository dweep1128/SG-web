import { HIDDEN_CODES } from "@/lib/hidden-items";
import { renderMissingPhotosPdf, type MissingPhotoItem } from "@/lib/missing-photos-pdf";
import { serverError } from "@/lib/sk-image-server";
import { SHOP_TIME_ZONE } from "@/lib/site";
import { requireStaff } from "@/lib/supabase-server";

const PAGE = 1000; // PostgREST's response cap

type ListRow = { source: "busy" | "manual"; product_key: string; sku: string; source_name: string; display_name: string | null; price: number | null; stock: number | null; linked_busy_code?: number | null };
type BusyInfo = { busy_code: number; busy_group_name: string | null; unit_name: string | null };
type ManualInfo = { id: number; category: string | null };

async function all<T>(query: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await query(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    rows.push(...(data as T[]));
    if ((data as T[]).length < PAGE) return rows;
  }
}

// "Photo list (PDF)" on the Products page: everything visible on the website that still has no photo.
export async function GET() {
  const supabase = await requireStaff();
  if (!supabase) return Response.json({ error: "Not signed in" }, { status: 401 });
  try {
    const [list, busy, manual] = await Promise.all([
      all<ListRow>((a, b) => supabase.from("admin_catalog").select("*").eq("hidden", false).is("primary_image_url", null).order("source").order("product_key").range(a, b)),
      all<BusyInfo>((a, b) => supabase.from("busy_items").select("busy_code, busy_group_name, unit_name").order("busy_code").range(a, b)),
      all<ManualInfo>((a, b) => supabase.from("products_manual").select("id, category").order("id").range(a, b)),
    ]);
    const busyInfo = new Map(busy.map((r) => [String(r.busy_code), r]));
    const manualInfo = new Map(manual.map((r) => [String(r.id), r]));
    const items: MissingPhotoItem[] = list
      // Not on the website as their own item: the built-in non-part list, and portal stock linked to a BUSY item.
      .filter((r) => (r.source === "busy" ? !HIDDEN_CODES.has(Number(r.product_key)) : r.linked_busy_code == null))
      .map((r) => {
        const portal = r.source === "manual";
        const info = portal ? undefined : busyInfo.get(r.product_key);
        return {
          code: portal ? r.sku : r.product_key,
          portal,
          name: r.source_name,
          displayName: r.display_name,
          group: (portal ? manualInfo.get(r.product_key)?.category : info?.busy_group_name) ?? "Other",
          unit: info?.unit_name ?? null,
          price: r.price,
          stock: r.stock,
        };
      });
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: SHOP_TIME_ZONE }).format(new Date());
    return new Response(new Uint8Array(await renderMissingPhotosPdf(items, day)), {
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `attachment; filename="items-without-photos-${day}.pdf"`,
        "cache-control": "no-store",
      },
    });
  } catch (error) {
    return serverError("Photo list", error);
  }
}
