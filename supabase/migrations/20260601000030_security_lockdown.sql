-- =====================================================================
-- 30 / Gate 1 — Security Lockdown
--   1. Create non-exposed `private` schema for internal helpers & state
--   2. Move all internal helpers + triggers out of `public` & REVOKE PUBLIC
--   3. Revoke default PUBLIC execute on ALL existing public RPCs
--   4. Harden customer_sessions (SHA-256 token_hash, 30d TTL, wipe raw)
--   5. Fix broken login_customer brute-force lockout rollback + rate limits
--   6. Add enable_customer_accounts flag (OFF by default on fresh installs)
--   7. Replace direct anon INSERT on reviews/questions with moderated RPCs
--   8. Harden storage buckets (5MB limit, strict MIME allowlist, no SVG)
--   9. Add secure one-time cryptographic First-Run Admin Claim mechanism
-- =====================================================================

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

-- Ensure extensions schema exists on vanilla Postgres as well as Supabase.
create schema if not exists extensions;

-- ---------- 1. Server-side rate-limit buckets (private) ----------
create table if not exists private.rate_limit_buckets (
  bucket_key   text primary key,
  hit_count    integer not null default 1,
  window_start timestamptz not null default now()
);
revoke all on table private.rate_limit_buckets from public, anon, authenticated;

create or replace function private.check_rate_limit(
  p_key            text,
  p_max_hits       integer,
  p_window_seconds integer
)
returns boolean
language plpgsql
security definer
set search_path = private, pg_catalog
as $$
declare
  v_now   timestamptz := pg_catalog.now();
  v_hits  integer;
begin
  if p_key is null or pg_catalog.length(p_key) = 0 then
    return true;
  end if;

  -- Occasional lazy cleanup of expired buckets (~2% of calls).
  if pg_catalog.random() < 0.02 then
    delete from private.rate_limit_buckets
     where window_start < v_now - interval '2 hours';
  end if;

  insert into private.rate_limit_buckets (bucket_key, hit_count, window_start)
  values (p_key, 1, v_now)
  on conflict (bucket_key) do update
     set hit_count = case
           when private.rate_limit_buckets.window_start + pg_catalog.make_interval(secs => p_window_seconds) <= v_now
             then 1
           else private.rate_limit_buckets.hit_count + 1
         end,
         window_start = case
           when private.rate_limit_buckets.window_start + pg_catalog.make_interval(secs => p_window_seconds) <= v_now
             then v_now
           else private.rate_limit_buckets.window_start
         end
  returning hit_count into v_hits;

  return v_hits <= p_max_hits;
end $$;
revoke all on function private.check_rate_limit(text, integer, integer) from public, anon, authenticated;

-- ---------- 2. Private pure/internal helpers ----------
create or replace function private.caller_ip()
returns text
language plpgsql
stable
set search_path = pg_catalog
as $$
declare
  v_hdrs jsonb;
  v_cf   text;
  v_real text;
  v_xff  text;
  v_parts text[];
begin
  begin
    v_hdrs := pg_catalog.current_setting('request.headers', true)::jsonb;
  exception when others then
    return 'unknown';
  end;
  if v_hdrs is null then return 'unknown'; end if;

  -- Prefer trusted edge headers set by Cloudflare / Vercel / Supabase proxy.
  v_cf := nullif(pg_catalog.btrim(coalesce(v_hdrs->>'cf-connecting-ip', '')), '');
  if v_cf is not null then return pg_catalog.left(v_cf, 64); end if;

  v_real := nullif(pg_catalog.btrim(coalesce(v_hdrs->>'x-real-ip', '')), '');
  if v_real is not null then return pg_catalog.left(v_real, 64); end if;

  v_xff := nullif(pg_catalog.btrim(coalesce(v_hdrs->>'x-forwarded-for', '')), '');
  if v_xff is not null then
    v_parts := pg_catalog.string_to_array(v_xff, ',');
    -- Take rightmost proxy-appended entry instead of spoofable leftmost client header.
    return pg_catalog.left(pg_catalog.btrim(v_parts[pg_catalog.array_upper(v_parts, 1)]), 64);
  end if;

  return 'unknown';
end $$;
revoke all on function private.caller_ip() from public, anon, authenticated;

create or replace function private.normalise_phone(p text)
returns text
language plpgsql
immutable
set search_path = pg_catalog
as $$
declare
  v_digits text;
begin
  if p is null then return null; end if;
  v_digits := pg_catalog.regexp_replace(p, '[^0-9]', '', 'g');
  if pg_catalog.length(v_digits) = 0 then return null; end if;
  -- Normalise Bangladesh country prefix (+8801XXXXXXXXX / 8801XXXXXXXXX -> 01XXXXXXXXX).
  if pg_catalog.length(v_digits) = 13 and pg_catalog.left(v_digits, 3) = '880' then
    v_digits := '0' || pg_catalog.substr(v_digits, 4);
  end if;
  return v_digits;
end $$;
revoke all on function private.normalise_phone(text) from public, anon, authenticated;

create or replace function private.effective_product_price(p public.products)
returns numeric
language sql
immutable
set search_path = pg_catalog
as $$
  select case
    when p.discount_price is not null and p.discount_price < p.price
      then p.discount_price
    else p.price
  end;
$$;
revoke all on function private.effective_product_price(public.products) from public, anon, authenticated;

create or replace function private.next_order_number()
returns text
language sql
set search_path = public, pg_catalog
as $$
  select 'ORD-' || pg_catalog.lpad(pg_catalog.nextval('public.order_number_seq')::text, 6, '0');
$$;
revoke all on function private.next_order_number() from public, anon, authenticated;

