// Command line for the company 001 sync. The website runs it by itself (src/lib/busy-sync.ts); this is for a developer.
//   node scripts/busy-care/sync.mjs test | switch | sync        (what each does: run.mjs)
import { loadDotEnv } from "../busy-sync/index.mjs";
import { runCare } from "./run.mjs";

loadDotEnv();
runCare({ action: process.argv[2] })
  .then((result) => {
    console.log(JSON.stringify(result, null, 2));
    if (result.error) process.exitCode = 1;
  })
  .catch((err) => {
    console.error(`SYNC FAILED: ${err.status ?? "ERROR"} ${err.message}`);
    process.exitCode = 1;
  });
