"use client";
import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { QtyStepper } from "@/components/add-to-quote";
import { toast } from "@/components/toast";
import { Button, ButtonLink, CodeTag, EmptyState, Input, Skeleton, Textarea } from "@/components/ui";
import { formatPrice, GST_NOTE, partHref } from "@/lib/catalog-types";
import { buildOrderMessage, buildQuoteMessage, clearQuote, removeLine, setQty, useQuote, type SavedQuote } from "@/lib/quote";
import { whatsappLink } from "@/lib/site";
import { docPath, STATE_OPTIONS } from "@/lib/web-order";

// Indian mobile, with or without +91 / 0 / spaces. The shop finds the order by this number.
const PHONE_PATTERN = " *([+]?91|0)? *[6-9]( *[0-9]){9} *";
const SAVE_TIMEOUT_MS = 10_000;
const noop = () => () => {};

export function QuoteView() {
  const lines = useQuote();
  const mounted = useSyncExternalStore(noop, () => true, () => false); // avoid flashing "empty" before localStorage is read
  const [contact, setContact] = useState({ name: "", phone: "", state: "", gstin: "", notes: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<{ quote: SavedQuote; waUrl: string } | null>(null);
  const sentCard = useRef<HTMLDivElement>(null);
  // The shopper comes back from WhatsApp to this page: show them the quotation, not the bottom of the form.
  useEffect(() => sentCard.current?.scrollIntoView({ block: "start" }), [sent]);

  if (!mounted) return <Skeleton height={240} />;

  if (lines.length === 0) {
    return (
      <EmptyState
        title="Your quote is empty"
        actions={<ButtonLink href="/parts" variant="primary">Browse parts</ButtonLink>}
      >
        Add parts from the catalog, then send the list to us on WhatsApp. We reply with final prices and dispatch time.
      </EmptyState>
    );
  }

  const totalQty = lines.reduce((s, l) => s + l.qty, 0);
  const priced = lines.filter((l) => l.price != null);
  const subtotal = priced.reduce((s, l) => s + (l.price ?? 0) * l.qty, 0);
  const configured = whatsappLink("") !== null;

  // Saves the order (the shop sees it at once, with this phone number), then opens WhatsApp with the quotation link.
  // If saving fails for any reason, WhatsApp still opens with the full list as text: an order is never lost.
  async function send(e: FormEvent) {
    e.preventDefault();
    if (!configured || busy) return;
    setBusy(true);
    setError(null);
    // Opened now, inside the tap: browsers block a new tab that opens after a network request.
    const tab = window.open("", "_blank");
    if (tab) {
      tab.opener = null;
      tab.document.title = "Opening WhatsApp";
      tab.document.body.textContent = "Preparing your quotation…";
    }
    const go = (url: string) => (tab && !tab.closed ? (tab.location.href = url) : window.location.assign(url));

    try {
      const res = await fetch("/api/quote", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...contact, items: lines.map((l) => ({ code: l.code, qty: l.qty })) }),
        signal: AbortSignal.timeout(SAVE_TIMEOUT_MS),
      });
      const json = await res.json();
      if (res.status === 422) {
        tab?.close();
        setError(json.error);
        return;
      }
      if (!res.ok) throw new Error(json.error);
      const quote = json as SavedQuote;
      const waUrl = whatsappLink(buildOrderMessage(lines, contact, quote, window.location.origin + docPath(quote.token, "quotation")))!;
      setSent({ quote, waUrl });
      go(waUrl);
    } catch {
      go(whatsappLink(buildQuoteMessage(lines, contact))!);
      toast("Opening WhatsApp: just press send there.");
    } finally {
      setBusy(false);
    }
  }

  const field = (key: keyof typeof contact) => ({
    value: contact[key],
    onChange: (e: { target: { value: string } }) => setContact((c) => ({ ...c, [key]: e.target.value })),
  });

  return (
    <div className="quote">
      <section aria-label="Parts in your quote">
        <ul className="quote__lines">
          {lines.map((l) => (
            <li key={l.code} className="quote-line">
              <div className="quote-line__info">
                <CodeTag code={l.sku} />
                <Link href={partHref(l.code)} className="quote-line__name">{l.name}</Link>
                <p className="quote-line__price">
                  {formatPrice(l.price)}
                  {l.price != null && <span> {GST_NOTE}{l.unit ? ` / ${l.unit}` : ""}</span>}
                </p>
              </div>
              <div className="quote-line__actions">
                <QtyStepper value={l.qty} onChange={(n) => setQty(l.code, n)} label={`Quantity for ${l.name}`} />
                <Button variant="ghost" size="sm" onClick={() => removeLine(l.code)} aria-label={`Remove ${l.name}`}>Remove</Button>
              </div>
            </li>
          ))}
        </ul>
        <div className="quote__summary">
          <p><strong>{lines.length}</strong> part{lines.length === 1 ? "" : "s"} · <strong>{totalQty}</strong> total qty</p>
          {priced.length > 0 && (
            <p className="quote__subtotal">
              Indicative subtotal {formatPrice(subtotal)} {GST_NOTE}
              {priced.length < lines.length && ` (${lines.length - priced.length} on request)`}
            </p>
          )}
          <Button variant="ghost" size="sm" onClick={clearQuote}>Clear quote</Button>
        </div>
      </section>

      <div className="quote__side">
      {sent && (
        <div ref={sentCard} className="quote__sent card" role="status">
          <h2 className="quote__form-title">Quotation {sent.quote.quote_no}</h2>
          <p>Press <strong>send</strong> in WhatsApp to finish your order.</p>
          <div className="quote__sent-actions">
            <a className="btn btn--whatsapp" href={sent.waUrl} target="_blank" rel="noopener noreferrer">Open WhatsApp again</a>
            <a className="btn" href={docPath(sent.quote.token, "quotation")} target="_blank" rel="noopener noreferrer">View PDF</a>
          </div>
        </div>
      )}
      <form className="quote__form card" onSubmit={send} aria-labelledby="send-heading">
        <h2 id="send-heading" className="quote__form-title">Send your order</h2>
        <Input id="q-name" label="Name / Shop name" required autoComplete="organization" {...field("name")} />
        <Input id="q-phone" label="WhatsApp number" type="tel" inputMode="tel" autoComplete="tel" required pattern={PHONE_PATTERN} title="10-digit mobile number" hint="The number you use on WhatsApp. We find your order by it." {...field("phone")} />
        <div className="field">
          <label className="field__label" htmlFor="q-state">State (optional)</label>
          <select id="q-state" className="input" {...field("state")}>
            <option value="">Choose your state</option>
            {STATE_OPTIONS.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
          </select>
        </div>
        <Input id="q-gstin" label="GSTIN (optional)" autoComplete="off" autoCapitalize="characters" maxLength={15} {...field("gstin")} />
        <Textarea id="q-notes" label="Notes (optional)" placeholder="Delivery city, model, urgency…" rows={3} {...field("notes")} />
        {error && <p className="quote__error" role="alert">{error}</p>}
        <button type="submit" className="btn btn--whatsapp btn--lg btn--block" disabled={!configured || busy}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8s-.4-.1-.6.1-.6.8-.8 1-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3a.4.4 0 0 0 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6a2.7 2.7 0 0 0 1.8-1.2 2.2 2.2 0 0 0 .1-1.3c0-.1-.2-.2-.5-.3z" /></svg>
          {busy ? "Preparing quotation…" : "Send order on WhatsApp"}
        </button>
        {!configured && <p className="field__hint">WhatsApp number isn&apos;t configured yet (NEXT_PUBLIC_WHATSAPP_NUMBER).</p>}
        <p className="field__hint">Makes your quotation (PDF) and opens WhatsApp with its link. Press send there to reach us.</p>
      </form>
      </div>
    </div>
  );
}