create or replace function private.html_escape(p_text text)
returns text
language sql
immutable
set search_path = pg_catalog
as $$
  select pg_catalog.replace(
    pg_catalog.replace(
      pg_catalog.replace(coalesce(p_text, ''), '&', '&amp;'),
      '<', '&lt;'
    ),
    '>', '&gt;'
  );
$$;
revoke all on function private.html_escape(text) from public, anon, authenticated;

create or replace function private.sha256_hex(p_text text)
returns text
language sql
immutable
set search_path = public, extensions, pg_catalog
as $$
  select pg_catalog.encode(digest(pg_catalog.convert_to(coalesce(p_text, ''), 'UTF8'), 'sha256'), 'hex');
$$;
revoke all on function private.sha256_hex(text) from public, anon, authenticated;

-- ---------- 3. Drop dangerous exposed public internal helpers ----------
-- These were previously SECURITY DEFINER and directly callable by PUBLIC/anon/authenticated!
drop function if exists public._record_discount_redemption(uuid, uuid, numeric, uuid, boolean);
drop function if exists public._resolve_discount_code(text, numeric, uuid, boolean);
drop function if exists public._resolve_customer_token(uuid);
drop function if exists public._caller_ip();
drop function if exists public._normalise_phone(text);
drop function if exists public._effective_product_price(public.products);
drop function if exists public.next_order_number();

-- ---------- 4. Harden public.is_admin() ----------
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public, pg_catalog
as $$
  select auth.uid() is not null
     and exists (select 1 from public.admins where user_id = auth.uid());
$$;
revoke all on function public.is_admin() from public, anon, authenticated;
grant execute on function public.is_admin() to anon, authenticated;

-- ---------- 5. Harden customer_sessions (hashed tokens + 30-day TTL) ----------
alter table public.customer_sessions
  add column if not exists id uuid default gen_random_uuid(),
  add column if not exists token_hash text;

-- Backfill id and token_hash for any existing active sessions so they remain valid.
update public.customer_sessions
   set id = gen_random_uuid()
 where id is null;

update public.customer_sessions
   set token_hash = private.sha256_hex(token::text)
 where token_hash is null and token is not null;

-- Switch PK from plaintext `token` to `id`, drop NOT NULL on `token`, and wipe plaintext tokens!
do $$
begin
  if exists (
    select 1 from pg_constraint
     where conrelid = 'public.customer_sessions'::regclass
       and contype = 'p'
       and pg_get_constraintdef(oid) like '%(token)%'
  ) then
    alter table public.customer_sessions drop constraint customer_sessions_pkey;
    alter table public.customer_sessions alter column id set not null;
    alter table public.customer_sessions add primary key (id);
  end if;
end $$;

alter table public.customer_sessions
  alter column token drop not null,
  alter column token drop default,
  alter column expires_at set default (now() + interval '30 days');

-- Wipe all legacy plaintext tokens now that token_hash is populated.
update public.customer_sessions set token = null where token is not null;

create unique index if not exists ux_customer_sessions_token_hash
  on public.customer_sessions (token_hash) where token_hash is not null;
create index if not exists idx_customer_sessions_expires_at
  on public.customer_sessions (expires_at);

-- Private token resolver (hashes incoming bearer token, enforces expiry).
create or replace function private.resolve_customer_token(p_token text)
returns uuid
language plpgsql
security definer
set search_path = public, private, extensions, pg_catalog
as $$
declare
  v_hash text;
  v_cust uuid;
begin
  if p_token is null or pg_catalog.length(pg_catalog.btrim(p_token)) < 16 then
    return null;
  end if;
  v_hash := private.sha256_hex(pg_catalog.btrim(p_token));

  select customer_id into v_cust
    from public.customer_sessions
   where token_hash = v_hash
     and expires_at > pg_catalog.now();

  if not found then
    -- Lazily purge if an expired session matched.
    delete from public.customer_sessions
     where token_hash = v_hash and expires_at <= pg_catalog.now();
    return null;
  end if;
  return v_cust;
end $$;
revoke all on function private.resolve_customer_token(text) from public, anon, authenticated;

-- ---------- 6. Feature flag: enable_customer_accounts (default false) ----------
-- Keep existing flags intact; add enable_customer_accounts = false only if not already set.
update public.settings
   set flags = jsonb_build_object('enable_customer_accounts', false) || coalesce(flags, '{}'::jsonb)
 where id = 1;

-- ---------- 7. Harden Customer Auth RPCs (fix lockout rollback, hash tokens, rate limits) ----------
-- Drop old uuid-typed overloads so no duplicate unhardened signatures remain.
drop function if exists public.logout_customer(uuid);
drop function if exists public.get_customer_by_token(uuid);
drop function if exists public.update_customer_profile(uuid, jsonb);
drop function if exists public.change_customer_password(uuid, text, text);
drop function if exists public.get_my_orders(uuid, text);
drop function if exists public.get_my_order_view(uuid, text);
drop function if exists public.customer_send_order_message(uuid, uuid, text);
drop function if exists public.customer_get_order_messages(uuid, text);
drop function if exists public.customer_mark_order_messages_read(uuid, uuid);
drop function if exists public.get_my_unread_message_count(uuid);
drop function if exists public.get_my_wishlist(uuid);
drop function if exists public.wishlist_add(uuid, uuid);
drop function if exists public.wishlist_remove(uuid, uuid);
drop function if exists public.wishlist_merge(uuid, uuid[]);

