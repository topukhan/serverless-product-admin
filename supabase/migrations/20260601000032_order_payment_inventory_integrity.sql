-- =====================================================================
-- 32 / Gate 2 — Order, Payment & Inventory Integrity
--   1. Atomic stock reservation (`reserved_quantity` + `inventory_movements`)
--      with lazy on-demand 24h expiry (`settings.order_reservation_hours`)
--   2. Manual advance payment states (`payment_method`, `payment_status`,
--      `advance_amount`, `payment_sender`, `payment_trx_id`, `verify_order_payment`)
--   3. Order idempotency (`orders.idempotency_key`) & duplicate-item aggregation
--   4. Fix `create_admin_order` & `update_order_pending` customer_id regression
--   5. Rewrite `update_order_status` with strict state machine, `sold_count`,
--      and discount redemption release on cancel/return/expire
--   6. Private discount helpers + fixed `validate_discount_code` & `get_featured_codes`
--   7. Fix `update_order_charges` NULL validation bug
-- =====================================================================

-- ---------- 1. Settings: configurable COD reservation window (default 24h) ----------
alter table public.settings
  add column if not exists order_reservation_hours integer not null default 24
    check (order_reservation_hours between 1 and 168);

-- ---------- 2. Products: reserved_quantity & physical stock invariant ----------
alter table public.products
  add column if not exists reserved_quantity integer not null default 0;

alter table public.products drop constraint if exists products_reserved_quantity_chk;
alter table public.products
  add constraint products_reserved_quantity_chk
    check (reserved_quantity >= 0 and reserved_quantity <= stock);

-- ---------- 3. Inventory movements ledger ----------
create table if not exists public.inventory_movements (
  id              uuid primary key default gen_random_uuid(),
  product_id      uuid not null references public.products(id) on delete cascade,
  order_id        uuid references public.orders(id) on delete set null,
  movement_type   text not null check (movement_type in ('reservation','release','sale','return','adjustment')),
  quantity        integer not null check (quantity > 0),
  idempotency_key text not null unique,
  note            text,
  created_at      timestamptz not null default now()
);
create index if not exists idx_inventory_movements_product on public.inventory_movements (product_id, created_at desc);
create index if not exists idx_inventory_movements_order   on public.inventory_movements (order_id) where order_id is not null;

alter table public.inventory_movements enable row level security;
drop policy if exists "inventory_movements: admin read" on public.inventory_movements;
create policy "inventory_movements: admin read"
  on public.inventory_movements for select
  using ((select public.is_admin()));
revoke all on table public.inventory_movements from public, anon, authenticated;
grant select on public.inventory_movements to authenticated;

-- ---------- 4. Orders: idempotency, reservation expiry, expired status & manual payment ----------
alter table public.orders
  add column if not exists idempotency_key         text,
  add column if not exists reservation_expires_at  timestamptz,
  add column if not exists reservation_released_at timestamptz,
  add column if not exists payment_method          text not null default 'cod',
  add column if not exists payment_status          text not null default 'unpaid',
  add column if not exists advance_amount          numeric(12,2) not null default 0,
  add column if not exists payment_sender          text,
  add column if not exists payment_trx_id          text;

-- Expand status check constraint to include 'expired'.
do $$
declare
  v_con text;
begin
  select conname into v_con
    from pg_constraint
   where conrelid = 'public.orders'::regclass
     and contype = 'c'
     and pg_get_constraintdef(oid) like '%status%'
     and pg_get_constraintdef(oid) like '%returned%'
   limit 1;
  if v_con is not null then
    execute format('alter table public.orders drop constraint %I', v_con);
  end if;
end $$;

alter table public.orders drop constraint if exists orders_status_chk;
alter table public.orders
  add constraint orders_status_chk
    check (status in ('pending','approved','shipped','delivered','cancelled','returned','expired'));

alter table public.orders drop constraint if exists orders_payment_method_chk;
alter table public.orders
  add constraint orders_payment_method_chk
    check (payment_method in ('cod','bkash_manual','nagad_manual','rocket_manual'));

alter table public.orders drop constraint if exists orders_payment_status_chk;
alter table public.orders
  add constraint orders_payment_status_chk
    check (payment_status in ('unpaid','pending_verification','verified','rejected','refunded'));

alter table public.orders drop constraint if exists orders_advance_amount_chk;
alter table public.orders
  add constraint orders_advance_amount_chk
    check (advance_amount >= 0);

create unique index if not exists ux_orders_idempotency_key
  on public.orders (idempotency_key) where idempotency_key is not null;

-- Prevent TrxID replay across non-rejected orders.
create unique index if not exists ux_orders_payment_trx_id
  on public.orders (lower(payment_trx_id))
  where payment_trx_id is not null and payment_status <> 'rejected';

create index if not exists idx_orders_reservation_expiry
  on public.orders (reservation_expires_at)
  where status = 'pending' and reservation_expires_at is not null and reservation_released_at is null;

-- Update public tracking projection to include payment state (no full address / raw phone / sender PII).
create or replace function private.build_public_order_projection(v_order public.orders)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, private, pg_catalog
as $$
declare
  v_items  jsonb;
  v_events jsonb;
  v_paid   numeric(12,2);
begin
  select coalesce(jsonb_agg(jsonb_build_object(
    'product_id',    product_id,
    'product_name',  product_name,
    'product_price', product_price,
    'quantity',      quantity,
    'line_total',    line_total
  ) order by product_name), '[]'::jsonb)
  into v_items
  from public.order_items where order_id = v_order.id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'from_status', from_status,
    'to_status',   to_status,
    'note',        note,
    'created_at',  created_at
  ) order by created_at asc), '[]'::jsonb)
  into v_events
  from public.order_events where order_id = v_order.id;

  v_paid := case when v_order.payment_status = 'verified' then coalesce(v_order.advance_amount, 0) else 0 end;

  return jsonb_build_object(
    'order_number',    v_order.order_number,
    'status',          v_order.status,
    'customer_name',   v_order.customer_name,
    'masked_phone',    private.mask_phone(v_order.customer_phone),
    'delivery_zone',   v_order.delivery_zone,
    'subtotal',        v_order.subtotal,
    'discount_amount', v_order.discount_amount,
    'charge_amount',   v_order.charge_amount,
    'total_amount',    v_order.total_amount,
    'payment_method',  v_order.payment_method,
    'payment_status',  v_order.payment_status,
    'advance_amount',  v_order.advance_amount,
    'cod_due_amount',  greatest(0, v_order.total_amount - v_paid),
    'tracking_id',     v_order.tracking_id,
    'placed_at',       v_order.placed_at,
    'updated_at',      v_order.updated_at,
    'items',           v_items,
    'events',          v_events
  );
