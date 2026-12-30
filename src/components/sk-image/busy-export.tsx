"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast, toastError } from "../toast";
import { Button } from "../ui";

// Paid orders → Excel file for BUSY's "Import Vouchers From Excel".
export function BusyExport({ count }: { count: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [skipped, setSkipped] = useState("");

  async function download() {
    setBusy(true);
    try {
      const res = await fetch("/api/sk-image/busy-export", { method: "POST" });
      if (!res.ok) return toastError((await res.json().catch(() => null))?.error ?? "That didn't work. Try again.");
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "BUSY-sales.xlsx";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setSkipped(res.headers.get("x-skipped") ?? "");
      toast(`${res.headers.get("x-orders")} orders in the file`);
      router.refresh();
    } catch {
      toastError("That didn't work. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card sk-form-card">
      <p><strong>{count}</strong> paid {count === 1 ? "order needs" : "orders need"} a bill in BUSY. Download the file, then in BUSY: Administration → Data Export Import → Import Vouchers From Excel → Sales.</p>
      <Button variant="primary" disabled={busy} onClick={download}>{busy ? "Preparing…" : "Download for BUSY"}</Button>
      {skipped && <p role="alert">Not in the file: {skipped}. They have items that are not in BUSY, so bill them by hand.</p>}
    </section>
  );
}