create or replace function public.register_customer(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, private, extensions, pg_catalog
as $$
declare
  v_enabled boolean;
  v_full    text := nullif(pg_catalog.btrim(coalesce(payload->>'full_name','')), '');
  v_ident   text := pg_catalog.btrim(coalesce(payload->>'identifier',''));
  v_pw      text := coalesce(payload->>'password','');
  v_addr    text := nullif(pg_catalog.btrim(coalesce(payload->>'address','')), '');
  v_zone    text := nullif(pg_catalog.lower(coalesce(payload->>'delivery_zone','')), '');
  v_phone   text := null;
  v_email   text := null;
  v_id      uuid;
  v_raw_tok text;
  v_ip      text := private.caller_ip();
begin
  select coalesce((flags->>'enable_customer_accounts')::boolean, false)
    into v_enabled from public.settings where id = 1;
  if not coalesce(v_enabled, false) then
    return jsonb_build_object('ok', false, 'error', 'accounts_disabled');
  end if;

  if not private.check_rate_limit('reg:' || v_ip, 5, 900) then
    return jsonb_build_object('ok', false, 'error', 'rate_limit');
  end if;

  if pg_catalog.length(v_ident) < 3 or pg_catalog.length(v_ident) > 120 then
    return jsonb_build_object('ok', false, 'error', 'invalid_identifier');
  end if;
  if pg_catalog.length(v_pw) < 8 or pg_catalog.length(v_pw) > 72 then
    return jsonb_build_object('ok', false, 'error', 'weak_password');
  end if;
  if v_zone is not null and v_zone not in ('inside_dhaka','outside_dhaka') then
    return jsonb_build_object('ok', false, 'error', 'invalid_zone');
  end if;

  if pg_catalog.strpos(v_ident, '@') > 0 then
    v_email := pg_catalog.lower(v_ident);
    if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
      return jsonb_build_object('ok', false, 'error', 'invalid_email');
    end if;
  else
    v_phone := private.normalise_phone(v_ident);
    if v_phone is null or pg_catalog.length(v_phone) < 10 or pg_catalog.length(v_phone) > 15 then
      return jsonb_build_object('ok', false, 'error', 'invalid_phone');
    end if;
  end if;

  begin
    insert into public.customer_accounts (full_name, phone, email, password_hash, address, delivery_zone)
    values (v_full, v_phone, v_email, crypt(v_pw, gen_salt('bf', 12)), v_addr, v_zone)
    returning id into v_id;
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'error', 'account_exists');
  end;

  v_raw_tok := pg_catalog.encode(gen_random_bytes(32), 'hex');
  insert into public.customer_sessions (customer_id, token_hash, expires_at)
  values (v_id, private.sha256_hex(v_raw_tok), pg_catalog.now() + interval '30 days');

  return jsonb_build_object(
    'ok', true,
    'token', v_raw_tok,
    'customer_id', v_id,
    'full_name', v_full,
    'phone', v_phone,
    'email', v_email
  );
end $$;
revoke all on function public.register_customer(jsonb) from public, anon, authenticated;
grant execute on function public.register_customer(jsonb) to anon, authenticated;

-- Fixed login_customer: returns structured JSON on failure so lockout UPDATE commits!
create or replace function public.login_customer(p_identifier text, p_password text)
returns jsonb
language plpgsql
security definer
set search_path = public, private, extensions, pg_catalog
as $$
declare
  MAX_ATTEMPTS  constant int      := 5;
  LOCKOUT       constant interval := '30 minutes';
  v_ident   text := pg_catalog.btrim(coalesce(p_identifier, ''));
  v_pw      text := coalesce(p_password, '');
  v_phone   text := null;
  v_email   text := null;
  v_acct    public.customer_accounts%rowtype;
  v_raw_tok text;
  v_ip      text := private.caller_ip();
begin
  if not private.check_rate_limit('login:' || v_ip, 20, 900) then
    return jsonb_build_object('ok', false, 'error', 'rate_limit');
  end if;

  if pg_catalog.length(v_ident) < 3 or pg_catalog.length(v_pw) > 72 then
    return jsonb_build_object('ok', false, 'error', 'invalid_credentials');
  end if;

  if pg_catalog.strpos(v_ident, '@') > 0 then
    v_email := pg_catalog.lower(v_ident);
    select * into v_acct from public.customer_accounts where email = v_email for update;
  else
    v_phone := private.normalise_phone(v_ident);
    select * into v_acct from public.customer_accounts where phone = v_phone for update;
  end if;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'invalid_credentials');
  end if;

  if v_acct.locked_until is not null and v_acct.locked_until > pg_catalog.now() then
    return jsonb_build_object('ok', false, 'error', 'account_locked');
  end if;

  if v_acct.password_hash is null
     or v_acct.password_hash <> crypt(v_pw, v_acct.password_hash) then
    update public.customer_accounts
       set failed_login_count = v_acct.failed_login_count + 1,
           locked_until = case
             when v_acct.failed_login_count + 1 >= MAX_ATTEMPTS then pg_catalog.now() + LOCKOUT
             else locked_until
           end
     where id = v_acct.id;
    -- Return JSON (NOT RAISE EXCEPTION) so the failed_login_count UPDATE commits!
    return jsonb_build_object('ok', false, 'error', 'invalid_credentials');
  end if;

  update public.customer_accounts
     set failed_login_count = 0,
         locked_until       = null,
         last_login_at      = pg_catalog.now(),
         last_login_ip      = v_ip
   where id = v_acct.id;

  -- Clean up expired sessions for this customer.
  delete from public.customer_sessions
   where customer_id = v_acct.id and expires_at <= pg_catalog.now();

  v_raw_tok := pg_catalog.encode(gen_random_bytes(32), 'hex');
  insert into public.customer_sessions (customer_id, token_hash, expires_at)
  values (v_acct.id, private.sha256_hex(v_raw_tok), pg_catalog.now() + interval '30 days');

  return jsonb_build_object(
    'ok', true,
    'token', v_raw_tok,
    'customer_id', v_acct.id,
    'full_name', v_acct.full_name,
    'phone', v_acct.phone,
    'email', v_acct.email
  );
