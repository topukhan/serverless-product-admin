-- =====================================================================
-- 31 / Gate 1 — Secure Order Tracking & Hardened Notifications (1A)
--   1. Eliminate unauthenticated sequential PII dump (`get_order_view`)
--   2. High-entropy `tracking_token_hash` + minimal tracking projections:
--        - `track_order_by_token(p_token text)`
--        - `lookup_order_status(p_query text, p_phone text)`
--   3. Move notification secrets to `private.notification_secrets`
--      (write-only admin RPC, never returned to browser!)
--   4. Add `public.notification_outbox` for delivery logging & diagnostics
--   5. Move send_telegram / send_email / notify_admins + triggers to `private`
--      with strict HTML escaping and admin-order suppression
--   6. Add `public.get_system_health()` admin diagnostics RPC
-- =====================================================================

-- ---------- 1. Order tracking token columns ----------
alter table public.orders
  add column if not exists tracking_token_hash       text,
  add column if not exists tracking_token_expires_at timestamptz;

create unique index if not exists ux_orders_tracking_token_hash
  on public.orders (tracking_token_hash) where tracking_token_hash is not null;

-- Revoke anonymous access to legacy unauthenticated PII-leaking RPCs!
drop function if exists public.get_order_view(text);
drop function if exists public.find_order_lookup(text);

-- Helper: mask phone number for public tracking responses (e.g. 017****5678).
create or replace function private.mask_phone(p_phone text)
returns text
language plpgsql
immutable
set search_path = pg_catalog
as $$
declare
  v_clean text := pg_catalog.btrim(coalesce(p_phone, ''));
  v_len   int  := pg_catalog.length(v_clean);
begin
  if v_len <= 4 then return '****'; end if;
  if v_len <= 7 then return pg_catalog.left(v_clean, 2) || '****' || pg_catalog.right(v_clean, 2); end if;
  return pg_catalog.left(v_clean, 3) || pg_catalog.repeat('*', v_len - 7) || pg_catalog.right(v_clean, 4);
end $$;
revoke all on function private.mask_phone(text) from public, anon, authenticated;

-- Helper: minimal public tracking projection (NO full address, NO internal order UUID, NO raw phone).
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

  return jsonb_build_object(
    'order_number',   v_order.order_number,
    'status',         v_order.status,
    'customer_name',  v_order.customer_name,
    'masked_phone',   private.mask_phone(v_order.customer_phone),
    'delivery_zone',  v_order.delivery_zone,
    'subtotal',       v_order.subtotal,
    'discount_amount',v_order.discount_amount,
    'charge_amount',  v_order.charge_amount,
    'total_amount',   v_order.total_amount,
    'tracking_id',    v_order.tracking_id,
    'placed_at',      v_order.placed_at,
    'updated_at',     v_order.updated_at,
    'items',          v_items,
    'events',         v_events
  );
end $$;
revoke all on function private.build_public_order_projection(public.orders) from public, anon, authenticated;

