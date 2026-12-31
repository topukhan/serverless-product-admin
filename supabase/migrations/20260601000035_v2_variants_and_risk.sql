-- =====================================================================
-- 35 / Gate 6 (v2) — Product Variants & Customer Repeat-Cancel Risk
--   1. `public.product_variants` table with per-variant price, stock,
--      `reserved_quantity`, SKU, optional image, and strict RLS
--   2. Add `variant_id` + `variant_label` to `order_items` and
--      `variant_id` to `inventory_movements`
--   3. Upgrade atomic `place_order`, `create_admin_order`,
--      `update_order_pending`, `update_order_status`, and
--      `private.release_expired_reservations` to support both simple
--      products (variant_id IS NULL) and variant lines seamlessly
--   4. Add admin RPC `public.get_customer_risk_summary(p_phones text[])`
--      for deterministic repeat-cancel / return warning badges
-- =====================================================================

-- ---------- 1. Product Variants table ----------
create table if not exists public.product_variants (
  id                uuid primary key default gen_random_uuid(),
  product_id        uuid not null references public.products(id) on delete cascade,
  label             text not null check (pg_catalog.length(pg_catalog.btrim(label)) between 1 and 80),
  sku               text,
  price             numeric(12,2) check (price is null or price >= 0),
  discount_price    numeric(12,2) check (discount_price is null or discount_price >= 0),
  stock             integer not null default 0 check (stock >= 0),
  reserved_quantity integer not null default 0 check (reserved_quantity >= 0 and reserved_quantity <= stock),
  image_url         text,
  is_active         boolean not null default true,
  sort_order        integer not null default 0,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create index if not exists idx_product_variants_product
  on public.product_variants (product_id, sort_order asc, created_at asc);

create unique index if not exists ux_product_variants_product_label
  on public.product_variants (product_id, lower(btrim(label)));

alter table public.product_variants enable row level security;

drop policy if exists "product_variants: public read" on public.product_variants;
create policy "product_variants: public read"
  on public.product_variants for select
  using (
    (is_active = true and exists (
      select 1 from public.products p
       where p.id = product_variants.product_id and p.is_published = true
    ))
    or (select public.is_admin())
  );

drop policy if exists "product_variants: admin manage" on public.product_variants;
create policy "product_variants: admin manage"
  on public.product_variants for all
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

revoke all on table public.product_variants from public, anon, authenticated;
grant select on table public.product_variants to anon, authenticated;
grant insert, update, delete on table public.product_variants to authenticated;

-- Helper: effective price for a variant (falls back to parent product price).
create or replace function private.effective_variant_price(
  p public.products,
  v public.product_variants
)
returns numeric
language sql
immutable
set search_path = pg_catalog
as $$
  select case
    when v.id is null then
      case when p.discount_price is not null and p.discount_price < p.price
           then p.discount_price else p.price end
    else
      case
        when v.discount_price is not null and v.discount_price < coalesce(v.price, p.price)
          then v.discount_price
        when v.price is not null
          then v.price
        when p.discount_price is not null and p.discount_price < p.price
          then p.discount_price
        else p.price
      end
  end;
$$;
revoke all on function private.effective_variant_price(public.products, public.product_variants)
  from public, anon, authenticated;

-- ---------- 2. Extend order_items & inventory_movements for variants ----------
alter table public.order_items
  add column if not exists variant_id    uuid references public.product_variants(id) on delete set null,
  add column if not exists variant_label text;

create index if not exists idx_order_items_variant_id
  on public.order_items (variant_id) where variant_id is not null;

alter table public.inventory_movements
  add column if not exists variant_id uuid references public.product_variants(id) on delete set null;

create index if not exists idx_inventory_movements_variant
  on public.inventory_movements (variant_id) where variant_id is not null;

-- Update public tracking projection to include variant_label on items.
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
    'variant_id',    variant_id,
    'variant_label', variant_label,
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

-- ---------- 3. Variant-aware lazy reservation expiry ----------
create or replace function private.release_expired_reservations(p_product_ids uuid[] default null)
returns integer
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_ord   record;
  v_item  record;
  v_key   text;
  v_count integer := 0;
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
      select oi.product_id, oi.variant_id, sum(oi.quantity)::int as qty
        from public.order_items oi
       where oi.order_id = v_ord.id and oi.product_id is not null
       group by oi.product_id, oi.variant_id
       order by oi.product_id asc, oi.variant_id asc nulls first
    loop
      v_key := v_ord.id::text || ':' || v_item.product_id::text
               || case when v_item.variant_id is not null then ':' || v_item.variant_id::text else '' end;

      if exists (select 1 from public.inventory_movements where idempotency_key = 'res:' || v_key) then
        insert into public.inventory_movements (
          product_id, variant_id, order_id, movement_type, quantity, idempotency_key, note
        )
        values (
          v_item.product_id, v_item.variant_id, v_ord.id, 'release', v_item.qty,
          'rel:' || v_key, 'Reservation expired automatically'
        )
        on conflict (idempotency_key) do nothing;

        if found then
          if v_item.variant_id is not null then
            update public.product_variants
               set reserved_quantity = greatest(0, reserved_quantity - v_item.qty)
             where id = v_item.variant_id;
          else
            update public.products
               set reserved_quantity = greatest(0, reserved_quantity - v_item.qty)
             where id = v_item.product_id;
          end if;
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

-- ---------- 4. Variant-aware atomic place_order ----------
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
  v_var         public.product_variants%rowtype;
  v_prod        public.products%rowtype;
  v_eff_price   numeric(12,2);
  v_avail       integer;
  v_mkey        text;
begin
  -- 1. Idempotency replay protection.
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
    v_pay_status := 'pending_verification';
  else
    v_advance := 0; v_pay_sender := null; v_pay_trx := null; v_pay_status := 'unpaid';
  end if;

  if v_items is null or jsonb_typeof(v_items) <> 'array' or jsonb_array_length(v_items) = 0 then
    raise exception 'empty_cart' using errcode = '22000';
  end if;
  if jsonb_array_length(v_items) > 50 then
    raise exception 'too_many_items' using errcode = '22000';
  end if;

  -- 3. Settings & rate limits.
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

  -- 4. Aggregate duplicate (product_id, variant_id) pairs.
  create temp table if not exists _tmp_v2_order_lines (
    line_key      text primary key,
    product_id    uuid not null,
    variant_id    uuid,
    qty           integer not null,
    name          text,
    variant_label text,
    unit_price    numeric(12,2)
  ) on commit drop;
  truncate _tmp_v2_order_lines;

  begin
    insert into _tmp_v2_order_lines (line_key, product_id, variant_id, qty)
    select
      (el->>'product_id')::uuid::text || ':' || coalesce(nullif(el->>'variant_id', '')::uuid::text, 'base'),
      (el->>'product_id')::uuid,
      nullif(el->>'variant_id', '')::uuid,
      sum((el->>'qty')::integer)::integer
      from jsonb_array_elements(v_items) as el
     group by
       (el->>'product_id')::uuid,
       nullif(el->>'variant_id', '')::uuid;
  exception when others then
    raise exception 'invalid_items' using errcode = '22000';
  end;

  if exists (select 1 from _tmp_v2_order_lines where qty <= 0 or qty > 999) then
    raise exception 'invalid_qty' using errcode = '22000';
  end if;

  select array_agg(distinct product_id order by product_id asc) into v_prod_ids from _tmp_v2_order_lines;

  -- 5. Release expired reservations on these products first.
  perform private.release_expired_reservations(v_prod_ids);

  -- 6. Lock parent products in deterministic order, then variants in deterministic order.
  perform 1 from public.products p
   where p.id = any(v_prod_ids)
   order by p.id asc
   for update;

  perform 1 from public.product_variants v
   where v.id in (select variant_id from _tmp_v2_order_lines where variant_id is not null)
   order by v.id asc
   for update;

  -- 7. Validate every line (enforce variant selection if product has active variants).
  for v_rec in
    select * from _tmp_v2_order_lines order by product_id asc, variant_id asc nulls first
  loop
    select * into v_prod from public.products where id = v_rec.product_id and is_published = true;
    if not found then
      raise exception 'product_missing' using errcode = '22000';
    end if;

    if v_rec.variant_id is not null then
      select * into v_var
        from public.product_variants
       where id = v_rec.variant_id and product_id = v_rec.product_id and is_active = true;
      if not found then
        raise exception 'variant_missing' using errcode = '22000';
      end if;
      v_avail := v_var.stock - v_var.reserved_quantity;
      if v_avail < v_rec.qty then
        raise exception 'insufficient_stock:% (%)', v_prod.name, v_var.label using errcode = '22000';
      end if;
      v_eff_price := private.effective_variant_price(v_prod, v_var);
      update _tmp_v2_order_lines
         set name = v_prod.name, variant_label = v_var.label, unit_price = v_eff_price
       where line_key = v_rec.line_key;
    else
      if exists (select 1 from public.product_variants where product_id = v_rec.product_id and is_active = true) then
        raise exception 'variant_required:%', v_prod.name using errcode = '22000';
      end if;
      v_avail := v_prod.stock - v_prod.reserved_quantity;
      if v_avail < v_rec.qty then
        raise exception 'insufficient_stock:%', v_prod.name using errcode = '22000';
      end if;
      v_eff_price := private.effective_product_price(v_prod);
      update _tmp_v2_order_lines
         set name = v_prod.name, variant_label = null, unit_price = v_eff_price
       where line_key = v_rec.line_key;
    end if;

    v_subtotal := v_subtotal + (v_eff_price * v_rec.qty);
  end loop;

  -- 8. Discount code resolution.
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

  -- 9. Insert order.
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

  -- 10. Insert items + atomic reservations.
  insert into public.order_items (
    order_id, product_id, variant_id, variant_label, product_name, product_price, quantity, line_total
  )
  select v_order_id, product_id, variant_id, variant_label, name, unit_price, qty, unit_price * qty
    from _tmp_v2_order_lines
   order by product_id asc, variant_id asc nulls first;

  for v_rec in select * from _tmp_v2_order_lines order by product_id asc, variant_id asc nulls first
  loop
    v_mkey := v_order_id::text || ':' || v_rec.product_id::text
              || case when v_rec.variant_id is not null then ':' || v_rec.variant_id::text else '' end;

    if v_rec.variant_id is not null then
      update public.product_variants
         set reserved_quantity = reserved_quantity + v_rec.qty
       where id = v_rec.variant_id;
    else
      update public.products
         set reserved_quantity = reserved_quantity + v_rec.qty
       where id = v_rec.product_id;
    end if;

    insert into public.inventory_movements (
      product_id, variant_id, order_id, movement_type, quantity, idempotency_key, note
    ) values (
      v_rec.product_id, v_rec.variant_id, v_order_id, 'reservation', v_rec.qty,
      'res:' || v_mkey, 'Reserved on checkout'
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

-- ---------- 5. Variant-aware update_order_status ----------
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
  v_mkey  text;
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

  -- Lock parent products + variants in deterministic order.
  perform 1 from public.products p
   where p.id in (select product_id from public.order_items where order_id = p_order_id and product_id is not null)
   order by p.id asc
   for update;

  perform 1 from public.product_variants v
   where v.id in (select variant_id from public.order_items where order_id = p_order_id and variant_id is not null)
   order by v.id asc
   for update;

  -- Case A: pending -> approved
  if v_order.status = 'pending' and p_new_status = 'approved' then
    for v_rec in
      select product_id, variant_id, sum(quantity)::int as qty
        from public.order_items
       where order_id = p_order_id and product_id is not null
       group by product_id, variant_id
       order by product_id asc, variant_id asc nulls first
    loop
      v_mkey := p_order_id::text || ':' || v_rec.product_id::text
                || case when v_rec.variant_id is not null then ':' || v_rec.variant_id::text else '' end;

      if not exists (select 1 from public.inventory_movements where idempotency_key = 'res:' || v_mkey) then
        if v_rec.variant_id is not null then
          if (select stock - reserved_quantity from public.product_variants where id = v_rec.variant_id) < v_rec.qty then
            raise exception 'insufficient_stock' using errcode = '22000';
          end if;
          update public.product_variants set reserved_quantity = reserved_quantity + v_rec.qty where id = v_rec.variant_id;
        else
          if (select stock - reserved_quantity from public.products where id = v_rec.product_id) < v_rec.qty then
            raise exception 'insufficient_stock' using errcode = '22000';
          end if;
          update public.products set reserved_quantity = reserved_quantity + v_rec.qty where id = v_rec.product_id;
        end if;
        insert into public.inventory_movements (
          product_id, variant_id, order_id, movement_type, quantity, idempotency_key, note
        ) values (
          v_rec.product_id, v_rec.variant_id, p_order_id, 'reservation', v_rec.qty,
          'res:' || v_mkey, 'Reserved on approval'
        );
      end if;
    end loop;

    update public.orders
       set status = 'approved', reservation_expires_at = null, updated_at = pg_catalog.now()
     where id = p_order_id;

  -- Case B: pending|approved -> cancelled|expired
  elsif p_new_status in ('cancelled', 'expired') then
    if v_order.reservation_released_at is null then
      for v_rec in
        select product_id, variant_id, sum(quantity)::int as qty
          from public.order_items
         where order_id = p_order_id and product_id is not null
         group by product_id, variant_id
         order by product_id asc, variant_id asc nulls first
      loop
        v_mkey := p_order_id::text || ':' || v_rec.product_id::text
                  || case when v_rec.variant_id is not null then ':' || v_rec.variant_id::text else '' end;
        select quantity into v_res_q from public.inventory_movements where idempotency_key = 'res:' || v_mkey;
        if found then
          insert into public.inventory_movements (
            product_id, variant_id, order_id, movement_type, quantity, idempotency_key, note
          ) values (
            v_rec.product_id, v_rec.variant_id, p_order_id, 'release', v_res_q,
            'rel:' || v_mkey, 'Released on ' || p_new_status
          ) on conflict (idempotency_key) do nothing;
          if found then
            if v_rec.variant_id is not null then
              update public.product_variants set reserved_quantity = greatest(0, reserved_quantity - v_res_q) where id = v_rec.variant_id;
            else
              update public.products set reserved_quantity = greatest(0, reserved_quantity - v_res_q) where id = v_rec.product_id;
            end if;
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

  -- Case C: approved -> shipped
  elsif p_new_status = 'shipped' then
    if p_tracking_id is null or pg_catalog.length(pg_catalog.btrim(p_tracking_id)) = 0 then
      raise exception 'tracking_required' using errcode = '22000';
    end if;
    update public.orders
       set status = 'shipped', tracking_id = pg_catalog.btrim(p_tracking_id), updated_at = pg_catalog.now()
     where id = p_order_id;

  -- Case D: shipped -> delivered
  elsif v_order.status = 'shipped' and p_new_status = 'delivered' then
    for v_rec in
      select product_id, variant_id, sum(quantity)::int as qty
        from public.order_items
       where order_id = p_order_id and product_id is not null
       group by product_id, variant_id
       order by product_id asc, variant_id asc nulls first
    loop
      v_mkey := p_order_id::text || ':' || v_rec.product_id::text
                || case when v_rec.variant_id is not null then ':' || v_rec.variant_id::text else '' end;

      insert into public.inventory_movements (
        product_id, variant_id, order_id, movement_type, quantity, idempotency_key, note
      ) values (
        v_rec.product_id, v_rec.variant_id, p_order_id, 'sale', v_rec.qty,
        'sale:' || v_mkey, 'Delivered sale depletion'
      ) on conflict (idempotency_key) do nothing;

      if found then
        select coalesce(quantity, 0) into v_res_q from public.inventory_movements where idempotency_key = 'res:' || v_mkey;
        v_res_q := coalesce(v_res_q, 0);

        if v_rec.variant_id is not null then
          update public.product_variants
             set reserved_quantity = greatest(0, reserved_quantity - v_res_q),
                 stock             = greatest(0, stock - v_rec.qty)
           where id = v_rec.variant_id;
          update public.products
             set sold_count = sold_count + v_rec.qty
           where id = v_rec.product_id;
        else
          update public.products
             set reserved_quantity = greatest(0, reserved_quantity - v_res_q),
                 stock             = greatest(0, stock - v_rec.qty),
                 sold_count        = sold_count + v_rec.qty
           where id = v_rec.product_id;
        end if;
      end if;
    end loop;

    update public.orders
       set status = 'delivered',
           reservation_released_at = coalesce(reservation_released_at, pg_catalog.now()),
           updated_at = pg_catalog.now()
     where id = p_order_id;

  -- Case E: shipped|delivered -> returned
  elsif p_new_status = 'returned' then
    for v_rec in
      select product_id, variant_id, sum(quantity)::int as qty
        from public.order_items
       where order_id = p_order_id and product_id is not null
       group by product_id, variant_id
       order by product_id asc, variant_id asc nulls first
    loop
      v_mkey := p_order_id::text || ':' || v_rec.product_id::text
                || case when v_rec.variant_id is not null then ':' || v_rec.variant_id::text else '' end;

      if v_order.status = 'shipped' then
        select coalesce(quantity, 0) into v_res_q from public.inventory_movements where idempotency_key = 'res:' || v_mkey;
        if coalesce(v_res_q, 0) > 0 then
          insert into public.inventory_movements (
            product_id, variant_id, order_id, movement_type, quantity, idempotency_key, note
          ) values (
            v_rec.product_id, v_rec.variant_id, p_order_id, 'release', v_res_q,
            'rel:' || v_mkey, 'Released on RTO/return before delivery'
          ) on conflict (idempotency_key) do nothing;
          if found then
            if v_rec.variant_id is not null then
              update public.product_variants set reserved_quantity = greatest(0, reserved_quantity - v_res_q) where id = v_rec.variant_id;
            else
              update public.products set reserved_quantity = greatest(0, reserved_quantity - v_res_q) where id = v_rec.product_id;
            end if;
          end if;
        end if;
      elsif v_order.status = 'delivered' then
        insert into public.inventory_movements (
          product_id, variant_id, order_id, movement_type, quantity, idempotency_key, note
        ) values (
          v_rec.product_id, v_rec.variant_id, p_order_id, 'return', v_rec.qty,
          'ret:' || v_mkey,
          case when coalesce(p_restock, true) then 'Returned & restocked' else 'Returned (damaged/not restocked)' end
        ) on conflict (idempotency_key) do nothing;
        if found then
          if v_rec.variant_id is not null then
            update public.product_variants
               set stock = case when coalesce(p_restock, true) then stock + v_rec.qty else stock end
             where id = v_rec.variant_id;
            update public.products
               set sold_count = greatest(0, sold_count - v_rec.qty)
             where id = v_rec.product_id;
          else
            update public.products
               set stock      = case when coalesce(p_restock, true) then stock + v_rec.qty else stock end,
                   sold_count = greatest(0, sold_count - v_rec.qty)
             where id = v_rec.product_id;
          end if;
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

-- ---------- 6. Deterministic Customer Repeat-Cancel / Return Risk RPC ----------
create or replace function public.get_customer_risk_summary(p_phones text[])
returns jsonb
language plpgsql
security definer
stable
set search_path = public, private, pg_catalog
as $$
declare
  v_norm text[];
  v_res  jsonb;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_phones is null or pg_catalog.array_length(p_phones, 1) is null then
    return '{}'::jsonb;
  end if;

  select array_agg(distinct private.normalise_phone(ph))
    into v_norm
    from unnest(p_phones[1:100]) as ph
   where private.normalise_phone(ph) is not null;

  if v_norm is null then return '{}'::jsonb; end if;

  select coalesce(jsonb_object_agg(norm_phone, jsonb_build_object(
    'total',      total_cnt,
    'delivered',  delivered_cnt,
    'cancelled',  cancelled_cnt,
    'returned',   returned_cnt,
    'expired',    expired_cnt,
    'risk_level', case
      when (cancelled_cnt + returned_cnt) >= 2 and delivered_cnt = 0 then 'high'
      when (cancelled_cnt + returned_cnt) >= 3 and (cancelled_cnt + returned_cnt) > delivered_cnt then 'high'
      when (cancelled_cnt + returned_cnt) >= 1 and (cancelled_cnt + returned_cnt) >= delivered_cnt then 'caution'
      when delivered_cnt >= 2 then 'trusted'
      else 'normal'
    end
  )), '{}'::jsonb)
  into v_res
  from (
    select
      private.normalise_phone(o.customer_phone) as norm_phone,
      count(*)::int as total_cnt,
      count(*) filter (where o.status = 'delivered')::int as delivered_cnt,
      count(*) filter (where o.status = 'cancelled')::int as cancelled_cnt,
      count(*) filter (where o.status = 'returned')::int  as returned_cnt,
      count(*) filter (where o.status = 'expired')::int   as expired_cnt
      from public.orders o
     where private.normalise_phone(o.customer_phone) = any(v_norm)
     group by 1
  ) stats;

  return v_res;
end $$;
revoke all on function public.get_customer_risk_summary(text[]) from public, anon, authenticated;
grant execute on function public.get_customer_risk_summary(text[]) to authenticated;
