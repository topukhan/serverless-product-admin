-- =====================================================================
-- 20 / Discount codes (promo codes)
--   Adds:
--     - discount_codes table        : code definitions (admin CRUD)
--     - discount_redemptions table  : per-order redemption record
--     - orders.discount_code_id     : FK to applied code (nullable)
--   Helpers:
--     - _resolve_discount_code(code, subtotal, customer_id, allow_inactive)
--         Validates a code against subtotal/customer/usage limits and
--         returns (code_id, discount_amount). Raises on failure.
--     - _record_discount_redemption(order_id, code_id, amount, customer_id)
--         Locks code row, enforces total + per-customer limits, inserts
--         a redemption row, and is idempotent across order edits.
--   Public RPC:
--     - validate_discount_code(code, subtotal, customer_token)
--         Non-mutating preview for the checkout UI.
--   Order RPCs are re-created to accept payload.discount_code:
--     - place_order, create_admin_order, update_order_pending,
--       update_order_charges
-- =====================================================================

-- ---------- discount_codes ----------
create table if not exists public.discount_codes (
  id                  uuid primary key default gen_random_uuid(),
  code                text not null,
  type                text not null check (type in ('percent','fixed')),
  value               numeric(12,2) not null check (value > 0),
  min_subtotal        numeric(12,2) not null default 0 check (min_subtotal >= 0),
  usage_limit         integer check (usage_limit is null or usage_limit > 0),
  per_customer_limit  integer check (per_customer_limit is null or per_customer_limit > 0),
  valid_from          timestamptz,
  valid_until         timestamptz,
  active              boolean not null default true,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint discount_codes_percent_range check (type <> 'percent' or value <= 100),
  constraint discount_codes_window check (valid_until is null or valid_from is null or valid_until > valid_from)
);
create unique index if not exists ux_discount_codes_code on public.discount_codes (lower(code));
create index if not exists idx_discount_codes_active on public.discount_codes (active) where active;

-- ---------- discount_redemptions ----------
create table if not exists public.discount_redemptions (
  id              uuid primary key default gen_random_uuid(),
  code_id         uuid not null references public.discount_codes(id) on delete cascade,
  order_id        uuid not null references public.orders(id) on delete cascade,
  customer_id     uuid references public.customer_accounts(id) on delete set null,
  discount_amount numeric(12,2) not null check (discount_amount >= 0),
  created_at      timestamptz not null default now(),
  unique (order_id)
);
create index if not exists idx_discount_redemptions_code     on public.discount_redemptions (code_id);
create index if not exists idx_discount_redemptions_customer on public.discount_redemptions (customer_id) where customer_id is not null;

-- ---------- orders.discount_code_id ----------
alter table public.orders
  add column if not exists discount_code_id uuid references public.discount_codes(id) on delete set null;
create index if not exists idx_orders_discount_code on public.orders (discount_code_id) where discount_code_id is not null;

-- ---------- RLS ----------
alter table public.discount_codes        enable row level security;
alter table public.discount_redemptions  enable row level security;

do $$
declare r record;
begin
  for r in
    select tablename, policyname from pg_policies
    where schemaname = 'public'
      and tablename in ('discount_codes','discount_redemptions')
  loop
    execute format('drop policy if exists %I on public.%I', r.policyname, r.tablename);
  end loop;
end $$;

create policy "discount_codes: admin all"
  on public.discount_codes for all
  using (public.is_admin()) with check (public.is_admin());

create policy "discount_redemptions: admin read"
  on public.discount_redemptions for select
  using (public.is_admin());

grant select, insert, update, delete on public.discount_codes       to authenticated;
grant select                          on public.discount_redemptions to authenticated;

-- =====================================================================
-- Helper: _resolve_discount_code
--   Returns (code_id, discount_amount) for a valid code, or raises.
--   p_allow_inactive lets admin paths apply expired/inactive codes
--   intentionally (with an explicit override flag in the caller).
-- =====================================================================
create or replace function public._resolve_discount_code(
  p_code            text,
  p_subtotal        numeric,
  p_customer_id     uuid,
  p_allow_inactive  boolean default false
) returns table (code_id uuid, discount_amount numeric)
language plpgsql
security definer
stable
set search_path = public
as $$
declare
  v_code public.discount_codes%rowtype;
  v_amt  numeric(12,2);
