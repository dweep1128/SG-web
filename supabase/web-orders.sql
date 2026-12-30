-- Website orders: quotation -> payment confirmed -> invoice. MIGRATION FILE. Run once in Supabase Dashboard -> SQL Editor,
-- after stock-status-only.sql, and BEFORE deploying the matching site code. Re-runnable: it never touches existing orders.
--
-- Who can do what (nobody writes the table directly; everything goes through the functions below):
--   shopper (anon)  create_web_quote()  prices come from the catalog, never from the browser
--                   get_web_quote()     one order, by its unguessable token, without phone / notes / payment details
--   staff + owner   read all orders, edit or cancel an unpaid one, enter the BUSY invoice number
--   owner only      confirm a payment, undo a confirmation, reopen a cancelled order

-- ─── Table ──────────────────────────────────────────────────────────────────────────────────────────────────
-- Own number series (WEB-1001 …) so it can never clash with the quotation numbers BUSY gives out.
create sequence if not exists public.web_quote_no start 1001;

create table if not exists public.web_orders (
  id            bigint generated always as identity primary key,
  token         uuid not null unique default gen_random_uuid(),  -- the public link /q/<token>/quotation
  quote_no      text not null unique default 'WEB-' || nextval('public.web_quote_no'),
  status        text not null default 'new' check (status in ('new', 'paid', 'invoiced', 'cancelled')),
  party_name    text not null,
  phone         text not null check (phone ~ '^91[6-9][0-9]{9}$'), -- typed by the shopper; staff can correct it
  party_address text,
  party_state   text,                                            -- GST state code ('06' = Haryana); decides CGST+SGST vs IGST
  party_gstin   text,
  notes         text,
  lines         jsonb not null,                                  -- priced snapshot, see web_order_price_lines()
  freight       numeric(12, 2) check (freight >= 0),             -- null = not decided yet
  total         numeric(14, 2) not null,                         -- lines incl. GST + freight
  unpriced      integer not null default 0,                      -- lines still without a price or GST %
  paid_amount   numeric(14, 2),
  pay_mode      text,
  pay_ref       text,
  paid_at       timestamptz,
  invoice_no    text,
  invoice_date  date,
  -- Queue for the BUSY connection: 'pending' = paid, sale not in BUSY yet. 'manual' = staff made the bill in BUSY
  -- themselves, so the connection must never post it again (that would take the stock out twice).
  busy_status   text not null default 'none' check (busy_status in ('none', 'pending', 'posting', 'posted', 'failed', 'manual')),
  busy_error    text,
  history       jsonb not null default '[]',                     -- who did what, when
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists web_orders_created on public.web_orders (created_at desc);
create index if not exists web_orders_phone on public.web_orders (phone);
create unique index if not exists web_orders_invoice_no on public.web_orders (upper(invoice_no)) where invoice_no is not null;

-- Excel file for BUSY (web_orders_export below). The bill number is given once and never changes, so a file that is
-- downloaded or imported twice carries the same numbers and BUSY can see the bill is already there.
alter table public.web_orders add column if not exists busy_bill_no text;
alter table public.web_orders add column if not exists busy_exported_at timestamptz;
create unique index if not exists web_orders_busy_bill_no on public.web_orders (busy_bill_no) where busy_bill_no is not null;

alter table public.web_orders enable row level security;
revoke all on public.web_orders from public, anon, authenticated;
grant select on public.web_orders to authenticated;
revoke all on sequence public.web_quote_no from public, anon, authenticated;
drop policy if exists "web_orders staff read" on public.web_orders;
create policy "web_orders staff read" on public.web_orders for select to authenticated using (public.is_portal_staff());

-- ─── Helpers (internal: not callable from outside) ─────────────────────────────────────────────────────────
-- "98120 12345", "+91 98120-12345", "098120 12345" -> 919812012345. Anything that isn't an Indian mobile -> null.
create or replace function public.web_order_phone(p text)
returns text
language sql
immutable
as $$
  select case when d ~ '^(0|91|0091)?[6-9][0-9]{9}$' then '91' || right(d, 10) end
    from (select regexp_replace(coalesce(p, ''), '\D', '', 'g') as d) x;
$$;

-- Adds taxable / tax / amount to each line. Same rounding as the BUSY quotation: per line, 2 decimals.
create or replace function public.web_order_price_lines(p_lines jsonb)
returns jsonb
language sql
immutable
as $$
  select coalesce(jsonb_agg(
           (l - 'taxable' - 'tax' - 'amount') || case
             when taxable is null or gst is null then '{}'::jsonb
             else jsonb_build_object('taxable', taxable, 'tax', round(taxable * gst / 100, 2), 'amount', taxable + round(taxable * gst / 100, 2))
           end order by n), '[]'::jsonb)
    from (select l, n, round((l ->> 'qty')::numeric * (l ->> 'price')::numeric, 2) as taxable, (l ->> 'gst')::numeric as gst
            from jsonb_array_elements(p_lines) with ordinality as e (l, n)) x;
$$;

create or replace function public.web_order_total(p_lines jsonb, p_freight numeric)
returns numeric
language sql
immutable
as $$
  select coalesce(sum((l ->> 'amount')::numeric), 0) + coalesce(p_freight, 0) from jsonb_array_elements(p_lines) l;
$$;

create or replace function public.web_order_unpriced(p_lines jsonb)
returns integer
language sql
immutable
as $$
  select count(*)::integer from jsonb_array_elements(p_lines) l where l ->> 'amount' is null;
$$;

create or replace function public.web_order_event(p_what text)
returns jsonb
language sql
stable
as $$
  select jsonb_build_array(jsonb_build_object('at', now(), 'by', coalesce(auth.jwt() ->> 'email', 'website'), 'what', p_what));
$$;

-- Locks and returns the order, or fails with a message the portal can show. Only called by the functions below.
create or replace function public.web_order_lock(p_id bigint, p_owner_only boolean)
returns public.web_orders
language plpgsql
as $$
declare o public.web_orders;
begin
  if not public.is_portal_staff() then raise exception 'Not signed in' using errcode = '42501'; end if;
  if p_owner_only and public.portal_role() <> 'owner' then raise exception 'Only the owner can do this' using errcode = '42501'; end if;
  select * into o from public.web_orders where id = p_id for update;
  if not found then raise exception 'Order not found' using errcode = 'P0001'; end if;
  return o;
end;
$$;

-- ─── Shopper: create a quotation ───────────────────────────────────────────────────────────────────────────
-- p = { name, phone, state?, gstin?, notes?, items: [{ code: "1291" | "m12", qty }] }
-- Errors: 22023 = the shopper can fix it (shown on the form); anything else = the site sends a plain WhatsApp message.
-- Returns { token, quote_no, total, unpriced, missing: [codes no longer in the catalog] }.
create or replace function public.create_web_quote(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name    text := left(btrim(regexp_replace(coalesce(p ->> 'name', ''), '\s+', ' ', 'g')), 80);
  v_phone   text := public.web_order_phone(p ->> 'phone');
  v_gstin   text := nullif(upper(regexp_replace(coalesce(p ->> 'gstin', ''), '\s', '', 'g')), '');
  v_state   text := nullif(btrim(coalesce(p ->> 'state', '')), '');
  v_notes   text := nullif(left(btrim(coalesce(p ->> 'notes', '')), 500), '');
  v_lines   jsonb;
  v_missing jsonb;
  o         public.web_orders;
begin
  if char_length(v_name) < 2 then raise exception 'Please enter your name or shop name' using errcode = '22023'; end if;
  if v_phone is null then raise exception 'Please enter a valid 10-digit WhatsApp number' using errcode = '22023'; end if;
  if v_gstin is not null and v_gstin !~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]{3}$' then raise exception 'That GSTIN does not look right' using errcode = '22023'; end if;
  if v_state is not null and v_state !~ '^[0-9]{2}$' then raise exception 'Bad state' using errcode = '22023'; end if;
  v_state := coalesce(left(v_gstin, 2), v_state); -- the GSTIN starts with the state code, so it wins
  if jsonb_typeof(p -> 'items') is distinct from 'array' or jsonb_array_length(p -> 'items') not between 1 and 200 then
    raise exception 'Your quote is empty or too long' using errcode = 'P0001';
  end if;
  if exists (select 1 from jsonb_array_elements(p -> 'items') i
              where coalesce(i ->> 'code', '') !~ '^m?[0-9]{1,18}$' or coalesce(i ->> 'qty', '') !~ '^[1-9][0-9]{0,2}$') then
    raise exception 'Bad item' using errcode = 'P0001';
  end if;

  -- One request at a time per phone, so a double tap can't create two orders.
  perform pg_advisory_xact_lock(hashtext('web_quote:' || v_phone));
  -- Spam limits. When one trips, the site falls back to a plain WhatsApp message, so a real order still arrives.
  if (select count(*) from public.web_orders where phone = v_phone and created_at > now() - interval '1 hour') >= 10
     or (select count(*) from public.web_orders where created_at > now() - interval '10 minutes') >= 100 then
    raise exception 'Too many quotations right now' using errcode = 'P0001';
  end if;

  with asked as (
    select i ->> 'code' as code, least(sum((i ->> 'qty')::integer), 999) as qty, min(n) as n
      from jsonb_array_elements(p -> 'items') with ordinality as e (i, n) group by 1
  ), found as (
    select a.*, c.source, c.product_key, c.name, c.sku, c.hsn_code, c.unit_name, c.gst_pct, c.price, b.busy_name
      from asked a
      left join public.catalog_view c on c.source = case when a.code like 'm%' then 'manual' else 'busy' end and c.product_key = ltrim(a.code, 'm')
      left join public.busy_items b on c.source = 'busy' and b.busy_code::text = c.product_key
  )
  select jsonb_agg(jsonb_build_object(
           'source', source, 'key', product_key, 'sku', sku, 'name', regexp_replace(btrim(name), '\s+', ' ', 'g'), 'busy_name', busy_name,
           'hsn', nullif(btrim(hsn_code), ''), 'unit', coalesce(nullif(btrim(unit_name), ''), 'Pcs.'), 'qty', qty,
           'price', case when price > 0 then round(price, 2) end, 'gst', gst_pct) order by n) filter (where source is not null),
         coalesce(jsonb_agg(code order by n) filter (where source is null), '[]')
    into v_lines, v_missing from found;
  if v_lines is null then raise exception 'These parts are no longer in the catalog' using errcode = 'P0001'; end if;
  v_lines := public.web_order_price_lines(v_lines);

  -- Sent again without changes (back button, second tap): same quotation, not a new one.
  select * into o from public.web_orders
   where phone = v_phone and status = 'new' and lines = v_lines and party_name = v_name and notes is not distinct from v_notes
     and party_gstin is not distinct from v_gstin and party_state is not distinct from v_state and created_at > now() - interval '1 day'
   order by id desc limit 1;
  if not found then
    insert into public.web_orders (party_name, phone, party_gstin, party_state, notes, lines, total, unpriced, history)
    values (v_name, v_phone, v_gstin, v_state, v_notes, v_lines, public.web_order_total(v_lines, null), public.web_order_unpriced(v_lines), public.web_order_event('Order received'))
    returning * into o;
  end if;
  return jsonb_build_object('token', o.token, 'quote_no', o.quote_no, 'total', o.total, 'unpriced', o.unpriced, 'missing', v_missing);
end;
$$;

-- ─── Anyone with the link: what the PDF prints, nothing more ───────────────────────────────────────────────
create or replace function public.get_web_quote(p_token uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
           'quote_no', quote_no, 'status', status, 'party_name', party_name, 'party_address', party_address, 'party_state', party_state,
           'party_gstin', party_gstin, 'freight', freight, 'total', total, 'unpriced', unpriced,
           'invoice_no', invoice_no, 'invoice_date', invoice_date, 'created_at', created_at,
           'lines', (select jsonb_agg(l - 'busy_name' - 'source' - 'key' order by n) from jsonb_array_elements(lines) with ordinality as e (l, n)))
    from public.web_orders where token = p_token;
$$;

-- ─── Portal: edit an unpaid order ──────────────────────────────────────────────────────────────────────────
-- p = { party_name, phone, party_address, party_state, party_gstin, freight, lines: [{ n, qty, price, gst }] }
-- `lines` refers to the existing lines by position (n, from 1); a line that is left out is removed.
create or replace function public.web_order_save(p_id bigint, p_updated_at timestamptz, p jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  o       public.web_orders := public.web_order_lock(p_id, false);
  v_phone text := public.web_order_phone(p ->> 'phone');
  v_gstin text := nullif(upper(regexp_replace(coalesce(p ->> 'party_gstin', ''), '\s', '', 'g')), '');
  v_name  text := left(btrim(coalesce(p ->> 'party_name', '')), 80);
  v_freight numeric := (p ->> 'freight')::numeric;
  v_lines jsonb;
begin
  if o.status <> 'new' then raise exception 'This order is already % and can''t be edited', o.status using errcode = 'P0001'; end if;
  if o.updated_at <> p_updated_at then raise exception 'Someone else changed this order. Reload and try again.' using errcode = 'P0001'; end if;
  if char_length(v_name) < 2 then raise exception 'Party name is required' using errcode = 'P0001'; end if;
  if v_phone is null then raise exception 'Enter a valid 10-digit mobile number' using errcode = 'P0001'; end if;
  if v_gstin is not null and v_gstin !~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]{3}$' then raise exception 'That GSTIN does not look right' using errcode = 'P0001'; end if;
  if v_freight < 0 then raise exception 'Freight can''t be negative' using errcode = 'P0001'; end if;
  if exists (select 1 from jsonb_array_elements(p -> 'lines') l
              where not coalesce((l ->> 'qty')::numeric > 0 and (l ->> 'qty')::numeric <= 99999, false)
                 or (l ->> 'price')::numeric <= 0 or (l ->> 'gst')::numeric not between 0 and 40) then
    raise exception 'Check the quantity, price and GST %% of each line' using errcode = 'P0001';
  end if;

  select jsonb_agg(old.l || jsonb_build_object('qty', (new.l ->> 'qty')::numeric, 'price', round((new.l ->> 'price')::numeric, 2), 'gst', (new.l ->> 'gst')::numeric) order by old.n)
    into v_lines
    from jsonb_array_elements(o.lines) with ordinality as old (l, n)
    join jsonb_array_elements(p -> 'lines') as new (l) on (new.l ->> 'n')::bigint = old.n;
  if v_lines is null then raise exception 'An order needs at least one item. Cancel it instead.' using errcode = 'P0001'; end if;
  v_lines := public.web_order_price_lines(v_lines);

  update public.web_orders set
    party_name = v_name, phone = v_phone, party_gstin = v_gstin,
    party_address = nullif(left(btrim(coalesce(p ->> 'party_address', '')), 200), ''),
    party_state = coalesce(left(v_gstin, 2), nullif(p ->> 'party_state', '')),
    lines = v_lines, freight = round(v_freight, 2), total = public.web_order_total(v_lines, round(v_freight, 2)), unpriced = public.web_order_unpriced(v_lines),
    history = history || public.web_order_event('Edited'), updated_at = clock_timestamp()
   where id = p_id;
end;
$$;

-- ─── Portal: payment received (owner) ──────────────────────────────────────────────────────────────────────
-- p_expected_total = the total on the owner's screen. If someone edited the order meanwhile, nothing is confirmed.
create or replace function public.web_order_confirm_payment(p_id bigint, p_expected_total numeric, p_amount numeric, p_mode text, p_ref text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare o public.web_orders := public.web_order_lock(p_id, true);
begin
  if o.status <> 'new' then raise exception 'This order is already %', o.status using errcode = 'P0001'; end if;
  if o.unpriced > 0 then raise exception 'Set a price and GST %% on every item first' using errcode = 'P0001'; end if;
  if o.total is distinct from p_expected_total then raise exception 'The total changed to %. Reload and check it.', o.total using errcode = 'P0001'; end if;
  if not coalesce(p_amount > 0, false) then raise exception 'Enter the amount received' using errcode = 'P0001'; end if;
  update public.web_orders set
    status = 'paid', paid_amount = round(p_amount, 2), pay_mode = left(btrim(p_mode), 40), pay_ref = nullif(left(btrim(coalesce(p_ref, '')), 80), ''),
    paid_at = now(), busy_status = 'pending', busy_error = null,
    history = history || public.web_order_event('Payment confirmed: Rs. ' || round(p_amount, 2)), updated_at = clock_timestamp()
   where id = p_id;
end;
$$;

-- ─── Portal: bill made in BUSY by hand → invoice PDF ───────────────────────────────────────────────────────
create or replace function public.web_order_set_invoice(p_id bigint, p_no text, p_date date)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare o public.web_orders := public.web_order_lock(p_id, false);
begin
  if o.status <> 'paid' then raise exception 'Confirm the payment first' using errcode = 'P0001'; end if;
  if o.busy_status not in ('pending', 'failed') then raise exception 'BUSY is already handling this order' using errcode = 'P0001'; end if;
  if btrim(coalesce(p_no, '')) = '' or p_date is null then raise exception 'Enter the BUSY invoice number and date' using errcode = 'P0001'; end if;
  update public.web_orders set
    status = 'invoiced', invoice_no = left(btrim(p_no), 40), invoice_date = p_date, busy_status = 'manual', busy_error = null,
    history = history || public.web_order_event('Invoice ' || left(btrim(p_no), 40)), updated_at = clock_timestamp()
   where id = p_id;
exception when unique_violation then
  raise exception 'Invoice number % is already used on another order', btrim(p_no) using errcode = 'P0001';
end;
$$;

-- ─── Portal: paid orders for BUSY's "Import Vouchers From Excel" ───────────────────────────────────────────
-- Every paid order that isn't billed yet, oldest payment first. Bill numbers run W1/2026-27, W2/2026-27 … without gaps,
-- by the financial year (April to March) of the payment. An order with an item BUSY doesn't know can't be imported: it
-- comes back under "skipped" and gets no number.
create or replace function public.web_orders_export()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  o     public.web_orders;
  v_day date;
  v_fy  text;
  v_out jsonb := '[]';
  v_skip jsonb := '[]';
begin
  if not public.is_portal_staff() then raise exception 'Not signed in' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtext('web_orders_export')); -- two downloads at once can't give out the same number
  for o in select * from public.web_orders where status = 'paid' and busy_status in ('pending', 'failed') order by paid_at, id for update loop
    if exists (select 1 from jsonb_array_elements(o.lines) l where nullif(l ->> 'busy_name', '') is null) then
      v_skip := v_skip || jsonb_build_array(o.quote_no);
      continue;
    end if;
    v_day := (o.paid_at at time zone 'Asia/Kolkata')::date;
    if o.busy_bill_no is null then
      v_fy := (select y || '-' || right((y + 1)::text, 2) from (select extract(year from v_day - interval '3 months')::integer as y) x);
      update public.web_orders set
        busy_bill_no = 'W' || (select coalesce(max(substring(w.busy_bill_no from '^W([0-9]+)/')::integer), 0) + 1 from public.web_orders w where w.busy_bill_no like 'W%/' || v_fy) || '/' || v_fy,
        history = history || public.web_order_event('Put in the Excel file for BUSY')
       where id = o.id returning * into o;
    end if;
    update public.web_orders set busy_exported_at = now() where id = o.id;
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'bill_no', o.busy_bill_no, 'bill_date', v_day, 'quote_no', o.quote_no, 'party_name', o.party_name, 'party_state', o.party_state,
      'phone', o.phone, 'lines', o.lines, 'freight', o.freight, 'total', o.total, 'paid_amount', o.paid_amount));
  end loop;
  return jsonb_build_object('orders', v_out, 'skipped', v_skip);
