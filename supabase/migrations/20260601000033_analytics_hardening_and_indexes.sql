-- =====================================================================
-- 33 / Gate 2 — Analytics Hardening, Dashboard Accuracy & Performance Indexes
--   1. Prevent 22P02 DoS on `analytics_overview` / `analytics_friction`
--   2. Harden `track_events_batch` (validate UUID/meta, token-verified customer_id)
--   3. Fix `get_dashboard_stats` AOV & revenue calculation
--   4. Escape ILIKE wildcards & optimize `list_customers` / `search_customers`
--   5. Drop 3 redundant duplicate indexes & add missing FK / composite / pg_trgm indexes
--   6. Add `public.product_review_stats` view for fast catalog ratings
-- =====================================================================

-- Enable pg_trgm for fast leading-wildcard customer search (ILIKE '%term%').
create extension if not exists pg_trgm with schema extensions;

-- ---------- 1. Drop redundant duplicate indexes ----------
drop index if exists public.idx_customer_accounts_phone;
drop index if exists public.idx_customer_accounts_email;
drop index if exists public.idx_customer_wishlists_customer;

-- ---------- 2. Add missing FK, composite & search indexes ----------
create index if not exists idx_order_items_product_id        on public.order_items (product_id) where product_id is not null;
create index if not exists idx_orders_phone_placed           on public.orders (customer_phone, placed_at desc);
create index if not exists idx_orders_customer_placed        on public.orders (customer_id, placed_at desc) where customer_id is not null;
create index if not exists idx_orders_status_placed          on public.orders (status, placed_at desc);
create index if not exists idx_discount_redemptions_code_cus on public.discount_redemptions (code_id, customer_id);
create index if not exists idx_banner_slides_enabled_sort    on public.banner_slides (enabled, sort_order, created_at);
create index if not exists idx_reviews_product_enabled       on public.reviews (product_id, created_at desc) where enabled = true;
create index if not exists idx_questions_product_enabled     on public.questions (product_id, created_at desc) where enabled = true;
create index if not exists idx_customer_wishlists_product    on public.customer_wishlists (product_id);
create index if not exists idx_customer_wishlists_cust_time  on public.customer_wishlists (customer_id, created_at desc);
create index if not exists idx_analytics_events_customer     on public.analytics_events (customer_id) where customer_id is not null;
create index if not exists idx_analytics_events_event_time   on public.analytics_events (event, occurred_at desc);
create index if not exists idx_order_events_actor            on public.order_events (actor_id) where actor_id is not null;

-- Trigram indexes for fast customer search.
create index if not exists idx_customer_accounts_name_trgm
  on public.customer_accounts using gin (full_name extensions.gin_trgm_ops);
create index if not exists idx_customer_accounts_phone_trgm
  on public.customer_accounts using gin (phone extensions.gin_trgm_ops);
create index if not exists idx_customer_accounts_email_trgm
  on public.customer_accounts using gin (email extensions.gin_trgm_ops);

-- ---------- 3. Aggregated review stats view (avoids fetching all review rows in getCatalog) ----------
create or replace view public.product_review_stats
with (security_invoker = true) as
select
  product_id,
  round(avg(rating)::numeric, 1) as avg_rating,
  count(*)::integer              as review_count
from public.reviews
where enabled = true
group by product_id;

grant select on public.product_review_stats to anon, authenticated;

-- ---------- 4. Harden track_events_batch & analytics RPCs ----------
create or replace function private.safe_numeric(p_val text)
returns numeric
language sql
immutable
set search_path = pg_catalog
as $$
  select case
    when p_val is not null and p_val ~ '^-?[0-9]+(\.[0-9]+)?$' and pg_catalog.length(p_val) <= 20
      then p_val::numeric
    else null
  end;
$$;
revoke all on function private.safe_numeric(text) from public, anon, authenticated;

