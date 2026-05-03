-- =====================================================================
-- 28 / Discount price on products
--   Optional alternate price. When set and < the regular price, it acts
--   as the actual selling price. When null, only the regular price shows.
-- =====================================================================

alter table public.products
  add column if not exists discount_price numeric(12, 2);

-- Discount must be non-negative and strictly less than the regular price.
-- Allow null (no discount).
alter table public.products
  drop constraint if exists products_discount_price_chk;
alter table public.products
  add constraint products_discount_price_chk
    check (discount_price is null or (discount_price >= 0 and discount_price < price));

-- Helper: returns the effective selling price for a product row. Falls
-- back to the regular price when discount is null or not strictly less.
create or replace function public._effective_product_price(p public.products)
returns numeric
language sql
immutable
as $$
  select case
    when p.discount_price is not null and p.discount_price < p.price
      then p.discount_price
    else p.price
  end;
$$;

-- =====================================================================
-- Re-emit place_order, create_admin_order, update_order_pending so they
-- price line items at the discounted price when one is set. Bodies are
-- copied from migration 20 with v_product.price replaced by
-- public._effective_product_price(v_product) at the relevant spots.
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
  v_unit_price numeric(12,2);
  item         jsonb;
  v_product    public.products%rowtype;
  v_qty        integer;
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
    v_subtotal := v_subtotal + (public._effective_product_price(v_product) * v_qty);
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
    v_unit_price := public._effective_product_price(v_product);
    insert into public.order_items (
      order_id, product_id, product_name, product_price, quantity, line_total
    ) values (
      v_order_id, v_product.id, v_product.name, v_unit_price,
      v_qty, v_unit_price * v_qty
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
  v_unit_price numeric(12,2);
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
    v_subtotal := v_subtotal + (public._effective_product_price(v_product) * v_qty);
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
    v_unit_price := public._effective_product_price(v_product);
    insert into public.order_items (
      order_id, product_id, product_name, product_price, quantity, line_total
    ) values (
      v_order_id, v_product.id, v_product.name, v_unit_price,
      v_qty, v_unit_price * v_qty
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
  v_unit_price numeric(12,2);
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
    v_subtotal := v_subtotal + (public._effective_product_price(v_product) * v_qty);
  end loop;

  if v_code_str is not null then
    select code_id, discount_amount into v_code_id, v_discount
      from public._resolve_discount_code(v_code_str, v_subtotal, v_cust_id, v_override);
  else
    delete from public.discount_redemptions where order_id = p_order_id;
  end if;

  v_total := greatest(0, v_subtotal + v_charge - v_discount);

  delete from public.order_items where order_id = p_order_id;
  for item in select * from jsonb_array_elements(v_items)
  loop
    v_qty := (item->>'qty')::integer;
    select * into v_product from public.products where id = (item->>'product_id')::uuid;
    v_unit_price := public._effective_product_price(v_product);
    insert into public.order_items (
      order_id, product_id, product_name, product_price, quantity, line_total
    ) values (
      p_order_id, v_product.id, v_product.name, v_unit_price,
      v_qty, v_unit_price * v_qty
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