end $$;
revoke all on function public.login_customer(text, text) from public, anon, authenticated;
grant execute on function public.login_customer(text, text) to anon, authenticated;

create or replace function public.logout_customer(p_token text)
returns void
language plpgsql
security definer
set search_path = public, private, extensions, pg_catalog
as $$
begin
  if p_token is null or pg_catalog.length(pg_catalog.btrim(p_token)) < 16 then return; end if;
  delete from public.customer_sessions
   where token_hash = private.sha256_hex(pg_catalog.btrim(p_token));
end $$;
revoke all on function public.logout_customer(text) from public, anon, authenticated;
grant execute on function public.logout_customer(text) to anon, authenticated;

create or replace function public.get_customer_by_token(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, private, extensions, pg_catalog
as $$
declare
  v_id   uuid := private.resolve_customer_token(p_token);
  v_acct public.customer_accounts%rowtype;
begin
  if v_id is null then return null; end if;
  select * into v_acct from public.customer_accounts where id = v_id;
  if not found then return null; end if;
  return jsonb_build_object(
    'customer_id', v_acct.id,
    'full_name', v_acct.full_name,
    'phone', v_acct.phone,
    'email', v_acct.email,
    'address', v_acct.address,
    'delivery_zone', v_acct.delivery_zone,
    'created_at', v_acct.created_at
  );
end $$;
revoke all on function public.get_customer_by_token(text) from public, anon, authenticated;
grant execute on function public.get_customer_by_token(text) to anon, authenticated;

create or replace function public.update_customer_profile(p_token text, payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, private, extensions, pg_catalog
as $$
declare
  v_id    uuid := private.resolve_customer_token(p_token);
  v_curr  public.customer_accounts%rowtype;
  v_full  text;
  v_phone text;
  v_email text;
  v_addr  text;
  v_zone  text;
begin
  if v_id is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  select * into v_curr from public.customer_accounts where id = v_id for update;
  if not found then raise exception 'unauthenticated' using errcode = '42501'; end if;

  -- Partial update semantics: omitted keys preserve existing values.
  v_full  := case when payload ? 'full_name'     then nullif(pg_catalog.btrim(coalesce(payload->>'full_name','')), '') else v_curr.full_name end;
  v_addr  := case when payload ? 'address'       then nullif(pg_catalog.btrim(coalesce(payload->>'address','')), '') else v_curr.address end;
  v_zone  := case when payload ? 'delivery_zone' then nullif(pg_catalog.lower(coalesce(payload->>'delivery_zone','')), '') else v_curr.delivery_zone end;
  v_phone := case when payload ? 'phone'         then private.normalise_phone(payload->>'phone') else v_curr.phone end;
  v_email := case when payload ? 'email'         then nullif(pg_catalog.lower(pg_catalog.btrim(coalesce(payload->>'email',''))), '') else v_curr.email end;

  if v_zone is not null and v_zone not in ('inside_dhaka','outside_dhaka') then
    raise exception 'invalid_zone' using errcode = '22000';
  end if;
  if v_phone is not null and (pg_catalog.length(v_phone) < 10 or pg_catalog.length(v_phone) > 15) then
    raise exception 'invalid_phone' using errcode = '22000';
  end if;
  if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'invalid_email' using errcode = '22000';
  end if;
  if v_phone is null and v_email is null then
    raise exception 'identifier_required' using errcode = '22000';
  end if;

  begin
    update public.customer_accounts
       set full_name     = v_full,
           phone         = v_phone,
           email         = v_email,
           address       = v_addr,
           delivery_zone = v_zone,
           updated_at    = pg_catalog.now()
     where id = v_id;
  exception when unique_violation then
    raise exception 'identifier_taken' using errcode = '22000';
  end;

  return jsonb_build_object(
    'customer_id', v_id, 'full_name', v_full, 'phone', v_phone,
    'email', v_email, 'address', v_addr, 'delivery_zone', v_zone
  );
end $$;
revoke all on function public.update_customer_profile(text, jsonb) from public, anon, authenticated;
grant execute on function public.update_customer_profile(text, jsonb) to anon, authenticated;

create or replace function public.change_customer_password(
  p_token text, p_old_password text, p_new_password text
)
returns jsonb
language plpgsql
security definer
set search_path = public, private, extensions, pg_catalog
as $$
declare
  v_id   uuid := private.resolve_customer_token(p_token);
  v_acct public.customer_accounts%rowtype;
  v_new  text := coalesce(p_new_password, '');
  v_hash text := private.sha256_hex(pg_catalog.btrim(coalesce(p_token, '')));
begin
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'unauthenticated'); end if;
  if not private.check_rate_limit('chpw:' || v_id::text, 5, 900) then
    return jsonb_build_object('ok', false, 'error', 'rate_limit');
  end if;
  if pg_catalog.length(v_new) < 8 or pg_catalog.length(v_new) > 72 then
    return jsonb_build_object('ok', false, 'error', 'weak_password');
  end if;

  select * into v_acct from public.customer_accounts where id = v_id for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'unauthenticated'); end if;

  if v_acct.password_hash is null
     or v_acct.password_hash <> crypt(coalesce(p_old_password,''), v_acct.password_hash) then
    return jsonb_build_object('ok', false, 'error', 'invalid_credentials');
  end if;

  update public.customer_accounts
     set password_hash      = crypt(v_new, gen_salt('bf', 12)),
         failed_login_count = 0,
         locked_until       = null,
         updated_at         = pg_catalog.now()
   where id = v_id;

  delete from public.customer_sessions
   where customer_id = v_id and token_hash <> v_hash;

  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.change_customer_password(text, text, text) from public, anon, authenticated;