create or replace function public.track_events_batch(events jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, private, extensions, pg_catalog
as $$
declare
  v_ip      text := private.caller_ip();
  v_elem    jsonb;
  v_sid     uuid;
  v_cid     uuid;
  v_event   text;
  v_ts      timestamptz;
  v_meta    jsonb;
  v_count   int := 0;
  v_idx     int := 0;
begin
  if not private.check_rate_limit('analytics:' || v_ip, 60, 60) then
    return jsonb_build_object('ok', false, 'count', 0, 'reason', 'rate_limit');
  end if;
  if events is null or jsonb_typeof(events) <> 'array' then
    return jsonb_build_object('ok', false, 'count', 0);
  end if;

  for v_elem in select * from jsonb_array_elements(events)
  loop
    v_idx := v_idx + 1;
    exit when v_idx > 50;

    v_event := nullif(pg_catalog.left(pg_catalog.btrim(coalesce(v_elem->>'event', '')), 64), '');
    continue when v_event is null;

    begin
      v_sid := (v_elem->>'session_id')::uuid;
    exception when others then
      continue;
    end;
    continue when v_sid is null;

    -- Resolve customer_id ONLY from a valid session token (never trust raw spoofed customer_id).
    v_cid := private.resolve_customer_token(v_elem->>'customer_token');

    begin
      v_ts := coalesce(nullif(v_elem->>'occurred_at', '')::timestamptz, pg_catalog.now());
      -- Clamp clock skew to +/- 1 day.
      if v_ts < pg_catalog.now() - interval '1 day' or v_ts > pg_catalog.now() + interval '1 hour' then
        v_ts := pg_catalog.now();
      end if;
    exception when others then
      v_ts := pg_catalog.now();
    end;

    v_meta := case
      when jsonb_typeof(v_elem->'meta') = 'object'
       and pg_catalog.length((v_elem->'meta')::text) <= 2048
        then v_elem->'meta'
      else '{}'::jsonb
    end;

    insert into public.analytics_events (
      session_id, customer_id, event, path, target, meta, occurred_at, ua, referrer
    ) values (
      v_sid, v_cid, v_event,
      nullif(pg_catalog.left(coalesce(v_elem->>'path', ''), 256), ''),
      nullif(pg_catalog.left(coalesce(v_elem->>'target', ''), 128), ''),
      v_meta, v_ts,
      pg_catalog.left(coalesce(v_elem->>'ua', ''), 256),
      pg_catalog.left(coalesce(v_elem->>'referrer', ''), 512)
    );
    v_count := v_count + 1;
  end loop;

  return jsonb_build_object('ok', true, 'count', v_count);
end $$;
revoke all on function public.track_events_batch(jsonb) from public, anon, authenticated;
grant execute on function public.track_events_batch(jsonb) to anon, authenticated;

create or replace function public.analytics_overview(p_days int default 14)
returns jsonb
language plpgsql
security definer
stable
set search_path = public, private, pg_catalog
as $$
declare
  v_days   int := greatest(1, least(3650, coalesce(p_days, 14)));
  v_since  timestamptz := pg_catalog.now() - pg_catalog.make_interval(days => v_days);
  v_result jsonb;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;

  with scope as materialized (
    select session_id, customer_id, event, path, meta, occurred_at
      from public.analytics_events
     where occurred_at >= v_since
  ),
  agg as (
    select
      count(distinct session_id)                                     as sessions,
      count(distinct customer_id) filter (where customer_id is not null) as customers,
      count(*) filter (where event = 'page_view')                    as page_views,
      count(*) filter (where event = 'click')                        as clicks,
      round(avg(
        case when event = 'page_leave'
             then least(3600000, greatest(0, coalesce(private.safe_numeric(meta->>'duration_ms'), 0)))
             else null end
      ) / 1000)::int                                                 as avg_duration_seconds
    from scope
  ),
  daily as (
    select date_trunc('day', occurred_at)::date as d,
           count(distinct session_id)           as sessions,
           count(*) filter (where event = 'page_view') as page_views
      from scope group by 1 order by 1
  ),
  top_p as (
    select path, count(*) as c
      from scope where event = 'page_view' and path is not null
     group by 1 order by 2 desc limit 10
  )
  select jsonb_build_object(
    'sessions',             a.sessions,
    'customers',            a.customers,
    'page_views',           a.page_views,
    'clicks',               a.clicks,
    'avg_duration_seconds', coalesce(a.avg_duration_seconds, 0),
    'by_day',               coalesce((select jsonb_agg(jsonb_build_object('day', d, 'sessions', sessions, 'page_views', page_views) order by d) from daily), '[]'::jsonb),
    'top_paths',            coalesce((select jsonb_agg(jsonb_build_object('path', path, 'count', c) order by c desc) from top_p), '[]'::jsonb)
  ) into v_result
  from agg a;

  return v_result;
end $$;
revoke all on function public.analytics_overview(int) from public, anon, authenticated;
grant execute on function public.analytics_overview(int) to authenticated;

create or replace function public.analytics_funnel(p_days int default 14)
returns jsonb
language plpgsql
security definer
stable
set search_path = public, pg_catalog
as $$
declare
  v_days  int := greatest(1, least(3650, coalesce(p_days, 14)));
  v_since timestamptz := pg_catalog.now() - pg_catalog.make_interval(days => v_days);
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;

  return (
    select jsonb_build_object(
      'product_views',   count(*) filter (where event = 'page_view' and (path like '#/product/%' or path like '/product/%')),
      'cart_adds',       count(*) filter (where event = 'cart_add'),
      'checkout_starts', count(*) filter (where event = 'page_view' and (path in ('#/checkout','/checkout') or path like '#/checkout?%' or path like '/checkout?%')),
      'orders_placed',   count(*) filter (where event = 'order_placed'),
      'unique_carts',    count(distinct session_id) filter (where event = 'cart_add')
    )
    from public.analytics_events
    where occurred_at >= v_since
  );
end $$;
revoke all on function public.analytics_funnel(int) from public, anon, authenticated;
grant execute on function public.analytics_funnel(int) to authenticated;

create or replace function public.analytics_friction(p_days int default 14, p_limit int default 10)
returns jsonb
language plpgsql
security definer
stable
set search_path = public, private, pg_catalog
as $$
declare
  v_days  int := greatest(1, least(3650, coalesce(p_days, 14)));
  v_since timestamptz := pg_catalog.now() - pg_catalog.make_interval(days => v_days);
  v_lim   int := greatest(1, least(50, coalesce(p_limit, 10)));
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;

  return jsonb_build_object(
    'top_zero_results', (
      select coalesce(jsonb_agg(jsonb_build_object('query', q, 'count', c) order by c desc), '[]'::jsonb)
      from (
        select pg_catalog.lower(pg_catalog.btrim(meta->>'query')) as q, count(*) as c
          from public.analytics_events
         where event = 'search'
           and coalesce(private.safe_numeric(meta->>'results'), 0) = 0
           and pg_catalog.length(coalesce(meta->>'query', '')) > 0
           and occurred_at >= v_since
         group by 1 order by 2 desc limit v_lim
      ) t
    ),
    'top_errors', (
      select coalesce(jsonb_agg(jsonb_build_object('path', path, 'kind', kind, 'count', c) order by c desc), '[]'::jsonb)
      from (
        select path, coalesce(meta->>'kind', 'error') as kind, count(*) as c
          from public.analytics_events
         where event = 'error' and occurred_at >= v_since
         group by 1, 2 order by 3 desc limit v_lim
      ) t
    ),
    'top_exit_paths', (
      with last_view as (
        select distinct on (session_id) session_id, path
          from public.analytics_events
         where event = 'page_view' and occurred_at >= v_since
         order by session_id, occurred_at desc
      )
      select coalesce(jsonb_agg(jsonb_build_object('path', path, 'count', c) order by c desc), '[]'::jsonb)
      from (
        select path, count(*) as c from last_view where path is not null
         group by 1 order by 2 desc limit v_lim
      ) t
    ),
    'cart_abandon', (
      select case when carts = 0 then 0 else round(100.0 * greatest(0, carts - orders) / carts)::int end
      from (
        select count(distinct session_id) filter (where event = 'cart_add')     as carts,
               count(distinct session_id) filter (where event = 'order_placed') as orders
          from public.analytics_events
         where occurred_at >= v_since
      ) s
    )
  );
end $$;
revoke all on function public.analytics_friction(int, int) from public, anon, authenticated;
grant execute on function public.analytics_friction(int, int) to authenticated;

create or replace function public.analytics_purge(p_days int default 90)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_days  int := greatest(1, least(3650, coalesce(p_days, 90)));
  v_count int;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  delete from public.analytics_events
   where occurred_at < pg_catalog.now() - pg_catalog.make_interval(days => v_days);
  get diagnostics v_count = row_count;
  return jsonb_build_object('ok', true, 'deleted', v_count);
end $$;
revoke all on function public.analytics_purge(int) from public, anon, authenticated;
grant execute on function public.analytics_purge(int) to authenticated;

-- ---------- 5. Fix get_dashboard_stats (accurate revenue + AOV excluding cancelled/returned/expired) ----------
create or replace function public.get_dashboard_stats(
  p_from timestamptz default null, p_to timestamptz default null
)
returns jsonb
language plpgsql
security definer
stable
set search_path = public, pg_catalog
as $$
declare
  v_from       timestamptz := coalesce(p_from, pg_catalog.now() - interval '30 days');
  v_to         timestamptz := coalesce(p_to, pg_catalog.now());
  v_rows       jsonb;
  v_pending    integer;
  v_active_cnt integer;
  v_net_rev    numeric(12,2);
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;

  select coalesce(jsonb_object_agg(status, jsonb_build_object(
    'count', cnt, 'total', total
  )), '{}'::jsonb)
  into v_rows
  from (
    select status, count(*) as cnt, coalesce(sum(total_amount), 0) as total
      from public.orders
     where placed_at >= v_from and placed_at <= v_to
     group by status
  ) s;

  select count(*)::int, coalesce(sum(total_amount), 0)
    into v_active_cnt, v_net_rev
    from public.orders
   where placed_at >= v_from and placed_at <= v_to
     and status in ('approved', 'shipped', 'delivered');

  select count(*)::int into v_pending
    from public.orders
   where status = 'pending' and viewed_at is null;

  return jsonb_build_object(
    'by_status',          v_rows,
    'pending_total',      v_pending,
    'active_order_count', v_active_cnt,
    'net_revenue',        v_net_rev,
    'avg_order_value',    case when v_active_cnt > 0 then round(v_net_rev / v_active_cnt, 2) else 0 end,
    'from',               v_from,
    'to',                 v_to
  );
end $$;
revoke all on function public.get_dashboard_stats(timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.get_dashboard_stats(timestamptz, timestamptz) to authenticated;

-- ---------- 6. Harden list_customers & search_customers (wildcard escaping + grouped order count) ----------
create or replace function private.escape_like(p_str text)
returns text
language sql
immutable
set search_path = pg_catalog
as $$
  select pg_catalog.replace(
    pg_catalog.replace(
      pg_catalog.replace(coalesce(p_str, ''), '\', '\\'),
      '%', '\%'
    ),
    '_', '\_'
  );
$$;
revoke all on function private.escape_like(text) from public, anon, authenticated;

create or replace function public.list_customers(
  p_term text default null, p_limit int default 30, p_offset int default 0
)
returns jsonb
language plpgsql
security definer
stable
set search_path = public, private, pg_catalog
as $$
declare
  v_pat   text;
  v_lim   int := greatest(1, least(100, coalesce(p_limit, 30)));
  v_off   int := greatest(0, coalesce(p_offset, 0));
  v_total int;
  v_items jsonb;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  v_pat := case when p_term is not null and pg_catalog.length(pg_catalog.btrim(p_term)) > 0
                then '%' || private.escape_like(pg_catalog.btrim(p_term)) || '%'
                else null end;

  select count(*)::int into v_total
    from public.customer_accounts c
   where v_pat is null
      or c.full_name ilike v_pat escape '\'
      or c.phone     ilike v_pat escape '\'
      or c.email     ilike v_pat escape '\';

  with page as (
    select c.id, c.full_name, c.phone, c.email, c.address, c.delivery_zone,
           c.source, (c.password_hash is not null) as has_password,
           c.failed_login_count, c.locked_until, c.last_login_at, c.last_login_ip, c.created_at
      from public.customer_accounts c
     where v_pat is null
        or c.full_name ilike v_pat escape '\'
        or c.phone     ilike v_pat escape '\'
        or c.email     ilike v_pat escape '\'
     order by c.created_at desc
     limit v_lim offset v_off
  ),
  oc as (
    select customer_id, count(*)::int as order_count
      from public.orders
     where customer_id in (select id from page)
     group by customer_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id, 'full_name', p.full_name, 'phone', p.phone, 'email', p.email,
    'address', p.address, 'delivery_zone', p.delivery_zone, 'source', p.source,
    'has_password', p.has_password, 'failed_login_count', p.failed_login_count,
    'locked_until', p.locked_until, 'last_login_at', p.last_login_at,
    'last_login_ip', p.last_login_ip, 'created_at', p.created_at,
    'order_count', coalesce(oc.order_count, 0)
  ) order by p.created_at desc), '[]'::jsonb)
  into v_items
  from page p
  left join oc on oc.customer_id = p.id;

  return jsonb_build_object('total', v_total, 'rows', v_items, 'items', v_items);
end $$;
revoke all on function public.list_customers(text, int, int) from public, anon, authenticated;
grant execute on function public.list_customers(text, int, int) to authenticated;

create or replace function public.search_customers(p_term text, p_limit int default 12)
returns jsonb
language plpgsql
security definer
stable
set search_path = public, private, pg_catalog
as $$
declare
  v_pat text;
  v_lim int := greatest(1, least(30, coalesce(p_limit, 12)));
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_term is null or pg_catalog.length(pg_catalog.btrim(p_term)) = 0 then
    return '[]'::jsonb;
  end if;
  v_pat := '%' || private.escape_like(pg_catalog.btrim(p_term)) || '%';

  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', id, 'full_name', full_name, 'phone', phone, 'email', email,
      'address', address, 'delivery_zone', delivery_zone
    ) order by created_at desc)
    from (
      select id, full_name, phone, email, address, delivery_zone, created_at
        from public.customer_accounts
       where full_name ilike v_pat escape '\'
          or phone     ilike v_pat escape '\'
          or email     ilike v_pat escape '\'
       order by created_at desc
       limit v_lim
    ) s
  ), '[]'::jsonb);
end $$;
revoke all on function public.search_customers(text, int) from public, anon, authenticated;
grant execute on function public.search_customers(text, int) to authenticated;
