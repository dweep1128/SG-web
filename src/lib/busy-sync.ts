// Runs the BUSY company 001 sync on the server, with the keys stored in Vercel. Server only: it uses the service role key.
import { tmpdir } from "node:os";
import { runCare, type CareAction, type CareResult } from "../../scripts/busy-care/run.mjs";
import exclusions from "../../scripts/busy-sync/catalog-exclusions.json";

export async function busySync(action: CareAction, minGapMs = 0): Promise<CareResult> {
  try {
    return await runCare({ action, exclusions, dataDir: tmpdir(), minGapMs });
  } catch (err) {
    console.error("[busy-sync]", err);
    return { status: (err as { status?: string }).status ?? "ERROR", switched: false, error: err instanceof Error ? err.message : String(err) };
  }
}