grant execute on function public.change_customer_password(text, text, text) to anon, authenticated;

-- Recreate customer order/chat/wishlist RPCs with `text` token + pagination + row locking.
create or replace function public.get_my_orders(
  p_token text, p_status text default null, p_limit int default 30, p_offset int default 0
)
returns jsonb
language plpgsql
security definer
set search_path = public, private, extensions, pg_catalog
as $$
declare
  v_id  uuid := private.resolve_customer_token(p_token);
  v_lim int  := greatest(1, least(50, coalesce(p_limit, 30)));
  v_off int  := greatest(0, coalesce(p_offset, 0));
  v_res jsonb;
begin
  if v_id is null then raise exception 'unauthenticated' using errcode = '42501'; end if;

  with my_orders as (
    select o.*
      from public.orders o
     where o.customer_id = v_id
       and (p_status is null or p_status = '' or o.status = p_status)
     order by o.placed_at desc
     limit v_lim offset v_off
  ),
  item_counts as (
    select order_id, coalesce(sum(quantity), 0)::int as item_count
      from public.order_items
     where order_id in (select id from my_orders)
     group by order_id
  ),
  unread_counts as (
    select order_id, count(*)::int as unread_count
      from public.order_messages
     where order_id in (select id from my_orders)
       and sender_role = 'admin'
       and read_by_customer_at is null
     group by order_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', o.id,
    'order_number', o.order_number,
    'status', o.status,
    'total_amount', o.total_amount,
    'placed_at', o.placed_at,
    'tracking_id', o.tracking_id,
    'item_count', coalesce(ic.item_count, 0),
    'unread_count', coalesce(uc.unread_count, 0)
  ) order by o.placed_at desc), '[]'::jsonb)
  into v_res
  from my_orders o
  left join item_counts ic on ic.order_id = o.id
  left join unread_counts uc on uc.order_id = o.id;

  return v_res;
end $$;
revoke all on function public.get_my_orders(text, text, int, int) from public, anon, authenticated;
grant execute on function public.get_my_orders(text, text, int, int) to anon, authenticated;

create or replace function public.get_my_order_view(p_token text, p_order_number text)
returns jsonb
language plpgsql
security definer
set search_path = public, private, extensions, pg_catalog
as $$
declare
  v_id     uuid := private.resolve_customer_token(p_token);
  v_order  public.orders%rowtype;
  v_items  jsonb;
  v_events jsonb;
  v_code   text;
begin
  if v_id is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  select * into v_order from public.orders
   where order_number = p_order_number and customer_id = v_id;
  if not found then return null; end if;

  if v_order.discount_code_id is not null then
    select code into v_code from public.discount_codes where id = v_order.discount_code_id;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'product_id', product_id, 'product_name', product_name,
    'product_price', product_price, 'quantity', quantity, 'line_total', line_total
  ) order by product_name), '[]'::jsonb)
  into v_items from public.order_items where order_id = v_order.id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'from_status', from_status, 'to_status', to_status,
    'note', note, 'created_at', created_at
  ) order by created_at), '[]'::jsonb)
  into v_events from public.order_events where order_id = v_order.id;

  return jsonb_build_object(
    'id', v_order.id,
    'order_number', v_order.order_number,
    'status', v_order.status,
    'customer_name', v_order.customer_name,
    'customer_phone', v_order.customer_phone,
    'customer_address', v_order.customer_address,
    'customer_note', v_order.customer_note,
    'delivery_zone', v_order.delivery_zone,
    'subtotal', v_order.subtotal,
    'discount_amount', v_order.discount_amount,
    'discount_code', v_code,
    'charge_amount', v_order.charge_amount,
    'total_amount', v_order.total_amount,
    'tracking_id', v_order.tracking_id,
    'placed_at', v_order.placed_at,
    'updated_at', v_order.updated_at,
    'items', v_items,
    'events', v_events
  );
end $$;
revoke all on function public.get_my_order_view(text, text) from public, anon, authenticated;
grant execute on function public.get_my_order_view(text, text) to anon, authenticated;

create or replace function public.customer_send_order_message(
  p_token text, p_order_id uuid, p_body text
)
returns jsonb
language plpgsql
security definer
set search_path = public, private, extensions, pg_catalog
as $$
declare
  v_id     uuid := private.resolve_customer_token(p_token);
  v_body   text := pg_catalog.btrim(coalesce(p_body, ''));
  v_limit  int;
  v_count  int;
  v_msg_id uuid;
begin
  if v_id is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  if pg_catalog.length(v_body) < 1 or pg_catalog.length(v_body) > 1000 then
    raise exception 'invalid_message' using errcode = '22000';
  end if;

  -- Lock parent order row to prevent concurrent bypass of order_message_limit.
  perform 1 from public.orders
   where id = p_order_id and customer_id = v_id
   for update;
  if not found then raise exception 'order_missing' using errcode = '22000'; end if;

  select order_message_limit into v_limit from public.settings where id = 1;
  select count(*) into v_count from public.order_messages
   where order_id = p_order_id and sender_role = 'customer';
  if v_limit is not null and v_count >= v_limit then
    raise exception 'message_limit' using errcode = '22000';
  end if;

  insert into public.order_messages (order_id, sender_role, body, read_by_customer_at)
  values (p_order_id, 'customer', v_body, pg_catalog.now())
  returning id into v_msg_id;

  return jsonb_build_object('ok', true, 'id', v_msg_id);
