-- =====================================================================
-- 36 / Gate 6 (v2) — Write-Only Integration Secrets, Courier Booking,
--                    AI Assistant Quota, and Facebook CAPI
--   1. `private.integration_secrets` (write-only storage for AI keys,
--      Steadfast/Pathao credentials, and FB CAPI access token)
--   2. `public.integration_settings` (non-secret flags, provider/model
--      choice, Pathao store ID, daily AI quota — admin readable via RPC)
--   3. `public.ai_usage_logs` (per-day quota tracking for AI endpoints)
--   4. Courier tracking columns on `public.orders`
--      (`courier_provider`, `courier_consignment_id`, `courier_status`)
--   5. Admin RPCs: `get_integration_settings`, `update_integration_settings`,
--      `record_courier_booking`, `get_ai_sales_context`
--   6. `service_role`-only RPCs for Vercel serverless proxies:
--      `server_get_integration_config`, `server_consume_ai_quota`,
--      `server_verify_order_for_capi`
--      (REVOKED from PUBLIC, anon, AND authenticated!)
-- =====================================================================

-- ---------- 1. Write-only integration secrets (private schema) ----------
create table if not exists private.integration_secrets (
  id                    integer primary key default 1 check (id = 1),
  gemini_api_key        text,
  openai_api_key        text,
  openrouter_api_key    text,
  steadfast_api_key     text,
  steadfast_secret_key  text,
  pathao_client_id      text,
  pathao_client_secret  text,
  pathao_username       text,
  pathao_password       text,
  fb_capi_access_token  text,
  updated_at            timestamptz not null default now()
);
revoke all on table private.integration_secrets from public, anon, authenticated;
insert into private.integration_secrets (id) values (1) on conflict (id) do nothing;

-- ---------- 2. Non-secret integration settings ----------
create table if not exists public.integration_settings (
  id                 integer primary key default 1 check (id = 1),
  ai_enabled         boolean not null default false,
  ai_provider        text not null default 'gemini' check (ai_provider in ('gemini','openai','openrouter')),
  ai_model           text not null default 'gemini-2.5-flash',
  ai_daily_limit     integer not null default 50 check (ai_daily_limit between 1 and 1000),
  steadfast_enabled  boolean not null default false,
  pathao_enabled     boolean not null default false,
  pathao_store_id    text,
  pathao_sandbox     boolean not null default false,
  fb_capi_enabled    boolean not null default false,
  fb_capi_test_code  text,
  updated_at         timestamptz not null default now()
);
insert into public.integration_settings (id) values (1) on conflict (id) do nothing;

alter table public.integration_settings enable row level security;
drop policy if exists "integration_settings: admin read" on public.integration_settings;
create policy "integration_settings: admin read"
  on public.integration_settings for select
  using ((select public.is_admin()));
revoke all on table public.integration_settings from public, anon, authenticated;
grant select on table public.integration_settings to authenticated;

-- ---------- 3. AI daily usage logs ----------
create table if not exists public.ai_usage_logs (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid references auth.users(id) on delete set null,
  action     text not null,
  provider   text not null,
  model      text not null,
  created_at timestamptz not null default now()
);
create index if not exists idx_ai_usage_logs_created on public.ai_usage_logs (created_at desc);

alter table public.ai_usage_logs enable row level security;
drop policy if exists "ai_usage_logs: admin read" on public.ai_usage_logs;
create policy "ai_usage_logs: admin read"
  on public.ai_usage_logs for select
  using ((select public.is_admin()));
revoke all on table public.ai_usage_logs from public, anon, authenticated;
grant select on table public.ai_usage_logs to authenticated;

-- ---------- 4. Courier columns on orders ----------
alter table public.orders
  add column if not exists courier_provider       text,
  add column if not exists courier_consignment_id text,
  add column if not exists courier_status         text;