end $$;
revoke all on function private.build_public_order_projection(public.orders) from public, anon, authenticated;

-- ---------- 5. Private discount code helpers (enforce usage_limit & per_customer_limit) ----------
create or replace function private.resolve_discount_code(
  p_code           text,
  p_subtotal       numeric,
  p_customer_id    uuid,
  p_allow_inactive boolean default false
)
returns table (code_id uuid, discount_amount numeric)
language plpgsql
security definer
stable
set search_path = public, pg_catalog
as $$
declare
  v_code       public.discount_codes%rowtype;
  v_amt        numeric(12,2);
  v_total_uses integer;
  v_cust_uses  integer;
begin
  if p_code is null or pg_catalog.length(pg_catalog.btrim(p_code)) = 0 then
    raise exception 'discount_invalid' using errcode = '22000';
  end if;

  select * into v_code from public.discount_codes
   where pg_catalog.lower(code) = pg_catalog.lower(pg_catalog.btrim(p_code));
  if not found then raise exception 'discount_invalid' using errcode = '22000'; end if;

  if not p_allow_inactive then
    if not v_code.active then raise exception 'discount_invalid' using errcode = '22000'; end if;
    if v_code.valid_from is not null and pg_catalog.now() < v_code.valid_from then
      raise exception 'discount_invalid' using errcode = '22000';
    end if;
    if v_code.valid_until is not null and pg_catalog.now() > v_code.valid_until then
      raise exception 'discount_invalid' using errcode = '22000';
    end if;
    if p_subtotal < v_code.min_subtotal then
      raise exception 'discount_min_subtotal:%', v_code.min_subtotal using errcode = '22000';
    end if;
    if v_code.usage_limit is not null then
      select count(*) into v_total_uses from public.discount_redemptions where code_id = v_code.id;
      if v_total_uses >= v_code.usage_limit then
        raise exception 'discount_exhausted' using errcode = '22000';
      end if;
    end if;
    if v_code.per_customer_limit is not null and p_customer_id is not null then
      select count(*) into v_cust_uses
        from public.discount_redemptions
       where code_id = v_code.id and customer_id = p_customer_id;
      if v_cust_uses >= v_code.per_customer_limit then
        raise exception 'discount_customer_limit' using errcode = '22000';
      end if;
    end if;
  end if;

  v_amt := case when v_code.type = 'percent'
                then pg_catalog.round(p_subtotal * v_code.value / 100.0, 2)
                else v_code.value end;
  v_amt := least(v_amt, p_subtotal);

  return query select v_code.id, v_amt;
end $$;
revoke all on function private.resolve_discount_code(text, numeric, uuid, boolean) from public, anon, authenticated;

create or replace function private.record_discount_redemption(
  p_order_id        uuid,
  p_code_id         uuid,
  p_discount_amount numeric,
  p_customer_id     uuid,
  p_allow_inactive  boolean default false
)
returns void
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_code       public.discount_codes%rowtype;
  v_total_uses integer;
  v_cust_uses  integer;
begin
  select * into v_code from public.discount_codes where id = p_code_id for update;
  if not found then raise exception 'discount_invalid' using errcode = '22000'; end if;

  delete from public.discount_redemptions where order_id = p_order_id;

  if not p_allow_inactive then
    if v_code.usage_limit is not null then
      select count(*) into v_total_uses from public.discount_redemptions where code_id = v_code.id;
      if v_total_uses >= v_code.usage_limit then
        raise exception 'discount_exhausted' using errcode = '22000';
      end if;
    end if;
    if v_code.per_customer_limit is not null and p_customer_id is not null then
      select count(*) into v_cust_uses
        from public.discount_redemptions
       where code_id = v_code.id and customer_id = p_customer_id;
      if v_cust_uses >= v_code.per_customer_limit then
        raise exception 'discount_customer_limit' using errcode = '22000';
      end if;
    end if;
  end if;

  insert into public.discount_redemptions (code_id, order_id, customer_id, discount_amount)
  values (p_code_id, p_order_id, p_customer_id, p_discount_amount);
end $$;
revoke all on function private.record_discount_redemption(uuid, uuid, numeric, uuid, boolean) from public, anon, authenticated;

-- Public validate_discount_code (rate-limited, checks usage limits, accepts text token).
drop function if exists public.validate_discount_code(text, numeric, uuid);
create or replace function public.validate_discount_code(
  p_code           text,
  p_subtotal       numeric,
  p_customer_token text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, private, extensions, pg_catalog
as $$
declare
  v_ip      text := private.caller_ip();
  v_cust_id uuid := private.resolve_customer_token(p_customer_token);
  v_id      uuid;
  v_amount  numeric(12,2);
begin
  if not private.check_rate_limit('promo:' || v_ip, 25, 300) then
    return jsonb_build_object('valid', false, 'reason', 'rate_limit');
  end if;

  begin
    select code_id, discount_amount into v_id, v_amount
      from private.resolve_discount_code(p_code, coalesce(p_subtotal, 0), v_cust_id, false);
  exception when others then
    return jsonb_build_object('valid', false, 'reason', sqlerrm);
  end;

  return jsonb_build_object(
    'valid', true,
    'code_id', v_id,
    'discount_amount', v_amount
  );
end $$;
revoke all on function public.validate_discount_code(text, numeric, text) from public, anon, authenticated;
grant execute on function public.validate_discount_code(text, numeric, text) to anon, authenticated;

-- Fix get_featured_codes to exclude exhausted codes.
create or replace function public.get_featured_codes()
returns jsonb
language sql
security definer
stable
set search_path = public, pg_catalog
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'code', dc.code,
    'type', dc.type,
    'value', dc.value,
    'min_subtotal', dc.min_subtotal,
    'description', dc.description,
    'valid_until', dc.valid_until
  ) order by dc.created_at desc), '[]'::jsonb)
  from public.discount_codes dc
  where dc.active = true
    and dc.featured = true
    and (dc.valid_from  is null or dc.valid_from  <= pg_catalog.now())
    and (dc.valid_until is null or dc.valid_until >  pg_catalog.now())
    and (
      dc.usage_limit is null
      or (select count(*) from public.discount_redemptions dr where dr.code_id = dc.id) < dc.usage_limit
    );
$$;
revoke all on function public.get_featured_codes() from public, anon, authenticated;
grant execute on function public.get_featured_codes() to anon, authenticated;

-- ---------- 6. Lazy on-demand reservation expiry helper (zero cron required!) ----------
create or replace function private.release_expired_reservations(p_product_ids uuid[] default null)
returns integer
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_ord     record;
  v_item    record;
  v_count   integer := 0;
