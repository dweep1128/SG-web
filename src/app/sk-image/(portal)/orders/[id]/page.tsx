import { notFound } from "next/navigation";
import { OrderPanel } from "@/components/sk-image/order-panel";
import { currentRole, serverSupabase } from "@/lib/supabase-server";
import type { WebOrder } from "@/lib/web-order";

export default async function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d{1,18}$/.test(id)) notFound();
  const { data, error } = await (await serverSupabase()).from("web_orders").select("*").eq("id", id).maybeSingle<WebOrder>();
  if (error) throw new Error(error.message);
  if (!data) notFound();
  // key: after every saved change the form starts again from what the database now holds.
  return <OrderPanel key={data.updated_at} order={data} isOwner={(await currentRole()) === "owner"} />;
}
