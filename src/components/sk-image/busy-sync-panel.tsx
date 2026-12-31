"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { formatPrice } from "@/lib/catalog-types";
import type { CareAction, CareResult } from "../../../scripts/busy-care/run.mjs";
import { Badge, Button } from "../ui";

const n = (v: number) => v.toLocaleString("en-IN");
const HELP: Record<string, string> = {
  CONFIG_ERROR: "A setting is missing on Vercel.",
  BUSY_LOGIN_FAILED: "BUSY refused the API key. Check the key and that it may read company 001.",
  BUSY_BLOCKED: "Something in front of the BUSY API blocked the website's server, before the key was checked.",
  WRONG_DATABASE: "Set BUSYCARE_COMPANY on Vercel to the code of company 001.",
  SCHEMA_CHANGED: "BUSY sent different field names than expected. Send this message to the developer.",
  BUSY_REFRESHING: "BUSY data is being refreshed. Try again in a few minutes.",
  ALREADY_SWITCHED: "The website is already on company 001.",
  NOT_SWITCHED: "The website is not on company 001 yet. Test first, then switch.",
};

// Test → look at the numbers → switch, once. After that the website syncs by itself and "Sync now" is a convenience.
export function BusySyncPanel() {
  const router = useRouter();
  const [running, setRunning] = useState<CareAction | null>(null);
  const [last, setLast] = useState<{ action: CareAction; result: CareResult } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const result = last?.result;

  async function run(action: CareAction) {
    if (action === "switch" && !window.confirm("Move the live website from company 003 to company 001?")) return;
    setRunning(action);
    setFailed(null);
    try {
      const res = await fetch("/api/sk-image/busy-sync", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action }) });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error);
      setLast({ action, result: json });
      router.refresh();
    } catch (err) {
      setFailed(err instanceof Error && err.message ? err.message : "That didn't work. Check your connection and try again.");
    } finally {
      setRunning(null);
    }
  }

  const canSwitch = last?.action === "test" && result?.status === "OK" && !result.switched;
  return (
    <section className="card sk-form-card" aria-live="polite">
      <p>Test reads company 001 and compares it with the website. It changes nothing.</p>
      <div className="sk-row__actions">
        <Button variant="primary" disabled={running !== null} onClick={() => run("test")}>{running === "test" ? "Testing…" : "Test company 001"}</Button>
        {canSwitch && <Button variant="accent" disabled={running !== null} onClick={() => run("switch")}>{running === "switch" ? "Switching…" : "Switch website to 001"}</Button>}
        {result?.switched && <Button disabled={running !== null} onClick={() => run("sync")}>{running === "sync" ? "Syncing…" : "Sync now"}</Button>}
      </div>

      {failed && <p role="alert">{failed}</p>}
      {result && (
        <>
          <p>
            <Badge tone={result.status === "OK" ? "in" : "out"}>{result.status}</Badge>{" "}
            {last.action === "test" && result.status === "OK" && "Test passed. Nothing was changed."}
            {last.action === "switch" && result.status === "OK" && "The website is now on company 001 and syncs by itself."}
            {last.action === "sync" && result.status === "OK" && `${n(result.rows_changed ?? 0)} changes saved.`}
            {HELP[result.status]}
          </p>
          {result.error && <p>{result.error}</p>}
          {result.diagnosis && <ul>{result.diagnosis.map((d) => <li key={d}>{d}</li>)}</ul>}
          {result.items && result.matching && (
            <ul>
              <li>{n(result.items.in_busy)} items in BUSY 001, {n(result.items.without_price)} without a price</li>
              <li>Website: {n(result.items.on_site_before)} items before, {n(result.items.on_site_after)} after</li>
              <li>{n(result.matching.same_name_kept)} matched by name, {n(result.matching.new_on_site)} new, {n(result.matching.leaving_site)} leave the website</li>
              <li>Prices {result.prices_shown ? "shown" : "hidden"}, stock status {result.stock_shown ? "shown" : "hidden"} (as now)</li>
              {result.api_calls_left_today && <li>{result.api_calls_left_today} API calls left today; this run used {result.api_calls}</li>}
            </ul>
          )}
          {!!result.sample?.length && (
            <>
              <h2 className="sk-subtitle">Compare these with the BUSY screen</h2>
              <ul>{result.sample.map((s) => <li key={s.name}>{s.name}: {formatPrice(s.price)} · stock {n(s.stock)}</li>)}</ul>
            </>
          )}
          {!!result.photos_not_in_001?.length && (
            <details>
              <summary>{n(result.photos_not_in_001.length)} items with photos are not in 001 (the photos are kept)</summary>
              <ul>{result.photos_not_in_001.map((name) => <li key={name}>{name}</li>)}</ul>
            </details>
          )}
        </>
      )}
    </section>
  );
}
