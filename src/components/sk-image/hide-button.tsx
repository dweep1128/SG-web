"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { refreshSite, type Source } from "@/lib/sk-image";
import { browserSupabase } from "@/lib/supabase";
import { toast, toastError } from "../toast";
import { Button } from "../ui";

// One tap: take a product off the website, or put it back. Nothing is deleted (photos and details stay), and the
// BUSY sync never writes these columns, so a hidden item stays hidden.
export function HideButton({ source, productKey, hidden, block }: { source: Source; productKey: string; hidden: boolean; block?: boolean }) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);

  async function flip() {
    setSaving(true);
    const db = browserSupabase();
    // .select() so a write that matched no row (e.g. signed out) is reported instead of looking saved.
    const { data, error } = await (source === "busy"
      ? db.from("busy_items").update({ hidden: !hidden }).eq("busy_code", productKey).select("busy_code")
      : db.from("products_manual").update({ is_active: hidden }).eq("id", productKey).select("id"));
    setSaving(false);
    if (error || !data?.length) return toastError(error?.message ?? "Not saved. Sign in again and retry.");
    refreshSite();
    toast(hidden ? "Shown on the website again" : "Hidden from the website");
    router.refresh();
  }

  return (
    <Button size="sm" variant={hidden ? "primary" : "secondary"} block={block} className="sk-hide" onClick={flip} disabled={saving}>
      {saving ? "Saving…" : hidden ? "Show on website" : "Hide from website"}
    </Button>
  );
}
