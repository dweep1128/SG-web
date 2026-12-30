"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useSyncExternalStore, type FormEvent } from "react";
import { SHOP_TIME_ZONE } from "@/lib/site";
import { browserSupabase } from "@/lib/supabase";
import { amount, customerWhatsapp, docPath, PAY_MODES, previewTotal, showPhone, STATE_OPTIONS, type DocKind, type WebOrder } from "@/lib/web-order";
import { toast, toastError } from "../toast";
import { Button, Input } from "../ui";
import { OrderBadge } from "./order-badge";

const when = new Intl.DateTimeFormat("en-IN", { timeZone: SHOP_TIME_ZONE, day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: SHOP_TIME_ZONE }).format(new Date()); // yyyy-mm-dd
const noop = () => () => {};
const num = (s: string): number | null => (s.trim() === "" || !Number.isFinite(Number(s)) ? null : Number(s));
const str = (n: number | null) => (n == null ? "" : String(n));

type Rpc = "web_order_save" | "web_order_confirm_payment" | "web_order_set_invoice" | "web_order_set_status";

// One order, top to bottom in the order the work happens: check it, confirm the payment, bill it, send the invoice.
// Every button calls a database function that re-checks the role and the order's state (supabase/web-orders.sql).
export function OrderPanel({ order: o, isOwner }: { order: WebOrder; isOwner: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const origin = useSyncExternalStore(noop, () => window.location.origin, () => ""); // empty on the server render

  async function run(fn: Rpc, args: Record<string, unknown>, done: string) {
    setBusy(true);
    const { error } = await browserSupabase().rpc(fn, args);
    setBusy(false);
    if (error) {
      console.error(`[orders] ${fn}:`, error);
      // P0001 / 42501 are our own messages, written for staff.
      return toastError(error.code === "P0001" || error.code === "42501" ? error.message : "That didn't work. Check your connection and try again.");
    }
    toast(done);
    router.refresh();
  }

  function sendToCustomer(kind: DocKind) {
    const link = origin + docPath(o.token, kind);
    const text = kind === "invoice"
      ? `Hello ${o.party_name}, we have received your payment. Thank you!\n\n*Invoice ${o.invoice_no}* for order ${o.quote_no}\nTotal: ₹${amount(o.total)}\n${link}`
      : `Hello ${o.party_name}, here is your quotation from SK Traders.\n\n*Quotation ${o.quote_no}*\nTotal: ₹${amount(o.total)}${o.freight == null ? " + freight" : " including freight"}\n${link}`;
    return customerWhatsapp(o.phone, text);
  }

  const doc = (kind: DocKind, label: string) => (
    <div className="ord-actions">
      <a className={dirty ? "btn btn--whatsapp btn--disabled" : "btn btn--whatsapp"} aria-disabled={dirty} href={sendToCustomer(kind)} target="_blank" rel="noopener noreferrer">Send {label} on WhatsApp</a>
      <a className="btn" href={docPath(o.token, kind)} target="_blank" rel="noopener noreferrer">View PDF</a>
    </div>
  );

  return (
    <div className="shell page ord">
      <p><Link href="/sk-image/orders">← All orders</Link></p>
      <header className="ord-head">
        <h1 className="sk-title--product">{showPhone(o.phone)}</h1>
        <OrderBadge order={o} />
        <p className="ord-head__meta">{o.party_name} · {o.quote_no} · {when.format(new Date(o.created_at))}</p>
      </header>
      {o.notes && <p className="ord-notes"><strong>Customer&apos;s note:</strong> {o.notes}</p>}

      <div className="ord-cols">
        <OrderForm order={o} busy={busy} onDirty={() => setDirty(true)} onSave={(p) => run("web_order_save", { p_id: o.id, p_updated_at: o.updated_at, p }, "Order saved")} />

        <div className="ord-side">
          {o.status === "new" && (
            <section className="card sk-form-card" aria-labelledby="ord-pay">
              <h2 id="ord-pay" className="ord-title">1. Payment</h2>
              {doc("quotation", "quotation")}
              {isOwner ? (
                <PaymentForm order={o} busy={busy} blocked={dirty ? "Save your changes first." : o.unpriced > 0 ? "Set a price and GST % on every item first." : null}
                  onConfirm={(p) => run("web_order_confirm_payment", { p_id: o.id, p_expected_total: o.total, ...p }, "Payment confirmed")} />
              ) : (
                <p className="sk-note">Only the owner can confirm a payment.</p>
              )}
              <Button variant="ghost" size="sm" className="sk-danger" disabled={busy} onClick={() => window.confirm(`Cancel ${o.quote_no}?`) && run("web_order_set_status", { p_id: o.id, p_status: "cancelled" }, "Order cancelled")}>Cancel this order</Button>
            </section>
          )}

          {(o.status === "paid" || o.status === "invoiced") && (
            <section className="card sk-form-card" aria-labelledby="ord-paid">
              <h2 id="ord-paid" className="ord-title">Payment received</h2>
              <dl className="specs">
                <div><dt>Amount</dt><dd>₹{amount(o.paid_amount!)}{o.paid_amount !== o.total && ` (order total ₹${amount(o.total)})`}</dd></div>
                <div><dt>By</dt><dd>{o.pay_mode}{o.pay_ref && `, ${o.pay_ref}`}</dd></div>
                <div><dt>Confirmed</dt><dd>{when.format(new Date(o.paid_at!))}</dd></div>
              </dl>
              {isOwner && o.status === "paid" && (
                <Button variant="ghost" size="sm" className="sk-danger" disabled={busy} onClick={() => window.confirm(o.busy_bill_no ? `This order is already in a file for BUSY as bill ${o.busy_bill_no}. If it was imported, delete that bill in BUSY first. Undo the payment confirmation?` : "Undo this payment confirmation?") && run("web_order_set_status", { p_id: o.id, p_status: "new" }, "Payment confirmation undone")}>Undo confirmation</Button>
              )}
            </section>
          )}

          {o.status === "paid" && (
            <section className="card sk-form-card" aria-labelledby="ord-bill">
              <h2 id="ord-bill" className="ord-title">2. Bill in BUSY</h2>
              {o.busy_error && <p className="sk-form__error" role="alert">{o.busy_error}</p>}
              <p className="sk-note">{o.busy_bill_no
                ? <>This order is in the Excel file for BUSY as bill <strong>{o.busy_bill_no}</strong>. Once the file is imported and the bill&apos;s total in BUSY is right, create the customer&apos;s invoice.</>
                : <>Make this sale in BUSY, by hand or with the Excel file on the Orders page. That also takes the stock out. Then enter its invoice number here to create the customer&apos;s invoice.</>}</p>
              <InvoiceForm billNo={o.busy_bill_no} busy={busy} onSave={(p) => run("web_order_set_invoice", { p_id: o.id, ...p }, "Invoice ready to send")} />
            </section>
          )}

          {o.status === "invoiced" && (
            <section className="card sk-form-card" aria-labelledby="ord-inv">
              <h2 id="ord-inv" className="ord-title">Invoice {o.invoice_no}</h2>
              {doc("invoice", "invoice")}
            </section>
          )}

          {o.status === "cancelled" && isOwner && (
            <Button disabled={busy} onClick={() => run("web_order_set_status", { p_id: o.id, p_status: "new" }, "Order reopened")}>Reopen this order</Button>
          )}

          <details className="ord-history">
            <summary>History</summary>
            <ul>{o.history.map((h, i) => <li key={i}>{h.what} <span>{when.format(new Date(h.at))} · {h.by}</span></li>)}</ul>
          </details>
        </div>
      </div>
    </div>
  );
}

function OrderForm({ order: o, busy, onDirty, onSave }: { order: WebOrder; busy: boolean; onDirty: () => void; onSave: (p: object) => void }) {
  const editable = o.status === "new";
  const [party, setParty] = useState({ party_name: o.party_name, phone: showPhone(o.phone), party_gstin: o.party_gstin ?? "", party_address: o.party_address ?? "", party_state: o.party_state ?? "" });
  const [lines, setLines] = useState(() => o.lines.map((l, i) => ({ n: i + 1, item: l, qty: str(l.qty), price: str(l.price), gst: str(l.gst) })));
  const [freight, setFreight] = useState(str(o.freight));
  const [dirty, setDirty] = useState(false);
  const change = () => { setDirty(true); onDirty(); };

  const parsed = lines.map((l) => ({ n: l.n, qty: num(l.qty) ?? 0, price: num(l.price), gst: num(l.gst) }));
  const total = dirty ? previewTotal(parsed, num(freight)) : o.total;
  const field = (key: keyof typeof party) => ({
    value: party[key], disabled: !editable,
    onChange: (e: { target: { value: string } }) => { setParty((p) => ({ ...p, [key]: e.target.value })); change(); },
  });
  const cell = (n: number, key: "qty" | "price" | "gst", label: string) => (
    <label className="ord-line__cell">
      <span>{label}</span>
      <input className="input" inputMode="decimal" disabled={!editable} required={key === "qty"} pattern="[0-9]*[.]?[0-9]*" title="Numbers only" placeholder={key === "qty" ? "" : "Set"}
        value={lines.find((l) => l.n === n)![key]}
        onChange={(e) => { setLines((ls) => ls.map((l) => (l.n === n ? { ...l, [key]: e.target.value } : l))); change(); }} />
    </label>
  );

  return (
    <form className="ord-form" onSubmit={(e) => { e.preventDefault(); onSave({ ...party, freight: num(freight), lines: parsed }); }}>
      <section className="card sk-form-card" aria-labelledby="ord-items">
        <h2 id="ord-items" className="ord-title">Items</h2>
        <ul className="ord-lines">
          {lines.map((l) => (
            <li key={l.n} className="ord-line">
              <div className="ord-line__name">
                {l.item.name}
                <span>Code {l.item.sku}{l.item.hsn && ` · HSN ${l.item.hsn}`} · {l.item.unit}{l.item.source === "manual" && " · not a BUSY item"}</span>
              </div>
              {cell(l.n, "qty", "Qty")}
              {cell(l.n, "price", "Price ₹")}
              {cell(l.n, "gst", "GST %")}
              {editable && <Button variant="ghost" size="sm" className="sk-danger" disabled={lines.length === 1} aria-label={`Remove ${l.item.name}`} onClick={() => { setLines((ls) => ls.filter((x) => x.n !== l.n)); change(); }}>Remove</Button>}
            </li>
          ))}
        </ul>
        <div className="ord-totals">
          <label className="ord-line__cell ord-freight"><span>Freight ₹</span>
            <input className="input" inputMode="decimal" disabled={!editable} pattern="[0-9]*[.]?[0-9]*" title="Numbers only" placeholder="Not added" value={freight} onChange={(e) => { setFreight(e.target.value); change(); }} />
          </label>
          <p>Total incl. GST <strong>₹{amount(total)}</strong></p>
        </div>
      </section>

      <section className="card sk-form-card" aria-labelledby="ord-party">
        <h2 id="ord-party" className="ord-title">Customer</h2>
        <div className="ord-party">
          <Input id="o-name" label="Party name" required {...field("party_name")} />
          <Input id="o-phone" label="WhatsApp number" required type="tel" inputMode="tel" {...field("phone")} />
          <Input id="o-gstin" label="GSTIN" maxLength={15} {...field("party_gstin")} />
          <div className="field">
            <label className="field__label" htmlFor="o-state">State</label>
            <select id="o-state" className="input" {...field("party_state")}>
              <option value="">Not known (IGST)</option>
              {STATE_OPTIONS.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
            </select>
          </div>
          <div className="ord-party__wide"><Input id="o-address" label="Address" maxLength={200} {...field("party_address")} /></div>
        </div>
      </section>
      {editable && <Button type="submit" variant="primary" size="lg" disabled={!dirty || busy}>{dirty ? "Save changes" : "Saved"}</Button>}
    </form>
  );
}

function PaymentForm({ order: o, busy, blocked, onConfirm }: { order: WebOrder; busy: boolean; blocked: string | null; onConfirm: (p: { p_amount: number; p_mode: string; p_ref: string }) => void }) {
  const [paid, setPaid] = useState(str(o.total));
  const differs = num(paid) !== o.total;
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const value = num(paid);
    if (!value) return toastError("Enter the amount received");
    if (window.confirm(`Confirm ₹${amount(value)} received from ${o.party_name} (${showPhone(o.phone)})?`)) onConfirm({ p_amount: value, p_mode: String(fd.get("mode")), p_ref: String(fd.get("ref")) });
  }
  return (
    <form className="sk-form" onSubmit={submit}>
      <Input id="pay-amount" label="Amount received ₹" inputMode="decimal" pattern="[0-9]*[.]?[0-9]*" title="Numbers only" required value={paid} onChange={(e) => setPaid(e.target.value)} hint={differs ? `Order total is ₹${amount(o.total)}` : undefined} />
      <div className="field">
        <label className="field__label" htmlFor="pay-mode">Paid by</label>
        <select id="pay-mode" name="mode" className="input">{PAY_MODES.map((m) => <option key={m}>{m}</option>)}</select>
      </div>
      <Input id="pay-ref" name="ref" label="UTR / reference (optional)" autoComplete="off" />
      {blocked && <p className="sk-note">{blocked}</p>}
      <Button type="submit" variant="primary" size="lg" block disabled={busy || blocked !== null}>Confirm payment received</Button>
    </form>
  );
}

function InvoiceForm({ billNo, busy, onSave }: { billNo: string | null; busy: boolean; onSave: (p: { p_no: string; p_date: string }) => void }) {
  return (
    <form className="sk-form" onSubmit={(e) => { e.preventDefault(); const fd = new FormData(e.currentTarget); onSave({ p_no: String(fd.get("no")), p_date: String(fd.get("date")) }); }}>
      <Input id="inv-no" name="no" label="BUSY invoice number" required maxLength={40} autoComplete="off" defaultValue={billNo ?? ""} />
      <Input id="inv-date" name="date" label="Invoice date" type="date" required defaultValue={today()} suppressHydrationWarning />
      <Button type="submit" variant="primary" size="lg" block disabled={busy}>Create invoice</Button>
    </form>
  );
}
