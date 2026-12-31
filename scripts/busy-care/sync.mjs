// Command line for the company 001 sync. The website runs it by itself (src/lib/busy-sync.ts); this is for a developer.
//   node scripts/busy-care/sync.mjs test | switch | sync        (what each does: run.mjs)
//   node scripts/busy-care/sync.mjs watch                       keeps running, syncs when BUSY changes (watch.mjs)
import { loadDotEnv } from "../busy-sync/index.mjs";
import { runCare } from "./run.mjs";
import { watch } from "./watch.mjs";

loadDotEnv();
const action = process.argv[2];
(action === "watch" ? watch() : runCare({ action }))
  .then((result) => {
    if (!result) return;
    console.log(JSON.stringify(result, null, 2));
    if (result.error) process.exitCode = 1;
  })
  .catch((err) => {
    console.error(`SYNC FAILED: ${err.status ?? "ERROR"} ${err.message}`);
    process.exitCode = 1;
  });
