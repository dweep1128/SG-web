import { anonSupabase } from "@/lib/catalog";
import { renderOrderPdf } from "@/lib/quotation-pdf";
import type { PublicOrder } from "@/lib/web-order";

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

// The link shared on WhatsApp: /q/<token>/quotation, and /q/<token>/invoice once the bill exists. Always drawn from the
// current order, so when staff add freight or change a price the same link shows the new version.
export async function GET(_req: Request, { params }: { params: Promise<{ token: string; doc: string }> }) {
  const { token, doc } = await params;
  if (!UUID.test(token) || (doc !== "quotation" && doc !== "invoice")) return new Response("Not found", { status: 404 });

  const { data, error } = await anonSupabase().rpc("get_web_quote", { p_token: token });
  if (error) {
    console.error("[quote] loading failed:", error.message);
    return new Response("Could not open this right now. Please try again in a minute.", { status: 503 });
  }
  const order = data as PublicOrder | null;
  if (!order || (doc === "invoice" && order.status !== "invoiced")) return new Response("Not found", { status: 404 });

  const name = `SK-Traders-${doc}-${doc === "invoice" ? order.invoice_no : order.quote_no}`.replace(/[^\w-]+/g, "-");
  return new Response(Buffer.from(await renderOrderPdf(order, doc)), {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `inline; filename="${name}.pdf"`,
      "cache-control": "private, no-store",
      "x-robots-tag": "noindex, nofollow",
    },
  });
}