begin
  for v_ord in
    select o.id
      from public.orders o
     where o.status = 'pending'
       and o.reservation_expires_at is not null
       and o.reservation_expires_at <= pg_catalog.now()
       and o.reservation_released_at is null
       and (
         p_product_ids is null
         or exists (
           select 1 from public.order_items oi
            where oi.order_id = o.id and oi.product_id = any(p_product_ids)
         )
       )
     order by o.id asc
     for update skip locked
  loop
    for v_item in
      select oi.product_id, sum(oi.quantity)::int as qty
        from public.order_items oi
       where oi.order_id = v_ord.id and oi.product_id is not null
       group by oi.product_id
       order by oi.product_id asc
    loop
      -- Only release if a reservation movement exists and no release movement exists yet.
      if exists (
        select 1 from public.inventory_movements
         where idempotency_key = 'res:' || v_ord.id::text || ':' || v_item.product_id::text
      ) then
        insert into public.inventory_movements (product_id, order_id, movement_type, quantity, idempotency_key, note)
        values (
          v_item.product_id, v_ord.id, 'release', v_item.qty,
          'rel:' || v_ord.id::text || ':' || v_item.product_id::text,
          'Reservation expired automatically'
        )
        on conflict (idempotency_key) do nothing;

        if found then
          update public.products
             set reserved_quantity = greatest(0, reserved_quantity - v_item.qty)
           where id = v_item.product_id;
        end if;
      end if;
    end loop;

    delete from public.discount_redemptions where order_id = v_ord.id;

    update public.orders
       set status = 'expired',
           reservation_released_at = pg_catalog.now(),
           updated_at = pg_catalog.now()
     where id = v_ord.id;

    insert into public.order_events (order_id, from_status, to_status, note)
    values (v_ord.id, 'pending', 'expired', 'Reservation expired (unconfirmed)');

    v_count := v_count + 1;
  end loop;

  return v_count;
end $$;
revoke all on function private.release_expired_reservations(uuid[]) from public, anon, authenticated;

