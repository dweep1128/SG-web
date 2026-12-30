import Link from "next/link";
import { Pagination } from "@/components/catalog-view";
import { BusyExport } from "@/components/sk-image/busy-export";
import { AutoRefresh } from "@/components/sk-image/auto-refresh";
import { OrderBadge } from "@/components/sk-image/order-badge";
import { SearchInput } from "@/components/sk-image/search-input";
import { EmptyState } from "@/components/ui";
import { filterHref, likePattern, type SearchParams } from "@/lib/listing";
import { PAGE_SIZE, SHOP_TIME_ZONE } from "@/lib/site";
import { serverSupabase } from "@/lib/supabase-server";
import { amount, showPhone, type OrderStatus, type WebOrder } from "@/lib/web-order";

const PATH = "/sk-image/orders";
const VIEWS: { value: string; label: string; statuses: OrderStatus[] }[] = [
  { value: "ongoing", label: "Ongoing", statuses: ["new", "paid"] },
  { value: "new", label: "New", statuses: ["new"] },
  { value: "paid", label: "Paid, bill pending", statuses: ["paid"] },
  { value: "invoiced", label: "Invoiced", statuses: ["invoiced"] },
  { value: "cancelled", label: "Cancelled", statuses: ["cancelled"] },
  { value: "all", label: "All", statuses: ["new", "paid", "invoiced", "cancelled"] },
];
type Row = Pick<WebOrder, "id" | "quote_no" | "status" | "party_name" | "phone" | "total" | "unpriced" | "created_at" | "invoice_no" | "busy_status">;

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const when = new Intl.DateTimeFormat("en-IN", { timeZone: SHOP_TIME_ZONE, day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export default async function OrdersPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const q = first(sp.q)?.trim() ?? "";
  // A search looks through every order unless a tab is picked: the payment being checked may be on an old one.
  const view = VIEWS.find((v) => v.value === first(sp.view)) ?? (q ? VIEWS[VIEWS.length - 1] : VIEWS[0]);
  const page = Math.max(1, Number.parseInt(first(sp.page) ?? "1", 10) || 1);
  const from = (page - 1) * PAGE_SIZE;

  const supabase = await serverSupabase();
  let query = supabase.from("web_orders").select("id, quote_no, status, party_name, phone, total, unpriced, created_at, invoice_no, busy_status", { count: "exact" }).in("status", view.statuses);
  const pattern = likePattern(q);
  if (pattern) {
    const digits = q.replace(/\D/g, "").slice(-10); // "+91 98120 12345" and "9812012345" both work, and so do the last 4+ digits
    query = query.or([`quote_no.ilike.${pattern}`, `party_name.ilike.${pattern}`, `invoice_no.ilike.${pattern}`, ...(digits.length >= 4 ? [`phone.like.%${digits}%`] : [])].join(","));
  }
  const count = (s: OrderStatus) => supabase.from("web_orders").select("id", { count: "exact", head: true }).eq("status", s);
  const [list, fresh, paid] = await Promise.all([query.order("id", { ascending: false }).range(from, from + PAGE_SIZE - 1), count("new"), count("paid")]);
  // PGRST103 = page past the end (e.g. a stale ?page=): show the empty state, not an error.
  if (list.error && list.error.code !== "PGRST103") throw new Error(list.error.message);
  const rows = (list.data ?? []) as Row[];
  const total = list.count ?? 0;
  const pageCount = Math.ceil(total / PAGE_SIZE);
  const current = { q: q || undefined, view: first(sp.view) };

  return (
    <div className="shell page">
      <AutoRefresh />
      <div className="page__head">
        <h1 className="sk-title">Orders</h1>
        <p className="sk-stats"><strong>{fresh.count ?? 0}</strong> new · <strong>{paid.count ?? 0}</strong> paid, bill pending</p>
      </div>

      {!!paid.count && <BusyExport count={paid.count} />}

      <SearchInput defaultValue={q} path={PATH} label="Search phone, quotation no. or name" />

      <nav className="filters" aria-label="Filter orders">
        <ul className="chips chips--wrap">
          {VIEWS.map((v) => (
            <li key={v.value}>
              <Link className="chip sk-chip" href={filterHref(PATH, current, { view: v.value })} aria-current={v === view ? "true" : undefined}>{v.label}</Link>
            </li>
          ))}
        </ul>
      </nav>

      <p className="results-count" aria-live="polite">{total.toLocaleString("en-IN")} order{total === 1 ? "" : "s"}</p>

      {rows.length === 0 ? (
        <EmptyState title="No orders here">{q ? "Try the last 4 digits of the phone number, or another tab." : "New orders appear here as soon as a customer sends one from the website."}</EmptyState>
      ) : (
        <ul className="sk-rows" aria-label="Orders">
          {rows.map((o) => (
            <li key={o.id}>
              <Link href={`${PATH}/${o.id}`} className="card ord-row">
                <span className="ord-row__phone">{showPhone(o.phone)}</span>
                <span className="ord-row__name">{o.party_name}</span>
                <span className="ord-row__total">₹{amount(o.total)}</span>
                <span className="ord-row__meta">{o.quote_no}{o.invoice_no && ` · Invoice ${o.invoice_no}`} · {when.format(new Date(o.created_at))}</span>
                <span className="ord-row__badge"><OrderBadge order={o} /></span>
              </Link>
            </li>
          ))}
        </ul>
      )}

      {pageCount > 1 && <Pagination page={page} pageCount={pageCount} href={(n) => filterHref(PATH, current, { page: String(n) })} />}
    </div>
  );
}
