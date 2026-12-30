import { busySync } from "@/lib/busy-sync";
import { requireStaff } from "@/lib/supabase-server";

// Owner's buttons on /sk-image/sync: test, switch to company 001, sync now.
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(req: Request) {
  if (!(await requireStaff(["owner"]))) return Response.json({ error: "Only the owner can do this." }, { status: 403 });
  const { action } = (await req.json().catch(() => ({}))) as { action?: unknown };
  if (action !== "test" && action !== "switch" && action !== "sync") return Response.json({ error: "Unknown action" }, { status: 400 });
  return Response.json(await busySync(action), { headers: { "cache-control": "no-store" } });
}
