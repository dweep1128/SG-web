import { anonSupabase } from "@/lib/catalog";
import type { SavedQuote } from "@/lib/quote";

const MAX_BODY = 32_000; // 200 lines are ~8 KB
const INPUT_ERROR = "22023"; // raised by create_web_quote() for things the shopper can fix

// Saves the cart as an order and returns its quotation number + link token. Prices, limits and checks all live in the
// database (create_web_quote in supabase/web-orders.sql): the browser only says which parts and how many.
// 422 = show the message on the form. Anything else = the cart falls back to a plain WhatsApp message.
export async function POST(req: Request) {
  const origin = req.headers.get("origin");
  if (origin && URL.parse(origin)?.host !== req.headers.get("host")) return Response.json({ error: "Cross-site request refused" }, { status: 403 });
  const text = await req.text();
  if (text.length > MAX_BODY) return Response.json({ error: "Too large" }, { status: 413 });
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(text);
  } catch {
    return Response.json({ error: "Bad request" }, { status: 400 });
  }
  const { name, phone, state, gstin, notes, items } = body ?? {};

  try {
    const { data, error } = await anonSupabase().rpc("create_web_quote", { p: { name, phone, state, gstin, notes, items } });
    if (error?.code === INPUT_ERROR) return Response.json({ error: error.message }, { status: 422 });
    if (error) throw new Error(`${error.code}: ${error.message}`);
    return Response.json(data as SavedQuote);
  } catch (e) {
    console.error("[quote] not saved, shopper gets the plain message:", e);
    return Response.json({ error: "Could not save the quotation" }, { status: 503 });
  }
}
