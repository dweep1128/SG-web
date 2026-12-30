import type { WebOrder } from "@/lib/web-order";
import { Badge } from "../ui";

export function OrderBadge({ order: o }: { order: Pick<WebOrder, "status" | "unpriced" | "busy_status"> }) {
  if (o.status === "new") return o.unpriced > 0 ? <Badge tone="low">New · {o.unpriced} without price</Badge> : <Badge tone="low">New · payment pending</Badge>;
  if (o.status === "paid") return o.busy_status === "failed" ? <Badge tone="out">Paid · BUSY failed</Badge> : <Badge tone="in">Paid · bill pending</Badge>;
  if (o.status === "invoiced") return <Badge tone="in">Invoiced</Badge>;
  return <Badge>Cancelled</Badge>;
}