end $$;
revoke all on function public.customer_send_order_message(text, uuid, text) from public, anon, authenticated;
grant execute on function public.customer_send_order_message(text, uuid, text) to anon, authenticated;

create or replace function public.customer_get_order_messages(p_token text, p_order_number text)
returns jsonb
language plpgsql
security definer
set search_path = public, private, extensions, pg_catalog
as $$
declare
  v_id       uuid := private.resolve_customer_token(p_token);
  v_order_id uuid;
  v_limit    int;
  v_used     int;
  v_msgs     jsonb;
begin
  if v_id is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  select id into v_order_id from public.orders
   where order_number = p_order_number and customer_id = v_id;
  if not found then raise exception 'order_missing' using errcode = '22000'; end if;

  select order_message_limit into v_limit from public.settings where id = 1;
  select count(*)::int into v_used from public.order_messages
   where order_id = v_order_id and sender_role = 'customer';

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', id, 'sender_role', sender_role, 'body', body,
    'created_at', created_at, 'read_by_customer_at', read_by_customer_at,
    'read_by_admin_at', read_by_admin_at
  ) order by created_at asc), '[]'::jsonb)
  into v_msgs from public.order_messages where order_id = v_order_id;

  return jsonb_build_object(
    'order_id', v_order_id,
    'messages', v_msgs,
    'limit', v_limit,
    'used', v_used,
    'remaining', greatest(0, coalesce(v_limit, 10) - v_used)
  );
end $$;
revoke all on function public.customer_get_order_messages(text, text) from public, anon, authenticated;
grant execute on function public.customer_get_order_messages(text, text) to anon, authenticated;