begin
  if p_code is null or length(trim(p_code)) = 0 then
    raise exception 'discount_invalid' using errcode = '22000';
  end if;

  select * into v_code from public.discount_codes
   where lower(code) = lower(trim(p_code));
  if not found then raise exception 'discount_invalid' using errcode = '22000'; end if;

  if not p_allow_inactive then
    if not v_code.active then raise exception 'discount_invalid' using errcode = '22000'; end if;
    if v_code.valid_from  is not null and now() < v_code.valid_from  then
      raise exception 'discount_invalid' using errcode = '22000';
    end if;
    if v_code.valid_until is not null and now() > v_code.valid_until then
      raise exception 'discount_invalid' using errcode = '22000';
    end if;
    if p_subtotal < v_code.min_subtotal then
      raise exception 'discount_min_subtotal:%', v_code.min_subtotal using errcode = '22000';
    end if;
  end if;

  v_amt := case when v_code.type = 'percent'
                then round(p_subtotal * v_code.value / 100.0, 2)
                else v_code.value end;
  v_amt := least(v_amt, p_subtotal);

  return query select v_code.id, v_amt;
end $$;
grant execute on function public._resolve_discount_code(text, numeric, uuid, boolean) to authenticated;

-- =====================================================================
-- Helper: _record_discount_redemption
--   Called from order-creation/edit RPCs after the order row exists.
--   Locks the code row, enforces total/per-customer usage limits,
--   removes any prior redemption for this order (edit case), and
--   inserts a fresh row. Caller passes p_allow_inactive when admins
--   intentionally override limits.
-- =====================================================================
create or replace function public._record_discount_redemption(
  p_order_id        uuid,
  p_code_id         uuid,
  p_discount_amount numeric,
  p_customer_id     uuid,
  p_allow_inactive  boolean default false
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code         public.discount_codes%rowtype;
  v_total_uses   integer;
  v_cust_uses    integer;
begin
  select * into v_code from public.discount_codes where id = p_code_id for update;
  if not found then raise exception 'discount_invalid' using errcode = '22000'; end if;

  -- Drop any previous redemption for this order so edits replace cleanly.
  delete from public.discount_redemptions where order_id = p_order_id;

  if not p_allow_inactive then
    if v_code.usage_limit is not null then
      select count(*) into v_total_uses from public.discount_redemptions where code_id = v_code.id;
      if v_total_uses >= v_code.usage_limit then
        raise exception 'discount_exhausted' using errcode = '22000';
      end if;
    end if;
    if v_code.per_customer_limit is not null and p_customer_id is not null then
      select count(*) into v_cust_uses from public.discount_redemptions
        where code_id = v_code.id and customer_id = p_customer_id;
      if v_cust_uses >= v_code.per_customer_limit then
        raise exception 'discount_customer_limit' using errcode = '22000';
      end if;
    end if;
  end if;

  insert into public.discount_redemptions (code_id, order_id, customer_id, discount_amount)
    values (p_code_id, p_order_id, p_customer_id, p_discount_amount);
end $$;
grant execute on function public._record_discount_redemption(uuid, uuid, numeric, uuid, boolean) to authenticated;

-- =====================================================================
-- RPC: validate_discount_code — non-mutating preview for the UI
-- =====================================================================
create or replace function public.validate_discount_code(
  p_code           text,
  p_subtotal       numeric,
  p_customer_token uuid default null
) returns jsonb
language plpgsql
security definer
stable
set search_path = public
as $$
declare
  v_cust_id uuid := public._resolve_customer_token(p_customer_token);
  v_id      uuid;
  v_amount  numeric(12,2);
begin
  begin
    select code_id, discount_amount into v_id, v_amount
      from public._resolve_discount_code(p_code, p_subtotal, v_cust_id, false);
  exception when others then
    return jsonb_build_object('valid', false, 'reason', sqlerrm);
  end;
  return jsonb_build_object(
    'valid', true,
    'code_id', v_id,
    'discount_amount', v_amount
  );
end $$;
grant execute on function public.validate_discount_code(text, numeric, uuid) to anon, authenticated;

-- =====================================================================
-- RPC: place_order (re-created — adds payload.discount_code support)
-- =====================================================================
create or replace function public.place_order(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  rate_count   integer;
  rate_minutes integer;
  inside_fee   numeric(12,2);
  outside_fee  numeric(12,2);
  recent_count integer;
  v_subtotal   numeric(12,2) := 0;
  v_total      numeric(12,2);
  v_charge     numeric(12,2);
  v_zone       text := lower(coalesce(payload->>'delivery_zone',''));
  v_phone      text := trim(coalesce(payload->>'customer_phone',''));
  v_name       text := trim(coalesce(payload->>'customer_name',''));
  v_address    text := trim(coalesce(payload->>'customer_address',''));
  v_note       text := nullif(trim(coalesce(payload->>'customer_note','')), '');
  v_items      jsonb := payload->'items';
  v_token      uuid  := nullif(payload->>'customer_token','')::uuid;
  v_code_str   text  := nullif(trim(coalesce(payload->>'discount_code','')), '');
  v_order_id   uuid  := gen_random_uuid();
  v_number     text  := next_order_number();
  v_cust_id    uuid  := public._resolve_customer_token(v_token);
  v_code_id    uuid;
  v_discount   numeric(12,2) := 0;
  item         jsonb;
  v_product    public.products%rowtype;
  v_qty        integer;
  v_line       numeric(12,2);
begin
  if length(v_name) < 2 then    raise exception 'invalid_name'    using errcode = '22000'; end if;
  if length(v_phone) < 7 then   raise exception 'invalid_phone'   using errcode = '22000'; end if;
  if length(v_address) < 5 then raise exception 'invalid_address' using errcode = '22000'; end if;
  if v_zone not in ('inside_dhaka','outside_dhaka') then
    raise exception 'invalid_zone' using errcode = '22000';
  end if;
  if v_items is null or jsonb_typeof(v_items) <> 'array' or jsonb_array_length(v_items) = 0 then
    raise exception 'empty_cart' using errcode = '22000';
  end if;

  select order_rate_limit_count, order_rate_limit_minutes,
         delivery_charge_inside_dhaka, delivery_charge_outside_dhaka
    into rate_count, rate_minutes, inside_fee, outside_fee
    from public.settings where id = 1;

  v_charge := case when v_zone = 'inside_dhaka' then inside_fee else outside_fee end;

  select count(*) into recent_count
    from public.orders
   where customer_phone = v_phone
     and placed_at > now() - make_interval(mins => rate_minutes);
  if recent_count >= rate_count then
    raise exception 'rate_limit' using errcode = '22000';
  end if;

  for item in select * from jsonb_array_elements(v_items)
  loop
    v_qty := coalesce((item->>'qty')::integer, 0);
    if v_qty <= 0 then raise exception 'invalid_qty' using errcode = '22000'; end if;
    select * into v_product from public.products
      where id = (item->>'product_id')::uuid for update;
    if not found then raise exception 'product_missing' using errcode = '22000'; end if;
    if v_product.stock < v_qty then
      raise exception 'insufficient_stock:%', v_product.name using errcode = '22000';
    end if;
    v_line := v_product.price * v_qty;
    v_subtotal := v_subtotal + v_line;
  end loop;

  if v_code_str is not null then
    select code_id, discount_amount into v_code_id, v_discount
      from public._resolve_discount_code(v_code_str, v_subtotal, v_cust_id, false);
  end if;

  v_total := greatest(0, v_subtotal + coalesce(v_charge, 0) - v_discount);

  insert into public.orders (
    id, order_number, status, customer_id, customer_name, customer_phone, customer_address,
    customer_note, delivery_zone, subtotal, discount_amount, charge_amount, total_amount,
    discount_code_id
  ) values (
    v_order_id, v_number, 'pending', v_cust_id, v_name, v_phone, v_address,
    v_note, v_zone, v_subtotal, v_discount, coalesce(v_charge, 0), v_total,
    v_code_id
  );

  for item in select * from jsonb_array_elements(v_items)
  loop
    v_qty := (item->>'qty')::integer;
    select * into v_product from public.products where id = (item->>'product_id')::uuid;
    insert into public.order_items (
      order_id, product_id, product_name, product_price, quantity, line_total
    ) values (
      v_order_id, v_product.id, v_product.name, v_product.price,
      v_qty, v_product.price * v_qty
    );
  end loop;

  if v_code_id is not null then
    perform public._record_discount_redemption(v_order_id, v_code_id, v_discount, v_cust_id, false);
  end if;

  insert into public.order_events (order_id, from_status, to_status, note)
    values (v_order_id, null, 'pending', 'Order placed');

  return jsonb_build_object(
    'order_number', v_number,
    'order_id', v_order_id,
    'subtotal', v_subtotal,
    'discount_amount', v_discount,
    'charge_amount', coalesce(v_charge, 0),
    'total_amount', v_total,
    'delivery_zone', v_zone
  );
end $$;
grant execute on function public.place_order(jsonb) to anon, authenticated;

-- =====================================================================
-- RPC: create_admin_order (re-created — adds discount_code + override)
--   payload.discount_code   : optional
--   payload.discount_override: boolean — admin bypass for inactive/expired
--   payload.discount_amount  : still respected if no code provided (manual)
-- =====================================================================
create or replace function public.create_admin_order(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_subtotal numeric(12,2) := 0;
  v_discount numeric(12,2) := greatest(0, coalesce((payload->>'discount_amount')::numeric, 0));
  v_charge   numeric(12,2) := greatest(0, coalesce((payload->>'charge_amount')::numeric, 0));
  v_total    numeric(12,2);
  v_zone     text := nullif(lower(coalesce(payload->>'delivery_zone','')), '');
  v_phone    text := trim(coalesce(payload->>'customer_phone',''));
  v_name     text := trim(coalesce(payload->>'customer_name',''));
  v_address  text := trim(coalesce(payload->>'customer_address',''));
  v_note     text := nullif(trim(coalesce(payload->>'customer_note','')), '');
  v_admin    text := nullif(trim(coalesce(payload->>'admin_note','')), '');
  v_items    jsonb := payload->'items';
  v_code_str text  := nullif(trim(coalesce(payload->>'discount_code','')), '');
  v_override boolean := coalesce((payload->>'discount_override')::boolean, false);
  v_code_id  uuid;
  v_order_id uuid := gen_random_uuid();
  v_number   text := next_order_number();
  item       jsonb;
  v_product  public.products%rowtype;
  v_qty      integer;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;

  if length(v_name) < 2 then    raise exception 'invalid_name'    using errcode = '22000'; end if;
  if length(v_phone) < 7 then   raise exception 'invalid_phone'   using errcode = '22000'; end if;
  if length(v_address) < 5 then raise exception 'invalid_address' using errcode = '22000'; end if;
  if v_zone is not null and v_zone not in ('inside_dhaka','outside_dhaka') then
    raise exception 'invalid_zone' using errcode = '22000';
  end if;
  if v_items is null or jsonb_typeof(v_items) <> 'array' or jsonb_array_length(v_items) = 0 then
    raise exception 'empty_cart' using errcode = '22000';
  end if;

  for item in select * from jsonb_array_elements(v_items)
  loop
    v_qty := coalesce((item->>'qty')::integer, 0);
    if v_qty <= 0 then raise exception 'invalid_qty' using errcode = '22000'; end if;
    select * into v_product from public.products where id = (item->>'product_id')::uuid;
    if not found then raise exception 'product_missing' using errcode = '22000'; end if;
    v_subtotal := v_subtotal + (v_product.price * v_qty);
  end loop;

  if v_code_str is not null then
    select code_id, discount_amount into v_code_id, v_discount
      from public._resolve_discount_code(v_code_str, v_subtotal, null, v_override);
  end if;

  v_total := greatest(0, v_subtotal + v_charge - v_discount);

  insert into public.orders (
    id, order_number, status, source,
    customer_name, customer_phone, customer_address, customer_note,
    admin_note, delivery_zone,
    subtotal, discount_amount, charge_amount, total_amount,
    discount_code_id, viewed_at
  ) values (
    v_order_id, v_number, 'pending', 'admin',
    v_name, v_phone, v_address, v_note,
    v_admin, v_zone,
    v_subtotal, v_discount, v_charge, v_total,
    v_code_id, now()
  );

  for item in select * from jsonb_array_elements(v_items)
  loop
    v_qty := (item->>'qty')::integer;
    select * into v_product from public.products where id = (item->>'product_id')::uuid;
    insert into public.order_items (
      order_id, product_id, product_name, product_price, quantity, line_total
    ) values (
      v_order_id, v_product.id, v_product.name, v_product.price,
      v_qty, v_product.price * v_qty
    );
  end loop;

  if v_code_id is not null then
    perform public._record_discount_redemption(v_order_id, v_code_id, v_discount, null, v_override);
  end if;

  insert into public.order_events (order_id, from_status, to_status, note, actor_id)
    values (v_order_id, null, 'pending', 'Order created by admin', auth.uid());

  return jsonb_build_object(
    'order_id', v_order_id,
    'order_number', v_number,
    'total_amount', v_total
  );
end $$;
grant execute on function public.create_admin_order(jsonb) to authenticated;

-- =====================================================================
-- RPC: update_order_pending (re-created — adds discount_code + override)
-- =====================================================================
create or replace function public.update_order_pending(
  p_order_id uuid, payload jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_curr     text;
  v_cust_id  uuid;
  v_subtotal numeric(12,2) := 0;
  v_discount numeric(12,2) := greatest(0, coalesce((payload->>'discount_amount')::numeric, 0));
  v_charge   numeric(12,2) := greatest(0, coalesce((payload->>'charge_amount')::numeric, 0));
  v_total    numeric(12,2);
  v_zone     text := nullif(lower(coalesce(payload->>'delivery_zone','')), '');
  v_phone    text := trim(coalesce(payload->>'customer_phone',''));
  v_name     text := trim(coalesce(payload->>'customer_name',''));
  v_address  text := trim(coalesce(payload->>'customer_address',''));
  v_note     text := nullif(trim(coalesce(payload->>'customer_note','')), '');
  v_admin    text := nullif(trim(coalesce(payload->>'admin_note','')), '');
  v_items    jsonb := payload->'items';
  v_code_str text  := nullif(trim(coalesce(payload->>'discount_code','')), '');
  v_override boolean := coalesce((payload->>'discount_override')::boolean, false);
  v_code_id  uuid;
  item       jsonb;
  v_product  public.products%rowtype;
  v_qty      integer;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;

  select status, customer_id into v_curr, v_cust_id
    from public.orders where id = p_order_id for update;
  if not found then raise exception 'order_missing' using errcode = '22000'; end if;
  if v_curr <> 'pending' then raise exception 'locked_status' using errcode = '22000'; end if;

  if length(v_name) < 2 then    raise exception 'invalid_name'    using errcode = '22000'; end if;
  if length(v_phone) < 7 then   raise exception 'invalid_phone'   using errcode = '22000'; end if;
  if length(v_address) < 5 then raise exception 'invalid_address' using errcode = '22000'; end if;
  if v_zone is not null and v_zone not in ('inside_dhaka','outside_dhaka') then
    raise exception 'invalid_zone' using errcode = '22000';
  end if;
  if v_items is null or jsonb_typeof(v_items) <> 'array' or jsonb_array_length(v_items) = 0 then
    raise exception 'empty_cart' using errcode = '22000';
  end if;

  for item in select * from jsonb_array_elements(v_items)
  loop
    v_qty := coalesce((item->>'qty')::integer, 0);
    if v_qty <= 0 then raise exception 'invalid_qty' using errcode = '22000'; end if;
    select * into v_product from public.products where id = (item->>'product_id')::uuid;
    if not found then raise exception 'product_missing' using errcode = '22000'; end if;
    v_subtotal := v_subtotal + (v_product.price * v_qty);
  end loop;

  if v_code_str is not null then
    select code_id, discount_amount into v_code_id, v_discount
      from public._resolve_discount_code(v_code_str, v_subtotal, v_cust_id, v_override);
  else
    -- Code cleared by admin: drop any prior redemption for this order.
    delete from public.discount_redemptions where order_id = p_order_id;
  end if;

  v_total := greatest(0, v_subtotal + v_charge - v_discount);

  delete from public.order_items where order_id = p_order_id;
  for item in select * from jsonb_array_elements(v_items)
  loop
    v_qty := (item->>'qty')::integer;
    select * into v_product from public.products where id = (item->>'product_id')::uuid;
    insert into public.order_items (
      order_id, product_id, product_name, product_price, quantity, line_total
    ) values (
      p_order_id, v_product.id, v_product.name, v_product.price,
      v_qty, v_product.price * v_qty
    );
  end loop;

  update public.orders
     set customer_name    = v_name,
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
         updated_at       = now()
   where id = p_order_id;

  if v_code_id is not null then
    perform public._record_discount_redemption(p_order_id, v_code_id, v_discount, v_cust_id, v_override);
  end if;

  insert into public.order_events (order_id, from_status, to_status, note, actor_id)
    values (p_order_id, v_curr, v_curr, 'Order edited', auth.uid());

  return jsonb_build_object('ok', true, 'total_amount', v_total);
end $$;
grant execute on function public.update_order_pending(uuid, jsonb) to authenticated;

-- =====================================================================
-- RPC: update_order_charges (re-created — admin manual discount tweak,
--   clears any attached code so manual amount is unambiguous)
-- =====================================================================
create or replace function public.update_order_charges(
  p_order_id uuid, p_discount numeric, p_charge numeric
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders%rowtype;
  v_total numeric(12,2);
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'order_missing' using errcode = '22000'; end if;
  if v_order.status not in ('pending','approved') then
    raise exception 'locked_status' using errcode = '22000';
  end if;
  if p_discount < 0 or p_charge < 0 then
    raise exception 'invalid_amount' using errcode = '22000';
  end if;

  v_total := greatest(0, v_order.subtotal + coalesce(p_charge, 0) - coalesce(p_discount, 0));

  delete from public.discount_redemptions where order_id = p_order_id;

  update public.orders
     set discount_amount  = p_discount,
         charge_amount    = p_charge,
         total_amount     = v_total,
         discount_code_id = null,
         updated_at       = now()
   where id = p_order_id;

  insert into public.order_events (order_id, from_status, to_status, note, actor_id)
    values (p_order_id, v_order.status, v_order.status,
            'Charges updated (discount=' || p_discount || ', charge=' || p_charge || ')',
            auth.uid());

  return jsonb_build_object('total_amount', v_total);
end $$;
grant execute on function public.update_order_charges(uuid, numeric, numeric) to authenticated;

-- =====================================================================
-- Re-create notify_new_order — append discount line + code when present
-- =====================================================================
create or replace function public.notify_new_order()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_cfg    public.notification_config%rowtype;
  v_subject text;
  v_body    text;
  v_link    text;
  v_code    text;
begin
  select * into v_cfg from public.notification_config where id = 1;
  if not coalesce(v_cfg.enabled, false) or not coalesce(v_cfg.notify_on_order, false) then
    return new;
  end if;

  v_subject := '🛒 New order ' || coalesce(new.order_number, '?');

  v_link := case
    when v_cfg.site_url is not null and length(trim(v_cfg.site_url)) > 0
    then trim(trailing '/' from v_cfg.site_url) || '/#/admin/orders/' || new.id::text
    else null
  end;

  if new.discount_code_id is not null then
    select code into v_code from public.discount_codes where id = new.discount_code_id;
  end if;

  v_body :=
    'Order: '    || coalesce(new.order_number, '?')   || E'\n' ||
    'Customer: ' || coalesce(new.customer_name, '?')  || E'\n' ||
    'Phone: '    || coalesce(new.customer_phone, '?') || E'\n' ||
    'Subtotal: ৳' || coalesce(new.subtotal::text, '0');
  if coalesce(new.discount_amount, 0) > 0 then
    v_body := v_body || E'\n' || 'Discount: -৳' || new.discount_amount::text
              || coalesce(' (' || v_code || ')', '');
  end if;
  v_body := v_body || E'\n' || 'Total: ৳' || coalesce(new.total_amount::text, '0');

  if v_link is not null then
    v_body := v_body || E'\n\n' || 'View order: ' || v_link;
  end if;

  perform public.notify_admins(v_subject, v_body);
  return new;
exception when others then
  raise notice 'notify_new_order failed: %', sqlerrm;
  return new;
end $$;