-- ---------- 5. Admin RPCs: get & update integration settings (write-only secrets!) ----------
create or replace function public.get_integration_settings()
returns jsonb
language plpgsql
security definer
stable
set search_path = public, private, pg_catalog
as $$
declare
  v_cfg   public.integration_settings%rowtype;
  v_sec   private.integration_secrets%rowtype;
  v_used  integer;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;

  select * into v_cfg from public.integration_settings where id = 1;
  select * into v_sec from private.integration_secrets where id = 1;
  select count(*)::int into v_used
    from public.ai_usage_logs
   where created_at >= date_trunc('day', pg_catalog.now());

  return jsonb_build_object(
    'ai_enabled',              coalesce(v_cfg.ai_enabled, false),
    'ai_provider',             coalesce(v_cfg.ai_provider, 'gemini'),
    'ai_model',                coalesce(v_cfg.ai_model, 'gemini-2.5-flash'),
    'ai_daily_limit',          coalesce(v_cfg.ai_daily_limit, 50),
    'ai_used_today',           coalesce(v_used, 0),
    'has_gemini_key',          (v_sec.gemini_api_key is not null and pg_catalog.length(v_sec.gemini_api_key) > 0),
    'has_openai_key',          (v_sec.openai_api_key is not null and pg_catalog.length(v_sec.openai_api_key) > 0),
    'has_openrouter_key',      (v_sec.openrouter_api_key is not null and pg_catalog.length(v_sec.openrouter_api_key) > 0),
    'steadfast_enabled',       coalesce(v_cfg.steadfast_enabled, false),
    'has_steadfast_keys',      (v_sec.steadfast_api_key is not null and v_sec.steadfast_secret_key is not null),
    'pathao_enabled',          coalesce(v_cfg.pathao_enabled, false),
    'pathao_store_id',         coalesce(v_cfg.pathao_store_id, ''),
    'pathao_sandbox',          coalesce(v_cfg.pathao_sandbox, false),
    'has_pathao_credentials',  (v_sec.pathao_client_id is not null and v_sec.pathao_client_secret is not null and v_sec.pathao_username is not null and v_sec.pathao_password is not null),
    'fb_capi_enabled',         coalesce(v_cfg.fb_capi_enabled, false),
    'fb_capi_test_code',       coalesce(v_cfg.fb_capi_test_code, ''),
    'has_fb_capi_token',       (v_sec.fb_capi_access_token is not null and pg_catalog.length(v_sec.fb_capi_access_token) > 0),
    'updated_at',              v_cfg.updated_at
  );
end $$;
revoke all on function public.get_integration_settings() from public, anon, authenticated;
grant execute on function public.get_integration_settings() to authenticated;