create or replace function public.customer_mark_order_messages_read(p_token text, p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = public, private, extensions, pg_catalog
as $$
declare
  v_id uuid := private.resolve_customer_token(p_token);
begin
  if v_id is null then return; end if;
  if not exists (select 1 from public.orders where id = p_order_id and customer_id = v_id) then
    return;
  end if;
  update public.order_messages
     set read_by_customer_at = pg_catalog.now()
   where order_id = p_order_id
     and sender_role = 'admin'
     and read_by_customer_at is null;
end $$;
revoke all on function public.customer_mark_order_messages_read(text, uuid) from public, anon, authenticated;
grant execute on function public.customer_mark_order_messages_read(text, uuid) to anon, authenticated;

create or replace function public.get_my_unread_message_count(p_token text)
returns integer
language plpgsql
security definer
set search_path = public, private, extensions, pg_catalog
as $$
declare
  v_id uuid := private.resolve_customer_token(p_token);
begin
  if v_id is null then return 0; end if;
  return (
    select count(*)::int
      from public.order_messages m
      join public.orders o on o.id = m.order_id
     where o.customer_id = v_id
       and m.sender_role = 'admin'
       and m.read_by_customer_at is null
  );
end $$;
revoke all on function public.get_my_unread_message_count(text) from public, anon, authenticated;
grant execute on function public.get_my_unread_message_count(text) to anon, authenticated;

create or replace function public.get_my_wishlist(p_token text)
returns uuid[]
language plpgsql
security definer
set search_path = public, private, extensions, pg_catalog
as $$
declare
  v_id uuid := private.resolve_customer_token(p_token);
begin
  if v_id is null then return '{}'::uuid[]; end if;
  return coalesce(
    (select array_agg(product_id order by created_at desc)
       from public.customer_wishlists where customer_id = v_id),
    '{}'::uuid[]
  );
end $$;
revoke all on function public.get_my_wishlist(text) from public, anon, authenticated;
grant execute on function public.get_my_wishlist(text) to anon, authenticated;

create or replace function public.wishlist_add(p_token text, p_product_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, private, extensions, pg_catalog
as $$
declare v_id uuid := private.resolve_customer_token(p_token);
begin
  if v_id is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  insert into public.customer_wishlists (customer_id, product_id)
  values (v_id, p_product_id) on conflict do nothing;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.wishlist_add(text, uuid) from public, anon, authenticated;
grant execute on function public.wishlist_add(text, uuid) to anon, authenticated;

create or replace function public.wishlist_remove(p_token text, p_product_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, private, extensions, pg_catalog
as $$
declare v_id uuid := private.resolve_customer_token(p_token);
begin
  if v_id is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  delete from public.customer_wishlists where customer_id = v_id and product_id = p_product_id;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.wishlist_remove(text, uuid) from public, anon, authenticated;
grant execute on function public.wishlist_remove(text, uuid) to anon, authenticated;

create or replace function public.wishlist_merge(p_token text, p_product_ids uuid[])
returns uuid[]
language plpgsql
security definer
set search_path = public, private, extensions, pg_catalog
as $$
declare v_id uuid := private.resolve_customer_token(p_token);
begin
  if v_id is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  if p_product_ids is not null then
    insert into public.customer_wishlists (customer_id, product_id)
    select v_id, pid
      from unnest(p_product_ids[1:100]) as pid
      join public.products p on p.id = pid
    on conflict do nothing;
  end if;
  return public.get_my_wishlist(p_token);
end $$;
revoke all on function public.wishlist_merge(text, uuid[]) from public, anon, authenticated;
grant execute on function public.wishlist_merge(text, uuid[]) to anon, authenticated;

-- ---------- 8. Moderated Reviews & Questions RPCs (remove direct anon INSERT) ----------
drop policy if exists "reviews: public insert" on public.reviews;
drop policy if exists "questions: public insert" on public.questions;
revoke insert on public.reviews, public.questions from anon;

-- Remove unnecessary direct anon grants on orders/order_items/order_events and admin write grants on admins.
revoke select, insert on public.orders, public.order_items, public.order_events from anon;
revoke insert, update, delete on public.admins from authenticated;

-- Ensure explicit authenticated grants on tables added in migrations 14/27/29.
-- Customer account reads go through SECURITY DEFINER RPCs (`list_customers`/`search_customers`)
-- so `password_hash` is never directly selectable via PostgREST.
revoke select on public.customer_accounts from authenticated;
grant select on public.analytics_events to authenticated;
grant select, insert, update, delete on public.customer_wishlists to authenticated;
revoke all on public.customer_sessions from anon, authenticated;

-- Default enabled = false for new reviews & questions (moderation queue).
alter table public.reviews   alter column enabled set default false;
alter table public.questions alter column enabled set default false;

create or replace function public.submit_review(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, private, pg_catalog
as $$
declare
  v_hp       text := pg_catalog.btrim(coalesce(payload->>'website', ''));
  v_prod_id  uuid;
  v_name     text := pg_catalog.btrim(coalesce(payload->>'user_name', ''));
  v_rating   int  := coalesce((payload->>'rating')::int, 0);
  v_comment  text := pg_catalog.btrim(coalesce(payload->>'comment', ''));
  v_ip       text := private.caller_ip();
  v_id       uuid;
begin
  -- Honeypot silently succeeds without inserting spam.
  if pg_catalog.length(v_hp) > 0 then
    return jsonb_build_object('ok', true, 'moderated', true);
  end if;

  begin
    v_prod_id := (payload->>'product_id')::uuid;
  exception when others then
    raise exception 'invalid_product' using errcode = '22000';
  end;

  if not exists (select 1 from public.products where id = v_prod_id) then
    raise exception 'product_missing' using errcode = '22000';
  end if;
  if pg_catalog.length(v_name) < 2 or pg_catalog.length(v_name) > 80 then
    raise exception 'invalid_name' using errcode = '22000';
  end if;
  if v_rating < 1 or v_rating > 5 then
    raise exception 'invalid_rating' using errcode = '22000';
  end if;
  if pg_catalog.length(v_comment) < 2 or pg_catalog.length(v_comment) > 1500 then
    raise exception 'invalid_comment' using errcode = '22000';
  end if;

  if not private.check_rate_limit('rev:' || v_ip || ':' || v_prod_id::text, 2, 3600)
     or not private.check_rate_limit('rev_global:' || v_ip, 6, 3600) then
    raise exception 'rate_limit' using errcode = '22000';
  end if;

  insert into public.reviews (product_id, user_name, rating, comment, enabled)
  values (v_prod_id, v_name, v_rating, v_comment, false)
  returning id into v_id;

  return jsonb_build_object('ok', true, 'id', v_id, 'moderated', true);
end $$;
revoke all on function public.submit_review(jsonb) from public, anon, authenticated;
grant execute on function public.submit_review(jsonb) to anon, authenticated;

create or replace function public.submit_question(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, private, pg_catalog
as $$
declare
  v_hp      text := pg_catalog.btrim(coalesce(payload->>'website', ''));
  v_prod_id uuid;
  v_q       text := pg_catalog.btrim(coalesce(payload->>'question', ''));
  v_ip      text := private.caller_ip();
  v_id      uuid;
begin
  if pg_catalog.length(v_hp) > 0 then
    return jsonb_build_object('ok', true, 'moderated', true);
  end if;

  begin
    v_prod_id := (payload->>'product_id')::uuid;
  exception when others then
    raise exception 'invalid_product' using errcode = '22000';
  end;

  if not exists (select 1 from public.products where id = v_prod_id) then
    raise exception 'product_missing' using errcode = '22000';
  end if;
  if pg_catalog.length(v_q) < 5 or pg_catalog.length(v_q) > 1000 then
    raise exception 'invalid_question' using errcode = '22000';
  end if;

  if not private.check_rate_limit('q:' || v_ip || ':' || v_prod_id::text, 3, 3600)
     or not private.check_rate_limit('q_global:' || v_ip, 8, 3600) then
    raise exception 'rate_limit' using errcode = '22000';
  end if;

  insert into public.questions (product_id, question, answer, enabled)
  values (v_prod_id, v_q, null, false)
  returning id into v_id;

  return jsonb_build_object('ok', true, 'id', v_id, 'moderated', true);
end $$;
revoke all on function public.submit_question(jsonb) from public, anon, authenticated;
grant execute on function public.submit_question(jsonb) to anon, authenticated;

-- ---------- 9. Storage bucket hardening (5MB limit, strict MIME allowlist, no SVG) ----------
update storage.buckets
   set file_size_limit    = 5242880,
       allowed_mime_types = array['image/jpeg','image/png','image/webp','image/gif','image/avif']
 where id in ('products', 'banners');

update storage.buckets
   set file_size_limit    = 2097152,
       allowed_mime_types = array[
         'image/jpeg','image/png','image/webp','image/gif','image/avif',
         'image/x-icon','image/vnd.microsoft.icon'
       ]
 where id = 'branding';

-- ---------- 10. Secure One-Time Cryptographic First-Run Admin Claim ----------
create table if not exists private.setup_state (
  id                integer primary key default 1 check (id = 1),
  claim_secret_hash text,
  expires_at        timestamptz,
  claimed_at        timestamptz,
  claimed_by        uuid references auth.users(id) on delete set null
);
revoke all on table private.setup_state from public, anon, authenticated;

insert into private.setup_state (id) values (1) on conflict (id) do nothing;

-- Run ONLY from SQL Editor or `npm run setup` (service role / postgres). Never exposed to anon/auth!
create or replace function private.generate_admin_claim_secret(p_ttl_hours int default 24)
returns text
language plpgsql
security definer
set search_path = public, private, extensions, pg_catalog
as $$
declare
  v_admin_count int;
  v_secret      text;
begin
  select count(*) into v_admin_count from public.admins;
  if v_admin_count > 0 then
    raise exception 'admin_already_exists' using errcode = '42501';
  end if;

  v_secret := pg_catalog.encode(gen_random_bytes(32), 'hex');
  update private.setup_state
     set claim_secret_hash = private.sha256_hex(v_secret),
         expires_at        = pg_catalog.now() + pg_catalog.make_interval(hours => greatest(1, least(168, coalesce(p_ttl_hours, 24)))),
         claimed_at        = null,
         claimed_by        = null
   where id = 1;

  return v_secret;
end $$;
revoke all on function private.generate_admin_claim_secret(int) from public, anon, authenticated;

create or replace function public.is_setup_required()
returns boolean
language sql
security definer
stable
set search_path = public, private, pg_catalog
as $$
  select (select count(*) from public.admins) = 0
     and exists (
       select 1 from private.setup_state
        where id = 1
          and claim_secret_hash is not null
          and (expires_at is null or expires_at > pg_catalog.now())
     );
$$;
revoke all on function public.is_setup_required() from public, anon, authenticated;
grant execute on function public.is_setup_required() to anon, authenticated;

create or replace function public.claim_first_admin(p_secret text)
returns jsonb
language plpgsql
security definer
set search_path = public, private, extensions, pg_catalog
as $$
declare
  v_uid   uuid := auth.uid();
  v_state private.setup_state%rowtype;
  v_cnt   int;
  v_ip    text := private.caller_ip();
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'unauthenticated');
  end if;
  if not private.check_rate_limit('claim:' || v_ip, 5, 900) then
    return jsonb_build_object('ok', false, 'error', 'rate_limit');
  end if;

  select * into v_state from private.setup_state where id = 1 for update;
  select count(*) into v_cnt from public.admins;

  if v_cnt > 0 or v_state.claim_secret_hash is null then
    return jsonb_build_object('ok', false, 'error', 'setup_closed');
  end if;
  if v_state.expires_at is not null and v_state.expires_at <= pg_catalog.now() then
    return jsonb_build_object('ok', false, 'error', 'secret_expired');
  end if;
  if private.sha256_hex(pg_catalog.btrim(coalesce(p_secret, ''))) <> v_state.claim_secret_hash then
    return jsonb_build_object('ok', false, 'error', 'invalid_secret');
  end if;

  insert into public.admins (user_id) values (v_uid) on conflict do nothing;

  update private.setup_state
     set claim_secret_hash = null,
         expires_at        = null,
         claimed_at        = pg_catalog.now(),
         claimed_by        = v_uid
   where id = 1;

  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.claim_first_admin(text) from public, anon, authenticated;
grant execute on function public.claim_first_admin(text) to authenticated;

-- ---------- 11. Global REVOKE EXECUTE FROM PUBLIC on ALL public application functions ----------
-- Ensures zero leftover PUBLIC grants from migrations 001..029 (skipping extension-owned functions).
do $$
declare
  r record;
begin
  for r in
    select p.oid::regprocedure as sig, p.proname
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and not exists (
         select 1 from pg_depend d
          where d.objid = p.oid and d.deptype = 'e'
       )
  loop
    execute format('revoke execute on function %s from public', r.sig);
  end loop;
end $$;

-- Lock admin-only RPCs to `authenticated` ONLY (never `anon` or `public`).
do $$
declare
  r record;
begin
  for r in
    select p.oid::regprocedure as sig
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in (
         'admin_create_customer',
         'admin_mark_order_messages_read',
         'admin_reset_customer_password',
         'admin_send_order_message',
         'analytics_friction',
         'analytics_funnel',
         'analytics_overview',
         'analytics_purge',
         'claim_first_admin',
         'create_admin_order',
         'get_admin_unread_message_count',
         'get_dashboard_stats',
         'get_order_messages_for_admin',
         'get_pending_order_count',
         'list_customers',
         'search_customers',
         'send_test_email',
         'send_test_notification',
         'send_test_telegram',
         'update_admin_note',
         'update_order_charges',
         'update_order_pending',
         'update_order_status',
         'update_order_tracking_id'
       )
  loop
    execute format('revoke execute on function %s from anon', r.sig);
    execute format('grant execute on function %s to authenticated', r.sig);
  end loop;
end $$;

-- Harden admin_send_order_message with parent order row lock as well.
create or replace function public.admin_send_order_message(p_order_id uuid, p_body text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_body   text := pg_catalog.btrim(coalesce(p_body, ''));
  v_msg_id uuid;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if pg_catalog.length(v_body) < 1 or pg_catalog.length(v_body) > 1000 then
    raise exception 'invalid_message' using errcode = '22000';
  end if;

  perform 1 from public.orders where id = p_order_id for update;
  if not found then raise exception 'order_missing' using errcode = '22000'; end if;

  insert into public.order_messages (order_id, sender_role, sender_id, body, read_by_admin_at)
  values (p_order_id, 'admin', auth.uid(), v_body, pg_catalog.now())
  returning id into v_msg_id;

  return jsonb_build_object('ok', true, 'id', v_msg_id);
end $$;
revoke all on function public.admin_send_order_message(uuid, text) from public, anon, authenticated;
grant execute on function public.admin_send_order_message(uuid, text) to authenticated;
