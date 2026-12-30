"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { LIVE_REFRESH_SECONDS } from "@/lib/site";

// New orders show up without reloading, while the tab is visible.
export function AutoRefresh() {
  const router = useRouter();
  useEffect(() => {
    const refresh = () => void (!document.hidden && router.refresh());
    const id = setInterval(refresh, LIVE_REFRESH_SECONDS * 1000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [router]);
  return null;
}
