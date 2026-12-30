import { busySync } from "@/lib/busy-sync";

// Called on a schedule by .github/workflows/busy-sync.yml. Open on purpose, so no secret has to be kept on GitHub: a
// call can only start the normal sync, at most once per MIN_GAP_MS however often it is called, and only after the
// owner has switched the site to 001. The answer carries a status code and nothing else.
export const dynamic = "force-dynamic";
export const maxDuration = 300;
const MIN_GAP_MS = 10 * 60_000;

export async function POST() {
  const { status } = await busySync("sync", MIN_GAP_MS);
  const fine = ["OK", "SKIPPED", "NOT_SWITCHED"].includes(status);
  return Response.json({ status }, { status: fine ? 200 : 502, headers: { "cache-control": "no-store" } });
}