end;
$$;

-- ─── Portal: cancel / reopen ───────────────────────────────────────────────────────────────────────────────
-- Cancel: an unpaid order. Reopen (owner): a cancelled one, or a payment confirmed by mistake that hasn't reached BUSY.
create or replace function public.web_order_set_status(p_id bigint, p_status text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare o public.web_orders := public.web_order_lock(p_id, p_status = 'new');
begin
  if p_status = 'cancelled' and o.status = 'new' then
    update public.web_orders set status = 'cancelled', history = history || public.web_order_event('Cancelled'), updated_at = clock_timestamp() where id = p_id;
  elsif p_status = 'new' and (o.status = 'cancelled' or (o.status = 'paid' and o.busy_status in ('pending', 'failed'))) then
    update public.web_orders set
      status = 'new', paid_amount = null, pay_mode = null, pay_ref = null, paid_at = null, busy_status = 'none', busy_error = null,
      history = history || public.web_order_event(case when o.status = 'paid' then 'Payment confirmation undone (was Rs. ' || o.paid_amount || ')' else 'Reopened' end),
      updated_at = clock_timestamp()
     where id = p_id;
  else
    raise exception 'Can''t change this order from % to %', o.status, p_status using errcode = 'P0001';
  end if;
end;
$$;

-- ─── Grants. Supabase gives anon + authenticated EXECUTE on every new function by default, so take it all back first ──
revoke all on function public.web_order_phone(text), public.web_order_price_lines(jsonb), public.web_order_total(jsonb, numeric),
  public.web_order_unpriced(jsonb), public.web_order_event(text), public.web_order_lock(bigint, boolean),
  public.create_web_quote(jsonb), public.get_web_quote(uuid), public.web_order_save(bigint, timestamptz, jsonb),
  public.web_order_confirm_payment(bigint, numeric, numeric, text, text), public.web_order_set_invoice(bigint, text, date),
  public.web_order_set_status(bigint, text), public.web_orders_export() from public, anon, authenticated;
grant execute on function public.create_web_quote(jsonb), public.get_web_quote(uuid) to anon, authenticated;
grant execute on function public.web_order_save(bigint, timestamptz, jsonb), public.web_order_confirm_payment(bigint, numeric, numeric, text, text),
  public.web_order_set_invoice(bigint, text, date), public.web_order_set_status(bigint, text),
  public.web_orders_export() to authenticated;

notify pgrst, 'reload schema';