create or replace function public.update_integration_settings(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, private, pg_catalog
as $$
declare
  v_provider text := pg_catalog.lower(coalesce(nullif(pg_catalog.btrim(payload->>'ai_provider'), ''), 'gemini'));
  v_limit    integer := greatest(1, least(1000, coalesce((payload->>'ai_daily_limit')::int, 50)));
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if v_provider not in ('gemini', 'openai', 'openrouter') then
    raise exception 'invalid_ai_provider' using errcode = '22000';
  end if;

  insert into public.integration_settings (id) values (1) on conflict (id) do nothing;
  insert into private.integration_secrets (id) values (1) on conflict (id) do nothing;

  update public.integration_settings c
     set ai_enabled        = coalesce((payload->>'ai_enabled')::boolean, c.ai_enabled),
         ai_provider       = case when payload ? 'ai_provider' then v_provider else c.ai_provider end,
         ai_model          = case when payload ? 'ai_model' then coalesce(nullif(pg_catalog.btrim(payload->>'ai_model'), ''), c.ai_model) else c.ai_model end,
         ai_daily_limit    = case when payload ? 'ai_daily_limit' then v_limit else c.ai_daily_limit end,
         steadfast_enabled = coalesce((payload->>'steadfast_enabled')::boolean, c.steadfast_enabled),
         pathao_enabled    = coalesce((payload->>'pathao_enabled')::boolean, c.pathao_enabled),
         pathao_store_id   = case when payload ? 'pathao_store_id' then nullif(pg_catalog.btrim(coalesce(payload->>'pathao_store_id','')), '') else c.pathao_store_id end,
         pathao_sandbox    = coalesce((payload->>'pathao_sandbox')::boolean, c.pathao_sandbox),
         fb_capi_enabled   = coalesce((payload->>'fb_capi_enabled')::boolean, c.fb_capi_enabled),
         fb_capi_test_code = case when payload ? 'fb_capi_test_code' then nullif(pg_catalog.btrim(coalesce(payload->>'fb_capi_test_code','')), '') else c.fb_capi_test_code end,
         updated_at        = pg_catalog.now()
   where c.id = 1;

  -- Write-only secrets: omitted key keeps existing value; empty string '' clears it; non-empty updates it.
  update private.integration_secrets s
     set gemini_api_key       = case when payload ? 'gemini_api_key'       then nullif(pg_catalog.btrim(coalesce(payload->>'gemini_api_key','')), '')       else s.gemini_api_key end,
         openai_api_key       = case when payload ? 'openai_api_key'       then nullif(pg_catalog.btrim(coalesce(payload->>'openai_api_key','')), '')       else s.openai_api_key end,
         openrouter_api_key   = case when payload ? 'openrouter_api_key'   then nullif(pg_catalog.btrim(coalesce(payload->>'openrouter_api_key','')), '')   else s.openrouter_api_key end,
         steadfast_api_key    = case when payload ? 'steadfast_api_key'    then nullif(pg_catalog.btrim(coalesce(payload->>'steadfast_api_key','')), '')    else s.steadfast_api_key end,
         steadfast_secret_key = case when payload ? 'steadfast_secret_key' then nullif(pg_catalog.btrim(coalesce(payload->>'steadfast_secret_key','')), '') else s.steadfast_secret_key end,
         pathao_client_id     = case when payload ? 'pathao_client_id'     then nullif(pg_catalog.btrim(coalesce(payload->>'pathao_client_id','')), '')     else s.pathao_client_id end,
         pathao_client_secret = case when payload ? 'pathao_client_secret' then nullif(pg_catalog.btrim(coalesce(payload->>'pathao_client_secret','')), '') else s.pathao_client_secret end,
         pathao_username      = case when payload ? 'pathao_username'      then nullif(pg_catalog.btrim(coalesce(payload->>'pathao_username','')), '')      else s.pathao_username end,
         pathao_password      = case when payload ? 'pathao_password'      then nullif(pg_catalog.btrim(coalesce(payload->>'pathao_password','')), '')      else s.pathao_password end,
         fb_capi_access_token = case when payload ? 'fb_capi_access_token' then nullif(pg_catalog.btrim(coalesce(payload->>'fb_capi_access_token','')), '') else s.fb_capi_access_token end,
         updated_at           = pg_catalog.now()
   where s.id = 1;

  return public.get_integration_settings();
end $$;
revoke all on function public.update_integration_settings(jsonb) from public, anon, authenticated;
grant execute on function public.update_integration_settings(jsonb) to authenticated;

-- Admin RPC: persist courier consignment metadata & optionally mark approved -> shipped.
create or replace function public.record_courier_booking(
  p_order_id       uuid,
  p_provider       text,
  p_consignment_id text,
  p_tracking_id    text,
  p_courier_status text default 'in_review',
  p_mark_shipped   boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_order public.orders%rowtype;
  v_track text := nullif(pg_catalog.btrim(coalesce(p_tracking_id, '')), '');
  v_cid   text := nullif(pg_catalog.btrim(coalesce(p_consignment_id, '')), '');
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'order_missing' using errcode = '22000'; end if;

  update public.orders
     set courier_provider       = p_provider,
         courier_consignment_id = coalesce(v_cid, courier_consignment_id),
         courier_status         = coalesce(nullif(pg_catalog.btrim(p_courier_status), ''), courier_status),
         tracking_id            = coalesce(v_track, tracking_id),
         updated_at             = pg_catalog.now()
   where id = p_order_id;

  if p_mark_shipped and v_order.status = 'approved' and v_track is not null then
    perform public.update_order_status(
      p_order_id, 'shipped', v_track,
      'Booked via ' || p_provider || coalesce(' (Consignment: ' || v_cid || ')', ''),
      true
    );
  else
    insert into public.order_events (order_id, from_status, to_status, note, actor_id)
    values (
      p_order_id, v_order.status, v_order.status,
      'Courier update (' || p_provider || '): ' || coalesce(p_courier_status, 'booked')
        || coalesce(' · ' || v_track, ''),
      auth.uid()
    );
  end if;

  return jsonb_build_object(
    'ok', true,
    'courier_provider', p_provider,
    'courier_consignment_id', v_cid,
    'tracking_id', v_track,
    'courier_status', p_courier_status
  );
end $$;
revoke all on function public.record_courier_booking(uuid, text, text, text, text, boolean) from public, anon, authenticated;
grant execute on function public.record_courier_booking(uuid, text, text, text, text, boolean) to authenticated;

-- Admin RPC: deterministic minimized sales summary data for AI (ZERO customer PII!).
create or replace function public.get_ai_sales_context(p_days integer default 30)
returns jsonb
language plpgsql
security definer
stable
set search_path = public, pg_catalog
as $$
declare
  v_days   int := greatest(1, least(365, coalesce(p_days, 30)));
  v_since  timestamptz := pg_catalog.now() - pg_catalog.make_interval(days => v_days);
  v_stats  jsonb;
  v_top    jsonb;
  v_low    jsonb;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;

  v_stats := public.get_dashboard_stats(v_since, pg_catalog.now());

  select coalesce(jsonb_agg(jsonb_build_object(
    'product_name', product_name,
    'units_sold', units_sold,
    'revenue', revenue
  ) order by units_sold desc), '[]'::jsonb)
  into v_top
  from (
    select oi.product_name, sum(oi.quantity)::int as units_sold, sum(oi.line_total)::numeric(12,2) as revenue
      from public.order_items oi
      join public.orders o on o.id = oi.order_id
     where o.placed_at >= v_since
       and o.status in ('approved','shipped','delivered')
     group by oi.product_name
     order by units_sold desc
     limit 8
  ) t;

  select coalesce(jsonb_agg(jsonb_build_object(
    'name', name,
    'available', greatest(0, stock - reserved_quantity)
  ) order by (stock - reserved_quantity) asc), '[]'::jsonb)
  into v_low
  from (
    select name, stock, reserved_quantity
      from public.products
     where is_published = true and (stock - reserved_quantity) <= 5
     order by (stock - reserved_quantity) asc
     limit 8
  ) l;

  return jsonb_build_object(
    'days',         v_days,
    'site_name',    (select site_name from public.settings where id = 1),
    'stats',        v_stats,
    'top_products', v_top,
    'low_stock',    v_low
  );
end $$;
revoke all on function public.get_ai_sales_context(integer) from public, anon, authenticated;
grant execute on function public.get_ai_sales_context(integer) to authenticated;

-- ---------- 6. service_role-ONLY RPCs for Vercel Serverless Proxies ----------
-- NEVER callable by PUBLIC, anon, or authenticated!
create or replace function public.server_get_integration_config(p_scope text)
returns jsonb
language plpgsql
security definer
stable
set search_path = public, private, pg_catalog
as $$
declare
  v_cfg   public.integration_settings%rowtype;
  v_sec   private.integration_secrets%rowtype;
  v_pixel text;
begin
  select * into v_cfg from public.integration_settings where id = 1;
  select * into v_sec from private.integration_secrets where id = 1;

  if p_scope = 'ai' then
    return jsonb_build_object(
      'ai_enabled',         coalesce(v_cfg.ai_enabled, false),
      'ai_provider',        coalesce(v_cfg.ai_provider, 'gemini'),
      'ai_model',           coalesce(v_cfg.ai_model, 'gemini-2.5-flash'),
      'ai_daily_limit',     coalesce(v_cfg.ai_daily_limit, 50),
      'gemini_api_key',     v_sec.gemini_api_key,
      'openai_api_key',     v_sec.openai_api_key,
      'openrouter_api_key', v_sec.openrouter_api_key
    );
  elsif p_scope = 'courier' then
    return jsonb_build_object(
      'steadfast_enabled',    coalesce(v_cfg.steadfast_enabled, false),
      'steadfast_api_key',    v_sec.steadfast_api_key,
      'steadfast_secret_key', v_sec.steadfast_secret_key,
      'pathao_enabled',       coalesce(v_cfg.pathao_enabled, false),
      'pathao_store_id',      v_cfg.pathao_store_id,
      'pathao_sandbox',       coalesce(v_cfg.pathao_sandbox, false),
      'pathao_client_id',     v_sec.pathao_client_id,
      'pathao_client_secret', v_sec.pathao_client_secret,
      'pathao_username',      v_sec.pathao_username,
      'pathao_password',      v_sec.pathao_password
    );
  elsif p_scope = 'capi' then
    select fb_pixel_id into v_pixel from public.settings where id = 1;
    return jsonb_build_object(
      'fb_capi_enabled',      coalesce(v_cfg.fb_capi_enabled, false),
      'fb_pixel_id',          v_pixel,
      'fb_capi_access_token', v_sec.fb_capi_access_token,
      'fb_capi_test_code',    v_cfg.fb_capi_test_code
    );
  end if;

  return '{}'::jsonb;
end $$;
revoke all on function public.server_get_integration_config(text) from public, anon, authenticated;
grant execute on function public.server_get_integration_config(text) to service_role;

create or replace function public.server_consume_ai_quota(
  p_user_id  uuid,
  p_action   text,
  p_provider text,
  p_model    text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_limit int;
  v_used  int;
begin
  select ai_daily_limit into v_limit from public.integration_settings where id = 1;
  v_limit := coalesce(v_limit, 50);

  select count(*)::int into v_used
    from public.ai_usage_logs
   where created_at >= date_trunc('day', pg_catalog.now());

  if v_used >= v_limit then
    return jsonb_build_object('allowed', false, 'used', v_used, 'limit', v_limit);
  end if;

  insert into public.ai_usage_logs (user_id, action, provider, model)
  values (p_user_id, pg_catalog.left(coalesce(p_action, 'unknown'), 40), p_provider, pg_catalog.left(coalesce(p_model, ''), 80));

  return jsonb_build_object('allowed', true, 'used', v_used + 1, 'limit', v_limit);
end $$;
revoke all on function public.server_consume_ai_quota(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.server_consume_ai_quota(uuid, text, text, text) to service_role;

-- Verify a freshly placed order via its high-entropy tracking token before firing CAPI Purchase.
create or replace function public.server_verify_order_for_capi(p_order_number text, p_tracking_token text)
returns jsonb
language plpgsql
security definer
stable
set search_path = public, private, extensions, pg_catalog
as $$
declare
  v_order public.orders%rowtype;
  v_hash  text;
  v_ids   jsonb;
begin
  if p_order_number is null or p_tracking_token is null or pg_catalog.length(p_tracking_token) < 32 then
    return null;
  end if;
  v_hash := private.sha256_hex(pg_catalog.btrim(p_tracking_token));

  select * into v_order
    from public.orders
   where order_number = p_order_number
     and tracking_token_hash = v_hash
     and placed_at >= pg_catalog.now() - interval '1 hour';
  if not found then return null; end if;

  select coalesce(jsonb_agg(distinct product_id::text), '[]'::jsonb)
    into v_ids
    from public.order_items
   where order_id = v_order.id and product_id is not null;

  return jsonb_build_object(
    'order_number',   v_order.order_number,
    'total_amount',   v_order.total_amount,
    'phone_norm',     private.normalise_phone(v_order.customer_phone),
    'content_ids',    v_ids
  );
end $$;
revoke all on function public.server_verify_order_for_capi(text, text) from public, anon, authenticated;
grant execute on function public.server_verify_order_for_capi(text, text) to service_role;