-- ---------- 7. Atomic place_order (idempotency, aggregated items, reservation, tracking token, manual payment) ----------
create or replace function public.place_order(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, private, extensions, pg_catalog
as $$
declare
  v_idem_key    text := nullif(pg_catalog.btrim(coalesce(payload->>'idempotency_key', '')), '');
  v_existing    public.orders%rowtype;
  v_rate_count  integer;
  v_rate_mins   integer;
  v_res_hours   integer;
  v_inside_fee  numeric(12,2);
  v_outside_fee numeric(12,2);
  v_recent_cnt  integer;
  v_ip          text := private.caller_ip();

  v_zone        text := pg_catalog.lower(coalesce(payload->>'delivery_zone', ''));
  v_phone       text := private.normalise_phone(payload->>'customer_phone');
  v_name        text := pg_catalog.btrim(coalesce(payload->>'customer_name', ''));
  v_address     text := pg_catalog.btrim(coalesce(payload->>'customer_address', ''));
  v_note        text := nullif(pg_catalog.btrim(coalesce(payload->>'customer_note', '')), '');
  v_items       jsonb := payload->'items';
  v_cust_tok    text := nullif(pg_catalog.btrim(coalesce(payload->>'customer_token', '')), '');
  v_code_str    text := nullif(pg_catalog.btrim(coalesce(payload->>'discount_code', '')), '');

  -- Optional manual advance payment (bKash / Nagad / Rocket)
  v_pay_method  text := pg_catalog.lower(coalesce(nullif(pg_catalog.btrim(payload->>'payment_method'), ''), 'cod'));
  v_pay_sender  text := private.normalise_phone(payload->>'payment_sender');
  v_pay_trx     text := nullif(pg_catalog.btrim(coalesce(payload->>'payment_trx_id', '')), '');
  v_advance     numeric(12,2) := greatest(0, coalesce((payload->>'advance_amount')::numeric, 0));
  v_pay_status  text := 'unpaid';

  v_cust_id     uuid := private.resolve_customer_token(v_cust_tok);
  v_order_id    uuid := gen_random_uuid();
  v_number      text;
  v_raw_track   text;
  v_track_hash  text;
  v_subtotal    numeric(12,2) := 0;
  v_discount    numeric(12,2) := 0;
  v_charge      numeric(12,2) := 0;
  v_total       numeric(12,2) := 0;
  v_code_id     uuid := null;
  v_prod_ids    uuid[];
  v_rec         record;
  v_avail       integer;
  v_expected    integer;
  v_locked      integer := 0;
begin
  -- 1. Idempotency replay protection (returns existing order without double-reserving stock).
  if v_idem_key is not null then
    select * into v_existing from public.orders where idempotency_key = v_idem_key;
    if found then
      return jsonb_build_object(
        'order_number',    v_existing.order_number,
        'subtotal',        v_existing.subtotal,
        'discount_amount', v_existing.discount_amount,
        'charge_amount',   v_existing.charge_amount,
        'total_amount',    v_existing.total_amount,
        'delivery_zone',   v_existing.delivery_zone,
        'payment_method',  v_existing.payment_method,
        'payment_status',  v_existing.payment_status,
        'idempotent_replay', true
      );
    end if;
  end if;

  -- 2. Input validation.
  if pg_catalog.length(v_name) < 2 or pg_catalog.length(v_name) > 120 then
    raise exception 'invalid_name' using errcode = '22000';
  end if;
  if v_phone is null or pg_catalog.length(v_phone) < 10 or pg_catalog.length(v_phone) > 15 then
    raise exception 'invalid_phone' using errcode = '22000';
  end if;
  if pg_catalog.length(v_address) < 5 or pg_catalog.length(v_address) > 500 then
    raise exception 'invalid_address' using errcode = '22000';
  end if;
  if v_zone not in ('inside_dhaka', 'outside_dhaka') then
    raise exception 'invalid_zone' using errcode = '22000';
  end if;
  if v_pay_method not in ('cod', 'bkash_manual', 'nagad_manual', 'rocket_manual') then
    raise exception 'invalid_payment_method' using errcode = '22000';
  end if;
  if v_pay_method <> 'cod' then
    if v_pay_trx is null or pg_catalog.length(v_pay_trx) < 4 or pg_catalog.length(v_pay_trx) > 64 then
      raise exception 'invalid_trx_id' using errcode = '22000';
    end if;
    if v_pay_sender is null or pg_catalog.length(v_pay_sender) < 10 then
      raise exception 'invalid_payment_sender' using errcode = '22000';
    end if;
    if v_advance <= 0 then
      raise exception 'invalid_advance_amount' using errcode = '22000';
    end if;
    -- NEVER auto-verify a client-submitted TrxID!
    v_pay_status := 'pending_verification';
  else
    v_advance := 0;
    v_pay_sender := null;
    v_pay_trx := null;
    v_pay_status := 'unpaid';
  end if;

  if v_items is null or jsonb_typeof(v_items) <> 'array' or jsonb_array_length(v_items) = 0 then
    raise exception 'empty_cart' using errcode = '22000';
  end if;
  if jsonb_array_length(v_items) > 50 then
    raise exception 'too_many_items' using errcode = '22000';
  end if;

  -- 3. Settings & rate limits (normalized phone + IP bucket).
  select order_rate_limit_count, order_rate_limit_minutes,
         delivery_charge_inside_dhaka, delivery_charge_outside_dhaka,
         order_reservation_hours
    into v_rate_count, v_rate_mins, v_inside_fee, v_outside_fee, v_res_hours
    from public.settings where id = 1;

  v_charge := case when v_zone = 'inside_dhaka' then coalesce(v_inside_fee, 0) else coalesce(v_outside_fee, 0) end;

  if not private.check_rate_limit('order_ip:' || v_ip, greatest(10, coalesce(v_rate_count, 5) * 2), coalesce(v_rate_mins, 15) * 60) then
    raise exception 'rate_limit' using errcode = '22000';
  end if;

  select count(*) into v_recent_cnt
    from public.orders
   where private.normalise_phone(customer_phone) = v_phone
     and placed_at > pg_catalog.now() - pg_catalog.make_interval(mins => coalesce(v_rate_mins, 15));
  if v_recent_cnt >= coalesce(v_rate_count, 5) then
    raise exception 'rate_limit' using errcode = '22000';
  end if;

  -- 4. Validate and aggregate duplicate product_ids so stock checks cannot be bypassed.
  create temp table if not exists _tmp_order_lines (
    product_id uuid primary key,
    qty        integer not null,
    name       text,
    unit_price numeric(12,2)
  ) on commit drop;
  truncate _tmp_order_lines;

  begin
    insert into _tmp_order_lines (product_id, qty)
    select (el->>'product_id')::uuid, sum((el->>'qty')::integer)::integer
      from jsonb_array_elements(v_items) as el
     group by (el->>'product_id')::uuid;
  exception when others then
    raise exception 'invalid_items' using errcode = '22000';
  end;

  if exists (select 1 from _tmp_order_lines where qty <= 0 or qty > 999) then
    raise exception 'invalid_qty' using errcode = '22000';
  end if;

  select count(*)::int, array_agg(product_id order by product_id asc)
    into v_expected, v_prod_ids
    from _tmp_order_lines;

  -- 5. Lazily release any expired reservations on the requested products before checking stock.
  perform private.release_expired_reservations(v_prod_ids);

  -- 6. Lock products in deterministic product_id order (INNER JOIN so FOR UPDATE OF p is valid in PG).
  for v_rec in
    select l.product_id, l.qty, p.name, p.stock, p.reserved_quantity,
           private.effective_product_price(p) as eff_price
      from _tmp_order_lines l
      join public.products p on p.id = l.product_id
     order by p.id asc
     for update of p
  loop
    v_locked := v_locked + 1;
    v_avail := v_rec.stock - v_rec.reserved_quantity;
    if v_avail < v_rec.qty then
      raise exception 'insufficient_stock:%', v_rec.name using errcode = '22000';
    end if;
    update _tmp_order_lines
       set name = v_rec.name, unit_price = v_rec.eff_price
     where product_id = v_rec.product_id;
    v_subtotal := v_subtotal + (v_rec.eff_price * v_rec.qty);
  end loop;

  if v_locked <> v_expected then
    raise exception 'product_missing' using errcode = '22000';
  end if;

  -- 7. Discount code resolution.
  if v_code_str is not null then
    select code_id, discount_amount into v_code_id, v_discount
      from private.resolve_discount_code(v_code_str, v_subtotal, v_cust_id, false);
  end if;

  v_total := greatest(0, v_subtotal + v_charge - v_discount);
  if v_advance > v_total then
    raise exception 'invalid_advance_amount' using errcode = '22000';
  end if;

  v_number := private.next_order_number();
  v_raw_track := pg_catalog.encode(gen_random_bytes(32), 'hex');
  v_track_hash := private.sha256_hex(v_raw_track);

  -- 8. Insert order (catch duplicate TrxID or idempotency race cleanly).
  begin
    insert into public.orders (
      id, order_number, status, source, customer_id,
      customer_name, customer_phone, customer_address, customer_note, delivery_zone,
      subtotal, discount_amount, charge_amount, total_amount, discount_code_id,
      idempotency_key, tracking_token_hash, tracking_token_expires_at,
      reservation_expires_at,
      payment_method, payment_status, advance_amount, payment_sender, payment_trx_id
    ) values (
      v_order_id, v_number, 'pending', 'customer', v_cust_id,
      v_name, v_phone, v_address, v_note, v_zone,
      v_subtotal, v_discount, v_charge, v_total, v_code_id,
      v_idem_key, v_track_hash, pg_catalog.now() + interval '90 days',
      pg_catalog.now() + pg_catalog.make_interval(hours => coalesce(v_res_hours, 24)),
      v_pay_method, v_pay_status, v_advance, v_pay_sender, v_pay_trx
    );
  exception when unique_violation then
    if v_pay_trx is not null and exists (
      select 1 from public.orders
       where pg_catalog.lower(payment_trx_id) = pg_catalog.lower(v_pay_trx)
         and payment_status <> 'rejected'
    ) then
      raise exception 'duplicate_trx_id' using errcode = '22000';
    end if;
    raise;
  end;

  -- 9. Insert order items & atomically reserve stock + write inventory ledger.
  insert into public.order_items (order_id, product_id, product_name, product_price, quantity, line_total)
  select v_order_id, product_id, name, unit_price, qty, unit_price * qty
    from _tmp_order_lines
   order by product_id asc;

  for v_rec in select product_id, qty from _tmp_order_lines order by product_id asc
  loop
    update public.products
       set reserved_quantity = reserved_quantity + v_rec.qty
     where id = v_rec.product_id;

    insert into public.inventory_movements (product_id, order_id, movement_type, quantity, idempotency_key, note)
    values (
      v_rec.product_id, v_order_id, 'reservation', v_rec.qty,
      'res:' || v_order_id::text || ':' || v_rec.product_id::text,
      'Reserved on checkout'
    );
  end loop;

  if v_code_id is not null then
    perform private.record_discount_redemption(v_order_id, v_code_id, v_discount, v_cust_id, false);
  end if;

  insert into public.order_events (order_id, from_status, to_status, note)
  values (
    v_order_id, null, 'pending',
    case when v_pay_method = 'cod'
         then 'Order placed (COD)'
         else 'Order placed (' || v_pay_method || ', TrxID pending verification)' end
  );

  return jsonb_build_object(
    'order_number',    v_number,
    'tracking_token',  v_raw_track,
    'subtotal',        v_subtotal,
    'discount_amount', v_discount,
    'charge_amount',   v_charge,
    'total_amount',    v_total,
    'delivery_zone',   v_zone,
    'payment_method',  v_pay_method,
    'payment_status',  v_pay_status,
    'advance_amount',  v_advance
  );
end $$;
revoke all on function public.place_order(jsonb) from public, anon, authenticated;
grant execute on function public.place_order(jsonb) to anon, authenticated;

-- ---------- 8. Fix create_admin_order (restore customer_id, single-pass lock, atomic reserve) ----------
create or replace function public.create_admin_order(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, private, extensions, pg_catalog
as $$
declare
  v_subtotal   numeric(12,2) := 0;
  v_discount   numeric(12,2) := greatest(0, coalesce((payload->>'discount_amount')::numeric, 0));
  v_charge     numeric(12,2) := greatest(0, coalesce((payload->>'charge_amount')::numeric, 0));
  v_total      numeric(12,2);
  v_zone       text := nullif(pg_catalog.lower(coalesce(payload->>'delivery_zone','')), '');
  v_phone      text := private.normalise_phone(payload->>'customer_phone');
  v_name       text := pg_catalog.btrim(coalesce(payload->>'customer_name',''));
  v_address    text := pg_catalog.btrim(coalesce(payload->>'customer_address',''));
  v_note       text := nullif(pg_catalog.btrim(coalesce(payload->>'customer_note','')), '');
  v_admin      text := nullif(pg_catalog.btrim(coalesce(payload->>'admin_note','')), '');
  v_cust_id    uuid := nullif(payload->>'customer_id', '')::uuid;
  v_items      jsonb := payload->'items';
  v_code_str   text := nullif(pg_catalog.btrim(coalesce(payload->>'discount_code','')), '');
  v_override   boolean := coalesce((payload->>'discount_override')::boolean, false);
  v_pay_method text := pg_catalog.lower(coalesce(nullif(pg_catalog.btrim(payload->>'payment_method'), ''), 'cod'));
  v_advance    numeric(12,2) := greatest(0, coalesce((payload->>'advance_amount')::numeric, 0));
  v_pay_trx    text := nullif(pg_catalog.btrim(coalesce(payload->>'payment_trx_id','')), '');
  v_pay_status text := case when v_pay_method <> 'cod' and v_advance > 0 then 'pending_verification' else 'unpaid' end;
  v_code_id    uuid := null;
  v_order_id   uuid := gen_random_uuid();
  v_number     text := private.next_order_number();
  v_raw_track  text := pg_catalog.encode(gen_random_bytes(32), 'hex');
  v_res_hours  integer;
  v_rec        record;
  v_expected   integer;
  v_locked     integer := 0;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;

  if pg_catalog.length(v_name) < 2 then raise exception 'invalid_name' using errcode = '22000'; end if;
  if v_phone is null or pg_catalog.length(v_phone) < 7 then raise exception 'invalid_phone' using errcode = '22000'; end if;
  if pg_catalog.length(v_address) < 5 then raise exception 'invalid_address' using errcode = '22000'; end if;
  if v_zone is not null and v_zone not in ('inside_dhaka','outside_dhaka') then
    raise exception 'invalid_zone' using errcode = '22000';
  end if;
  if v_items is null or jsonb_typeof(v_items) <> 'array' or jsonb_array_length(v_items) = 0 then
    raise exception 'empty_cart' using errcode = '22000';
  end if;

  if v_cust_id is not null and not exists (select 1 from public.customer_accounts where id = v_cust_id) then
    raise exception 'customer_missing' using errcode = '22000';
  end if;

  select order_reservation_hours into v_res_hours from public.settings where id = 1;

  create temp table if not exists _tmp_admin_lines (
    product_id uuid primary key,
    qty        integer not null,
    name       text,
    unit_price numeric(12,2)
  ) on commit drop;
  truncate _tmp_admin_lines;

  insert into _tmp_admin_lines (product_id, qty)
  select (el->>'product_id')::uuid, sum((el->>'qty')::integer)::integer
    from jsonb_array_elements(v_items) as el
   group by (el->>'product_id')::uuid;

  if exists (select 1 from _tmp_admin_lines where qty <= 0) then
    raise exception 'invalid_qty' using errcode = '22000';
  end if;

  select count(*)::int into v_expected from _tmp_admin_lines;

  for v_rec in
    select l.product_id, l.qty, p.name, p.stock, p.reserved_quantity,
           private.effective_product_price(p) as eff_price
      from _tmp_admin_lines l
      join public.products p on p.id = l.product_id
     order by p.id asc
     for update of p
  loop
    v_locked := v_locked + 1;
    update _tmp_admin_lines set name = v_rec.name, unit_price = v_rec.eff_price where product_id = v_rec.product_id;
    v_subtotal := v_subtotal + (v_rec.eff_price * v_rec.qty);
  end loop;

  if v_locked <> v_expected then
    raise exception 'product_missing' using errcode = '22000';
  end if;

  if v_code_str is not null then
    select code_id, discount_amount into v_code_id, v_discount
      from private.resolve_discount_code(v_code_str, v_subtotal, v_cust_id, v_override);
  end if;

  v_total := greatest(0, v_subtotal + v_charge - v_discount);

  insert into public.orders (
    id, order_number, status, source, customer_id,
    customer_name, customer_phone, customer_address, customer_note,
    admin_note, delivery_zone,
    subtotal, discount_amount, charge_amount, total_amount,
    discount_code_id, viewed_at,
    tracking_token_hash, tracking_token_expires_at,
    reservation_expires_at,
    payment_method, payment_status, advance_amount, payment_trx_id
  ) values (
    v_order_id, v_number, 'pending', 'admin', v_cust_id,
    v_name, v_phone, v_address, v_note,
    v_admin, v_zone,
    v_subtotal, v_discount, v_charge, v_total,
    v_code_id, pg_catalog.now(),
    private.sha256_hex(v_raw_track), pg_catalog.now() + interval '90 days',
    pg_catalog.now() + pg_catalog.make_interval(hours => coalesce(v_res_hours, 24)),
    v_pay_method, v_pay_status, v_advance, v_pay_trx
  );

  insert into public.order_items (order_id, product_id, product_name, product_price, quantity, line_total)
  select v_order_id, product_id, name, unit_price, qty, unit_price * qty
    from _tmp_admin_lines order by product_id asc;

  -- Reserve available stock up to stock ceiling (admin orders may pre-order if stock < qty).
  for v_rec in
    select l.product_id, l.qty, p.stock, p.reserved_quantity
      from _tmp_admin_lines l
      join public.products p on p.id = l.product_id
     order by l.product_id asc
  loop
    if (v_rec.stock - v_rec.reserved_quantity) >= v_rec.qty then
      update public.products
         set reserved_quantity = reserved_quantity + v_rec.qty
       where id = v_rec.product_id;
      insert into public.inventory_movements (product_id, order_id, movement_type, quantity, idempotency_key, note)
      values (
        v_rec.product_id, v_order_id, 'reservation', v_rec.qty,
        'res:' || v_order_id::text || ':' || v_rec.product_id::text,
        'Reserved on admin order creation'
      );
    end if;
  end loop;

  if v_code_id is not null then
    perform private.record_discount_redemption(v_order_id, v_code_id, v_discount, v_cust_id, v_override);
  end if;

  insert into public.order_events (order_id, from_status, to_status, note, actor_id)
  values (v_order_id, null, 'pending', 'Order created by admin', auth.uid());

  return jsonb_build_object(
    'order_id',       v_order_id,
    'order_number',   v_number,
    'tracking_token', v_raw_track,
    'total_amount',   v_total
  );
end $$;
revoke all on function public.create_admin_order(jsonb) from public, anon, authenticated;
grant execute on function public.create_admin_order(jsonb) to authenticated;

-- ---------- 9. Fix update_order_pending (restore customer_id update + reconcile stock reservations) ----------
create or replace function public.update_order_pending(p_order_id uuid, payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, private, pg_catalog
as $$
declare
  v_order     public.orders%rowtype;
  v_cust_id   uuid;
  v_subtotal  numeric(12,2) := 0;
  v_discount  numeric(12,2) := greatest(0, coalesce((payload->>'discount_amount')::numeric, 0));
  v_charge    numeric(12,2) := greatest(0, coalesce((payload->>'charge_amount')::numeric, 0));
  v_total     numeric(12,2);
  v_zone      text := nullif(pg_catalog.lower(coalesce(payload->>'delivery_zone','')), '');
  v_phone     text := private.normalise_phone(payload->>'customer_phone');
  v_name      text := pg_catalog.btrim(coalesce(payload->>'customer_name',''));
  v_address   text := pg_catalog.btrim(coalesce(payload->>'customer_address',''));
  v_note      text := nullif(pg_catalog.btrim(coalesce(payload->>'customer_note','')), '');
  v_admin     text := nullif(pg_catalog.btrim(coalesce(payload->>'admin_note','')), '');
  v_items     jsonb := payload->'items';
  v_code_str  text := nullif(pg_catalog.btrim(coalesce(payload->>'discount_code','')), '');
  v_override  boolean := coalesce((payload->>'discount_override')::boolean, false);
  v_code_id   uuid := null;
  v_rec       record;
  v_expected  integer;
  v_locked    integer := 0;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'order_missing' using errcode = '22000'; end if;
  if v_order.status <> 'pending' then raise exception 'locked_status' using errcode = '22000'; end if;

  v_cust_id := case when payload ? 'customer_id'
                    then nullif(payload->>'customer_id', '')::uuid
                    else v_order.customer_id end;
  if v_cust_id is not null and not exists (select 1 from public.customer_accounts where id = v_cust_id) then
    raise exception 'customer_missing' using errcode = '22000';
  end if;

  if pg_catalog.length(v_name) < 2 then raise exception 'invalid_name' using errcode = '22000'; end if;
  if v_phone is null or pg_catalog.length(v_phone) < 7 then raise exception 'invalid_phone' using errcode = '22000'; end if;
  if pg_catalog.length(v_address) < 5 then raise exception 'invalid_address' using errcode = '22000'; end if;
  if v_zone is not null and v_zone not in ('inside_dhaka','outside_dhaka') then
    raise exception 'invalid_zone' using errcode = '22000';
  end if;
  if v_items is null or jsonb_typeof(v_items) <> 'array' or jsonb_array_length(v_items) = 0 then
    raise exception 'empty_cart' using errcode = '22000';
  end if;

  -- Release prior reservations for this pending order before re-reserving updated items.
  for v_rec in
    select m.product_id, m.quantity
      from public.inventory_movements m
     where m.order_id = p_order_id and m.movement_type = 'reservation'
     order by m.product_id asc
  loop
    update public.products
       set reserved_quantity = greatest(0, reserved_quantity - v_rec.quantity)
     where id = v_rec.product_id;
  end loop;
  delete from public.inventory_movements where order_id = p_order_id and movement_type = 'reservation';

  create temp table if not exists _tmp_edit_lines (
    product_id uuid primary key,
    qty        integer not null,
    name       text,
    unit_price numeric(12,2)
  ) on commit drop;
  truncate _tmp_edit_lines;

  insert into _tmp_edit_lines (product_id, qty)
  select (el->>'product_id')::uuid, sum((el->>'qty')::integer)::integer
    from jsonb_array_elements(v_items) as el
   group by (el->>'product_id')::uuid;

  if exists (select 1 from _tmp_edit_lines where qty <= 0) then
    raise exception 'invalid_qty' using errcode = '22000';
  end if;

  select count(*)::int into v_expected from _tmp_edit_lines;

  for v_rec in
    select l.product_id, l.qty, p.name, p.stock, p.reserved_quantity,
           private.effective_product_price(p) as eff_price
      from _tmp_edit_lines l
      join public.products p on p.id = l.product_id
     order by p.id asc
     for update of p
  loop
    v_locked := v_locked + 1;
    update _tmp_edit_lines set name = v_rec.name, unit_price = v_rec.eff_price where product_id = v_rec.product_id;
    v_subtotal := v_subtotal + (v_rec.eff_price * v_rec.qty);
    if (v_rec.stock - v_rec.reserved_quantity) >= v_rec.qty then
      update public.products set reserved_quantity = reserved_quantity + v_rec.qty where id = v_rec.product_id;
      insert into public.inventory_movements (product_id, order_id, movement_type, quantity, idempotency_key, note)
      values (
        v_rec.product_id, p_order_id, 'reservation', v_rec.qty,
        'res:' || p_order_id::text || ':' || v_rec.product_id::text,
        'Re-reserved on pending order edit'
      );
    end if;
  end loop;

  if v_locked <> v_expected then
    raise exception 'product_missing' using errcode = '22000';
  end if;

  if v_code_str is not null then
    select code_id, discount_amount into v_code_id, v_discount
      from private.resolve_discount_code(v_code_str, v_subtotal, v_cust_id, v_override);
  else
    delete from public.discount_redemptions where order_id = p_order_id;
  end if;

  v_total := greatest(0, v_subtotal + v_charge - v_discount);

  delete from public.order_items where order_id = p_order_id;
  insert into public.order_items (order_id, product_id, product_name, product_price, quantity, line_total)
  select p_order_id, product_id, name, unit_price, qty, unit_price * qty
    from _tmp_edit_lines order by product_id asc;

  update public.orders
     set customer_id      = v_cust_id,
         customer_name    = v_name,
         customer_phone   = v_phone,
         customer_address = v_address,
         customer_note    = v_note,
         admin_note       = v_admin,
         delivery_zone    = v_zone,
         subtotal         = v_subtotal,
         discount_amount  = v_discount,
         charge_amount    = v_charge,
         total_amount     = v_total,
         discount_code_id = v_code_id,
         updated_at       = pg_catalog.now()
   where id = p_order_id;

  if v_code_id is not null then
    perform private.record_discount_redemption(p_order_id, v_code_id, v_discount, v_cust_id, v_override);
  end if;

  insert into public.order_events (order_id, from_status, to_status, note, actor_id)
  values (p_order_id, v_order.status, v_order.status, 'Order edited', auth.uid());

  return jsonb_build_object('ok', true, 'total_amount', v_total);
end $$;
revoke all on function public.update_order_pending(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.update_order_pending(uuid, jsonb) to authenticated;

-- ---------- 10. Strict State-Machine update_order_status (inventory ledger + sold_count + promo release) ----------
drop function if exists public.update_order_status(uuid, text, text, text);
create or replace function public.update_order_status(
  p_order_id    uuid,
  p_new_status  text,
  p_tracking_id text    default null,
  p_note        text    default null,
  p_restock     boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_order public.orders%rowtype;
  v_legal boolean;
  v_rec   record;
  v_res_q integer;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'order_missing' using errcode = '22000'; end if;

  v_legal := case
    when v_order.status = 'pending'   and p_new_status in ('approved','cancelled','expired') then true
    when v_order.status = 'approved'  and p_new_status in ('shipped','cancelled')            then true
    when v_order.status = 'shipped'   and p_new_status in ('delivered','returned')           then true
    when v_order.status = 'delivered' and p_new_status = 'returned'                          then true
    else false
  end;
  if not v_legal then
    raise exception 'illegal_transition:%->%', v_order.status, p_new_status using errcode = '22000';
  end if;

  -- Lock all products referenced by this order in deterministic order.
  perform 1 from public.products p
   where p.id in (select product_id from public.order_items where order_id = p_order_id and product_id is not null)
   order by p.id asc
   for update;

  -- Case A: pending -> approved (ensure reservation exists & lock it indefinitely by clearing expiry).
  if v_order.status = 'pending' and p_new_status = 'approved' then
    for v_rec in
      select product_id, sum(quantity)::int as qty
        from public.order_items
       where order_id = p_order_id and product_id is not null
       group by product_id
       order by product_id asc
    loop
      -- If a legacy/admin order had no prior reservation, reserve now (strict check, no negative clamp!).
      if not exists (
        select 1 from public.inventory_movements
         where idempotency_key = 'res:' || p_order_id::text || ':' || v_rec.product_id::text
      ) then
        if (select stock - reserved_quantity from public.products where id = v_rec.product_id) < v_rec.qty then
          raise exception 'insufficient_stock' using errcode = '22000';
        end if;
        update public.products
           set reserved_quantity = reserved_quantity + v_rec.qty
         where id = v_rec.product_id;
        insert into public.inventory_movements (product_id, order_id, movement_type, quantity, idempotency_key, note)
        values (
          v_rec.product_id, p_order_id, 'reservation', v_rec.qty,
          'res:' || p_order_id::text || ':' || v_rec.product_id::text,
          'Reserved on approval'
        );
      end if;
    end loop;

    update public.orders
       set status = 'approved', reservation_expires_at = null, updated_at = pg_catalog.now()
     where id = p_order_id;

  -- Case B: pending|approved -> cancelled|expired (release reservation exactly once + release promo).
  elsif p_new_status in ('cancelled', 'expired') then
    if v_order.reservation_released_at is null then
      for v_rec in
        select product_id, sum(quantity)::int as qty
          from public.order_items
         where order_id = p_order_id and product_id is not null
         group by product_id
         order by product_id asc
      loop
        select quantity into v_res_q
          from public.inventory_movements
         where idempotency_key = 'res:' || p_order_id::text || ':' || v_rec.product_id::text;
        if found then
          insert into public.inventory_movements (product_id, order_id, movement_type, quantity, idempotency_key, note)
          values (
            v_rec.product_id, p_order_id, 'release', v_res_q,
            'rel:' || p_order_id::text || ':' || v_rec.product_id::text,
            'Released on ' || p_new_status
          )
          on conflict (idempotency_key) do nothing;
          if found then
            update public.products
               set reserved_quantity = greatest(0, reserved_quantity - v_res_q)
             where id = v_rec.product_id;
          end if;
        end if;
      end loop;
    end if;

    delete from public.discount_redemptions where order_id = p_order_id;
    update public.orders
       set status = p_new_status,
           reservation_released_at = coalesce(reservation_released_at, pg_catalog.now()),
           updated_at = pg_catalog.now()
     where id = p_order_id;

  -- Case C: approved -> shipped (tracking ID required).
  elsif p_new_status = 'shipped' then
    if p_tracking_id is null or pg_catalog.length(pg_catalog.btrim(p_tracking_id)) = 0 then
      raise exception 'tracking_required' using errcode = '22000';
    end if;
    update public.orders
       set status = 'shipped', tracking_id = pg_catalog.btrim(p_tracking_id), updated_at = pg_catalog.now()
     where id = p_order_id;

  -- Case D: shipped -> delivered (convert reservation into physical sale + increment sold_count).
  elsif v_order.status = 'shipped' and p_new_status = 'delivered' then
    for v_rec in
      select product_id, sum(quantity)::int as qty
        from public.order_items
       where order_id = p_order_id and product_id is not null
       group by product_id
       order by product_id asc
    loop
      insert into public.inventory_movements (product_id, order_id, movement_type, quantity, idempotency_key, note)
      values (
        v_rec.product_id, p_order_id, 'sale', v_rec.qty,
        'sale:' || p_order_id::text || ':' || v_rec.product_id::text,
        'Delivered sale depletion'
      )
      on conflict (idempotency_key) do nothing;

      if found then
        select coalesce(quantity, 0) into v_res_q
          from public.inventory_movements
         where idempotency_key = 'res:' || p_order_id::text || ':' || v_rec.product_id::text;
        v_res_q := coalesce(v_res_q, 0);

        update public.products
           set reserved_quantity = greatest(0, reserved_quantity - v_res_q),
               stock             = greatest(0, stock - v_rec.qty),
               sold_count        = sold_count + v_rec.qty
         where id = v_rec.product_id;
      end if;
    end loop;

    update public.orders
       set status = 'delivered',
           reservation_released_at = coalesce(reservation_released_at, pg_catalog.now()),
           updated_at = pg_catalog.now()
     where id = p_order_id;

  -- Case E: shipped|delivered -> returned.
  elsif p_new_status = 'returned' then
    for v_rec in
      select product_id, sum(quantity)::int as qty
        from public.order_items
       where order_id = p_order_id and product_id is not null
       group by product_id
       order by product_id asc
    loop
      if v_order.status = 'shipped' then
        -- Never physically deducted yet; release reservation cleanly.
        select coalesce(quantity, 0) into v_res_q
          from public.inventory_movements
         where idempotency_key = 'res:' || p_order_id::text || ':' || v_rec.product_id::text;
        if coalesce(v_res_q, 0) > 0 then
          insert into public.inventory_movements (product_id, order_id, movement_type, quantity, idempotency_key, note)
          values (
            v_rec.product_id, p_order_id, 'release', v_res_q,
            'rel:' || p_order_id::text || ':' || v_rec.product_id::text,
            'Released on RTO/return before delivery'
          )
          on conflict (idempotency_key) do nothing;
          if found then
            update public.products
               set reserved_quantity = greatest(0, reserved_quantity - v_res_q)
             where id = v_rec.product_id;
          end if;
        end if;
      elsif v_order.status = 'delivered' then
        -- Post-delivery return: decrement sold_count; restore physical stock only if resalable.
        insert into public.inventory_movements (product_id, order_id, movement_type, quantity, idempotency_key, note)
        values (
          v_rec.product_id, p_order_id, 'return', v_rec.qty,
          'ret:' || p_order_id::text || ':' || v_rec.product_id::text,
          case when coalesce(p_restock, true) then 'Returned & restocked' else 'Returned (damaged/not restocked)' end
        )
        on conflict (idempotency_key) do nothing;
        if found then
          update public.products
             set stock      = case when coalesce(p_restock, true) then stock + v_rec.qty else stock end,
                 sold_count = greatest(0, sold_count - v_rec.qty)
           where id = v_rec.product_id;
        end if;
      end if;
    end loop;

    delete from public.discount_redemptions where order_id = p_order_id;
    update public.orders
       set status = 'returned',
           reservation_released_at = coalesce(reservation_released_at, pg_catalog.now()),
           updated_at = pg_catalog.now()
     where id = p_order_id;
  end if;

  insert into public.order_events (order_id, from_status, to_status, note, actor_id)
  values (
    p_order_id, v_order.status, p_new_status,
    coalesce(p_note, case when p_new_status = 'shipped' then 'Tracking ID: ' || pg_catalog.btrim(p_tracking_id) end),
    auth.uid()
  );

  return jsonb_build_object('ok', true, 'from', v_order.status, 'to', p_new_status);
end $$;
revoke all on function public.update_order_status(uuid, text, text, text, boolean) from public, anon, authenticated;
grant execute on function public.update_order_status(uuid, text, text, text, boolean) to authenticated;

-- ---------- 11. Admin RPC: verify_order_payment (decoupled from order status) ----------
create or replace function public.verify_order_payment(
  p_order_id   uuid,
  p_new_status text,
  p_note       text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_order public.orders%rowtype;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_new_status not in ('verified', 'rejected', 'refunded', 'pending_verification') then
    raise exception 'invalid_payment_status' using errcode = '22000';
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'order_missing' using errcode = '22000'; end if;

  update public.orders
     set payment_status = p_new_status,
         updated_at     = pg_catalog.now()
   where id = p_order_id;

  insert into public.order_events (order_id, from_status, to_status, note, actor_id)
  values (
    p_order_id, v_order.status, v_order.status,
    'Payment ' || v_order.payment_status || ' → ' || p_new_status
      || case when p_note is not null and pg_catalog.length(pg_catalog.btrim(p_note)) > 0
              then ' (' || pg_catalog.btrim(p_note) || ')' else '' end,
    auth.uid()
  );

  return jsonb_build_object('ok', true, 'payment_status', p_new_status);
end $$;
revoke all on function public.verify_order_payment(uuid, text, text) from public, anon, authenticated;
grant execute on function public.verify_order_payment(uuid, text, text) to authenticated;

-- ---------- 12. Fix update_order_charges NULL check ----------
create or replace function public.update_order_charges(
  p_order_id uuid, p_discount numeric, p_charge numeric
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_order public.orders%rowtype;
  v_disc  numeric(12,2);
  v_chg   numeric(12,2);
  v_total numeric(12,2);
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_discount is null or p_charge is null or p_discount < 0 or p_charge < 0 then
    raise exception 'invalid_amount' using errcode = '22000';
  end if;

  v_disc := p_discount;
  v_chg  := p_charge;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'order_missing' using errcode = '22000'; end if;
  if v_order.status not in ('pending','approved') then
    raise exception 'locked_status' using errcode = '22000';
  end if;

  v_total := greatest(0, v_order.subtotal + v_chg - v_disc);

  delete from public.discount_redemptions where order_id = p_order_id;

  update public.orders
     set discount_amount  = v_disc,
         charge_amount    = v_chg,
         total_amount     = v_total,
         discount_code_id = null,
         updated_at       = pg_catalog.now()
   where id = p_order_id;

  insert into public.order_events (order_id, from_status, to_status, note, actor_id)
  values (
    p_order_id, v_order.status, v_order.status,
    'Charges updated (discount=' || v_disc || ', charge=' || v_chg || ')',
    auth.uid()
  );

  return jsonb_build_object('total_amount', v_total);
end $$;
revoke all on function public.update_order_charges(uuid, numeric, numeric) from public, anon, authenticated;
grant execute on function public.update_order_charges(uuid, numeric, numeric) to authenticated;