-- Public RPC 1: track_order_by_token(p_token) — high-entropy token lookup.
create or replace function public.track_order_by_token(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, private, extensions, pg_catalog
as $$
declare
  v_ip    text := private.caller_ip();
  v_hash  text;
  v_order public.orders%rowtype;
begin
  if not private.check_rate_limit('track_tok:' || v_ip, 30, 300) then
    raise exception 'rate_limit' using errcode = '22000';
  end if;
  if p_token is null or pg_catalog.length(pg_catalog.btrim(p_token)) < 32 then
    return null;
  end if;

  v_hash := private.sha256_hex(pg_catalog.btrim(p_token));
  select * into v_order
    from public.orders
   where tracking_token_hash = v_hash
     and (tracking_token_expires_at is null or tracking_token_expires_at > pg_catalog.now());
  if not found then return null; end if;

  return private.build_public_order_projection(v_order);
end $$;
revoke all on function public.track_order_by_token(text) from public, anon, authenticated;
grant execute on function public.track_order_by_token(text) to anon, authenticated;

-- Public RPC 2: lookup_order_status(p_query, p_phone) — order_number or courier tracking_id + phone verification.
create or replace function public.lookup_order_status(p_query text, p_phone text)
returns jsonb
language plpgsql
security definer
set search_path = public, private, pg_catalog
as $$
declare
  v_ip    text := private.caller_ip();
  v_q     text := pg_catalog.btrim(coalesce(p_query, ''));
  v_phone text := private.normalise_phone(p_phone);
  v_order public.orders%rowtype;
begin
  if not private.check_rate_limit('track_q:' || v_ip, 15, 300) then
    raise exception 'rate_limit' using errcode = '22000';
  end if;
  if pg_catalog.length(v_q) < 4 or v_phone is null or pg_catalog.length(v_phone) < 7 then
    return null;
  end if;

  select * into v_order
    from public.orders
   where (pg_catalog.upper(order_number) = pg_catalog.upper(v_q) or tracking_id = v_q)
     and private.normalise_phone(customer_phone) = v_phone
   order by placed_at desc
   limit 1;

  if not found then return null; end if;
  return private.build_public_order_projection(v_order);
end $$;
revoke all on function public.lookup_order_status(text, text) from public, anon, authenticated;
grant execute on function public.lookup_order_status(text, text) to anon, authenticated;

-- ---------- 2. Write-Only Notification Secrets + Outbox ----------
create table if not exists private.notification_secrets (
  id                 integer primary key default 1 check (id = 1),
  telegram_bot_token text,
  email_api_key      text,
  updated_at         timestamptz not null default now()
);
revoke all on table private.notification_secrets from public, anon, authenticated;

insert into private.notification_secrets (id, telegram_bot_token, email_api_key)
select 1,
       nullif(pg_catalog.btrim(coalesce(telegram_bot_token, '')), ''),
       nullif(pg_catalog.btrim(coalesce(email_api_key, '')), '')
  from public.notification_config
 where id = 1
on conflict (id) do update
  set telegram_bot_token = coalesce(private.notification_secrets.telegram_bot_token, excluded.telegram_bot_token),
      email_api_key      = coalesce(private.notification_secrets.email_api_key, excluded.email_api_key);

-- Add safe boolean indicators on notification_config and wipe plaintext secret columns.
alter table public.notification_config
  add column if not exists has_telegram_token boolean not null default false,
  add column if not exists has_email_api_key  boolean not null default false;

update public.notification_config c
   set has_telegram_token = (s.telegram_bot_token is not null and pg_catalog.length(s.telegram_bot_token) > 0),
       has_email_api_key  = (s.email_api_key is not null and pg_catalog.length(s.email_api_key) > 0),
       telegram_bot_token = null,
       email_api_key      = null
  from private.notification_secrets s
 where c.id = 1 and s.id = 1;

-- Prevent direct table reads of notification_config; admin UI reads/writes via SECURITY DEFINER RPCs.
revoke select, insert, update, delete on public.notification_config from anon, authenticated;

-- Notification outbox for observable delivery status & admin diagnostics.
create table if not exists public.notification_outbox (
  id                uuid primary key default gen_random_uuid(),
  event_type        text not null,
  channel           text not null check (channel in ('telegram', 'email')),
  status            text not null default 'queued' check (status in ('queued', 'sent', 'failed', 'skipped')),
  attempts          integer not null default 1,
  pg_net_request_id bigint,
  subject           text,
  last_error        text,
  created_at        timestamptz not null default now()
);
create index if not exists idx_notification_outbox_created
  on public.notification_outbox (created_at desc);

alter table public.notification_outbox enable row level security;
drop policy if exists "notification_outbox: admin read" on public.notification_outbox;
create policy "notification_outbox: admin read"
  on public.notification_outbox for select
  using ((select public.is_admin()));
revoke all on table public.notification_outbox from public, anon, authenticated;
grant select on public.notification_outbox to authenticated;

-- Admin RPC: write-only secret update + safe settings read.
create or replace function public.get_notification_settings()
returns jsonb
language plpgsql
security definer
stable
set search_path = public, private, pg_catalog
as $$
declare
  v_cfg public.notification_config%rowtype;
  v_sec private.notification_secrets%rowtype;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into v_cfg from public.notification_config where id = 1;
  select * into v_sec from private.notification_secrets where id = 1;

  return jsonb_build_object(
    'enabled',             v_cfg.enabled,
    'telegram_enabled',    v_cfg.telegram_enabled,
    'telegram_chat_id',    v_cfg.telegram_chat_id,
    'has_telegram_token',  (v_sec.telegram_bot_token is not null and pg_catalog.length(v_sec.telegram_bot_token) > 0),
    'email_enabled',       v_cfg.email_enabled,
    'email_from',          v_cfg.email_from,
    'email_to',            v_cfg.email_to,
    'has_email_api_key',   (v_sec.email_api_key is not null and pg_catalog.length(v_sec.email_api_key) > 0),
    'notify_on_order',     v_cfg.notify_on_order,
    'notify_on_question',  v_cfg.notify_on_question,
    'notify_on_review',    v_cfg.notify_on_review,
    'site_url',            v_cfg.site_url,
    'updated_at',          v_cfg.updated_at
  );
end $$;
revoke all on function public.get_notification_settings() from public, anon, authenticated;
grant execute on function public.get_notification_settings() to authenticated;

create or replace function public.update_notification_settings(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, private, pg_catalog
as $$
declare
  v_tg_tok  text;
  v_em_key  text;
  v_clear_tg boolean := coalesce((payload->>'clear_telegram_token')::boolean, false)
                        or (payload ? 'telegram_bot_token' and pg_catalog.btrim(coalesce(payload->>'telegram_bot_token', '')) = '');
  v_clear_em boolean := coalesce((payload->>'clear_email_api_key')::boolean, false)
                        or (payload ? 'email_api_key' and pg_catalog.btrim(coalesce(payload->>'email_api_key', '')) = '');
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;

  v_tg_tok := nullif(pg_catalog.btrim(coalesce(payload->>'telegram_bot_token', '')), '');
  v_em_key := nullif(pg_catalog.btrim(coalesce(payload->>'email_api_key', '')), '');

  -- Validate Telegram bot token format to prevent URL path injection.
  if v_tg_tok is not null and v_tg_tok !~ '^[0-9]+:[A-Za-z0-9_-]{20,}$' then
    raise exception 'invalid_telegram_token' using errcode = '22000';
  end if;

  insert into private.notification_secrets (id) values (1) on conflict (id) do nothing;

  if v_clear_tg then
    update private.notification_secrets set telegram_bot_token = null, updated_at = pg_catalog.now() where id = 1;
  elsif v_tg_tok is not null then
    update private.notification_secrets set telegram_bot_token = v_tg_tok, updated_at = pg_catalog.now() where id = 1;
  end if;

  if v_clear_em then
    update private.notification_secrets set email_api_key = null, updated_at = pg_catalog.now() where id = 1;
  elsif v_em_key is not null then
    update private.notification_secrets set email_api_key = v_em_key, updated_at = pg_catalog.now() where id = 1;
  end if;

  update public.notification_config c
     set enabled            = coalesce((payload->>'enabled')::boolean, c.enabled),
         telegram_enabled   = coalesce((payload->>'telegram_enabled')::boolean, c.telegram_enabled),
         telegram_chat_id   = case when payload ? 'telegram_chat_id' then nullif(pg_catalog.btrim(coalesce(payload->>'telegram_chat_id','')), '') else c.telegram_chat_id end,
         email_enabled      = coalesce((payload->>'email_enabled')::boolean, c.email_enabled),
         email_from         = case when payload ? 'email_from' then nullif(pg_catalog.btrim(coalesce(payload->>'email_from','')), '') else c.email_from end,
         email_to           = case when payload ? 'email_to' then nullif(pg_catalog.btrim(coalesce(payload->>'email_to','')), '') else c.email_to end,
         notify_on_order    = coalesce((payload->>'notify_on_order')::boolean, c.notify_on_order),
         notify_on_question = coalesce((payload->>'notify_on_question')::boolean, c.notify_on_question),
         notify_on_review   = coalesce((payload->>'notify_on_review')::boolean, c.notify_on_review),
         site_url           = case when payload ? 'site_url' then nullif(pg_catalog.btrim(coalesce(payload->>'site_url','')), '') else c.site_url end,
         has_telegram_token = exists (select 1 from private.notification_secrets s where s.id = 1 and s.telegram_bot_token is not null),
         has_email_api_key  = exists (select 1 from private.notification_secrets s where s.id = 1 and s.email_api_key is not null),
         telegram_bot_token = null,
         email_api_key      = null,
         updated_at         = pg_catalog.now()
   where c.id = 1;

  return public.get_notification_settings();
end $$;
revoke all on function public.update_notification_settings(jsonb) from public, anon, authenticated;
grant execute on function public.update_notification_settings(jsonb) to authenticated;

-- ---------- 3. Drop exposed public notification dispatchers; move to private ----------
drop trigger if exists trg_notify_new_order    on public.orders;
drop trigger if exists trg_notify_new_question on public.questions;
drop trigger if exists trg_notify_new_review   on public.reviews;

drop function if exists public.notify_new_order();
drop function if exists public.notify_new_question();
drop function if exists public.notify_new_review();
drop function if exists public.notify_admins(text, text);
drop function if exists public.send_telegram(text);
drop function if exists public.send_email(text, text);

create or replace function private.send_telegram(p_text text, p_event_type text default 'general')
returns void
language plpgsql
security definer
set search_path = public, private, net, extensions, pg_catalog
as $$
declare
  v_token   text;
  v_chat    text;
  v_enabled boolean;
  v_tg_on   boolean;
  v_req_id  bigint;
begin
  select c.telegram_chat_id, c.enabled, c.telegram_enabled, s.telegram_bot_token
    into v_chat, v_enabled, v_tg_on, v_token
    from public.notification_config c
    left join private.notification_secrets s on s.id = 1
   where c.id = 1;

  if not coalesce(v_enabled, false)
     or not coalesce(v_tg_on, true)
     or v_token is null or v_chat is null
     or pg_catalog.length(pg_catalog.btrim(v_token)) = 0
     or pg_catalog.length(pg_catalog.btrim(v_chat))  = 0 then
    return;
  end if;

  select net.http_post(
    url     := 'https://api.telegram.org/bot' || v_token || '/sendMessage',
    body    := jsonb_build_object(
                 'chat_id', v_chat,
                 'text',    p_text,
                 'parse_mode', 'HTML',
                 'disable_web_page_preview', true
               ),
    headers := jsonb_build_object('Content-Type', 'application/json')
  ) into v_req_id;

  insert into public.notification_outbox (event_type, channel, status, pg_net_request_id, subject)
  values (p_event_type, 'telegram', 'queued', v_req_id, pg_catalog.left(p_text, 120));
exception when others then
  insert into public.notification_outbox (event_type, channel, status, subject, last_error)
  values (p_event_type, 'telegram', 'failed', pg_catalog.left(p_text, 120), pg_catalog.left(sqlerrm, 500));
end $$;
revoke all on function private.send_telegram(text, text) from public, anon, authenticated;

create or replace function private.send_email(p_subject text, p_text text, p_event_type text default 'general')
returns void
language plpgsql
security definer
set search_path = public, private, net, extensions, pg_catalog
as $$
declare
  v_cfg    public.notification_config%rowtype;
  v_key    text;
  v_from   text;
  v_req_id bigint;
begin
  select * into v_cfg from public.notification_config where id = 1;
  select email_api_key into v_key from private.notification_secrets where id = 1;

  if not coalesce(v_cfg.enabled, false) or not coalesce(v_cfg.email_enabled, false) then return; end if;
  if v_key is null or pg_catalog.length(pg_catalog.btrim(v_key)) = 0
     or v_cfg.email_to is null or pg_catalog.length(pg_catalog.btrim(v_cfg.email_to)) = 0 then
    return;
  end if;

  v_from := coalesce(nullif(pg_catalog.btrim(v_cfg.email_from), ''), 'onboarding@resend.dev');

  select net.http_post(
    url     := 'https://api.resend.com/emails',
    body    := jsonb_build_object(
                 'from',    v_from,
                 'to',      jsonb_build_array(v_cfg.email_to),
                 'subject', p_subject,
                 'text',    p_text
               ),
    headers := jsonb_build_object(
                 'Content-Type',  'application/json',
                 'Authorization', 'Bearer ' || v_key
               )
  ) into v_req_id;

  insert into public.notification_outbox (event_type, channel, status, pg_net_request_id, subject)
  values (p_event_type, 'email', 'queued', v_req_id, pg_catalog.left(p_subject, 120));
exception when others then
  insert into public.notification_outbox (event_type, channel, status, subject, last_error)
  values (p_event_type, 'email', 'failed', pg_catalog.left(p_subject, 120), pg_catalog.left(sqlerrm, 500));
end $$;
revoke all on function private.send_email(text, text, text) from public, anon, authenticated;

create or replace function private.notify_admins(p_subject text, p_body text, p_event_type text default 'general')
returns void
language plpgsql
security definer
set search_path = private, pg_catalog
as $$
begin
  perform private.send_telegram(
    '<b>' || private.html_escape(p_subject) || '</b>' || E'\n\n' || private.html_escape(p_body),
    p_event_type
  );
  perform private.send_email(p_subject, p_body, p_event_type);
exception when others then
  raise notice 'notify_admins failed: %', sqlerrm;
end $$;
revoke all on function private.notify_admins(text, text, text) from public, anon, authenticated;

-- Rewire Admin Test RPCs to call private dispatchers.
create or replace function public.send_test_telegram()
returns void
language plpgsql
security definer
set search_path = public, private, pg_catalog
as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  perform private.send_telegram(
    '✅ <b>Test from your store</b>' || E'\n' || 'Telegram alerts are wired up correctly.',
    'test'
  );
end $$;
revoke all on function public.send_test_telegram() from public, anon, authenticated;
grant execute on function public.send_test_telegram() to authenticated;

create or replace function public.send_test_email()
returns void
language plpgsql
security definer
set search_path = public, private, pg_catalog
as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  perform private.send_email(
    'Test notification from your store',
    'If you can read this, email alerts are wired up correctly.',
    'test'
  );
end $$;
revoke all on function public.send_test_email() from public, anon, authenticated;
grant execute on function public.send_test_email() to authenticated;

create or replace function public.send_test_notification()
returns void
language plpgsql
security definer
set search_path = public, private, pg_catalog
as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  perform private.send_telegram('✅ Test notification (combined).', 'test');
  perform private.send_email('Test notification', 'Combined test.', 'test');
end $$;
revoke all on function public.send_test_notification() from public, anon, authenticated;
grant execute on function public.send_test_notification() to authenticated;

-- Private trigger functions (skip admin-created orders; HTML-safe; minimal PII).
create or replace function private.notify_new_order()
returns trigger
language plpgsql
security definer
set search_path = public, private, pg_catalog
as $$
declare
  v_cfg     public.notification_config%rowtype;
  v_subject text;
  v_body    text;
  v_link    text;
  v_code    text;
begin
  if coalesce(new.source, 'customer') = 'admin' then
    return new;
  end if;

  select * into v_cfg from public.notification_config where id = 1;
  if not coalesce(v_cfg.enabled, false) or not coalesce(v_cfg.notify_on_order, false) then
    return new;
  end if;

  v_subject := '🛒 New order ' || coalesce(new.order_number, '?');
  v_link := case
    when v_cfg.site_url is not null and pg_catalog.length(pg_catalog.btrim(v_cfg.site_url)) > 0
      then pg_catalog.rtrim(pg_catalog.btrim(v_cfg.site_url), '/') || '/admin/orders/' || new.id::text
    else null
  end;

  if new.discount_code_id is not null then
    select code into v_code from public.discount_codes where id = new.discount_code_id;
  end if;

  v_body :=
    'Order: '    || coalesce(new.order_number, '?') || E'\n' ||
    'Customer: ' || coalesce(new.customer_name, '?') || E'\n' ||
    'Phone: '    || private.mask_phone(new.customer_phone) || E'\n' ||
    'Subtotal: ৳' || coalesce(new.subtotal::text, '0');
  if coalesce(new.discount_amount, 0) > 0 then
    v_body := v_body || E'\n' || 'Discount: -৳' || new.discount_amount::text
              || coalesce(' (' || v_code || ')', '');
  end if;
  v_body := v_body || E'\n' || 'Total: ৳' || coalesce(new.total_amount::text, '0');
  if v_link is not null then
    v_body := v_body || E'\n\n' || 'Open in Admin: ' || v_link;
  end if;

  perform private.notify_admins(v_subject, v_body, 'order');
  return new;
exception when others then
  raise notice 'notify_new_order failed: %', sqlerrm;
  return new;
end $$;
revoke all on function private.notify_new_order() from public, anon, authenticated;

create trigger trg_notify_new_order
  after insert on public.orders
  for each row execute function private.notify_new_order();

create or replace function private.notify_new_question()
returns trigger
language plpgsql
security definer
set search_path = public, private, pg_catalog
as $$
declare
  v_cfg   public.notification_config%rowtype;
  v_pname text;
begin
  select * into v_cfg from public.notification_config where id = 1;
  if not coalesce(v_cfg.enabled, false) or not coalesce(v_cfg.notify_on_question, false) then
    return new;
  end if;
  select name into v_pname from public.products where id = new.product_id;
  perform private.notify_admins(
    '❓ New question (pending review) on ' || coalesce(v_pname, 'a product'),
    'Product: ' || coalesce(v_pname, '(unknown)') || E'\n' || 'Q: ' || pg_catalog.left(coalesce(new.question, ''), 500),
    'question'
  );
  return new;
exception when others then
  return new;
end $$;
revoke all on function private.notify_new_question() from public, anon, authenticated;

create trigger trg_notify_new_question
  after insert on public.questions
  for each row execute function private.notify_new_question();

create or replace function private.notify_new_review()
returns trigger
language plpgsql
security definer
set search_path = public, private, pg_catalog
as $$
declare
  v_cfg   public.notification_config%rowtype;
  v_pname text;
begin
  select * into v_cfg from public.notification_config where id = 1;
  if not coalesce(v_cfg.enabled, false) or not coalesce(v_cfg.notify_on_review, false) then
    return new;
  end if;
  select name into v_pname from public.products where id = new.product_id;
  perform private.notify_admins(
    '⭐ New review (' || new.rating || '/5, pending approval) on ' || coalesce(v_pname, 'a product'),
    'Product: ' || coalesce(v_pname, '(unknown)') || E'\n' ||
    'By: ' || coalesce(new.user_name, '?') || E'\n\n' ||
    pg_catalog.left(coalesce(new.comment, ''), 600),
    'review'
  );
  return new;
exception when others then
  return new;
end $$;
revoke all on function private.notify_new_review() from public, anon, authenticated;

create trigger trg_notify_new_review
  after insert on public.reviews
  for each row execute function private.notify_new_review();

-- ---------- 4. Admin System Health RPC ----------
create or replace function public.get_system_health()
returns jsonb
language plpgsql
security definer
stable
set search_path = public, private, pg_catalog
as $$
declare
  v_failed_notifs jsonb;
  v_recent_outbox jsonb;
  v_failed_24h    int;
  v_buckets       jsonb;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;

  select count(*)::int into v_failed_24h
    from public.notification_outbox
   where status = 'failed'
     and created_at >= pg_catalog.now() - interval '24 hours';

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', id, 'event_type', event_type, 'channel', channel,
    'status', status, 'subject', subject, 'last_error', last_error, 'created_at', created_at
  ) order by created_at desc), '[]'::jsonb)
  into v_failed_notifs
  from (
    select * from public.notification_outbox
     where status = 'failed'
     order by created_at desc limit 10
  ) t;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', id, 'event_type', event_type, 'channel', channel,
    'status', status, 'subject', subject, 'last_error', last_error, 'created_at', created_at
  ) order by created_at desc), '[]'::jsonb)
  into v_recent_outbox
  from (
    select * from public.notification_outbox
     order by created_at desc limit 15
  ) t;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', id, 'public', public, 'file_size_limit', file_size_limit
  ) order by id), '[]'::jsonb)
  into v_buckets
  from storage.buckets
  where id in ('products', 'branding', 'banners');

  return jsonb_build_object(
    'ok',                       true,
    'checked_at',               pg_catalog.now(),
    'products_count',           (select count(*)::int from public.products),
    'orders_count',             (select count(*)::int from public.orders),
    'pending_reviews',          (select count(*)::int from public.reviews where enabled = false),
    'pending_questions',        (select count(*)::int from public.questions where enabled = false),
    'failed_notifications_24h', v_failed_24h,
    'recent_outbox',            v_recent_outbox,
    'recent_notif_errors',      v_failed_notifs,
    'buckets',                  v_buckets
  );
end $$;
revoke all on function public.get_system_health() from public, anon, authenticated;
grant execute on function public.get_system_health() to authenticated;
