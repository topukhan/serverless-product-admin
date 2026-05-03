-- =====================================================================
-- 27 / Storefront features batch
--   - Top "Call/WhatsApp" bar settings (admin-managed strip above header)
--   - Products-per-page setting for catalog pagination
--   - 'minimal' added to product_card_layout choices
--   - customer_wishlists table for logged-in wishlist persistence
-- =====================================================================

-- Top bar
alter table public.settings
  add column if not exists top_bar_enabled      boolean not null default false,
  add column if not exists top_bar_phone        text,
  add column if not exists top_bar_button_label text,
  add column if not exists top_bar_button_url   text;

-- Pagination
alter table public.settings
  add column if not exists products_per_page int not null default 12;
alter table public.settings
  drop constraint if exists settings_products_per_page_chk;
alter table public.settings
  add constraint settings_products_per_page_chk
    check (products_per_page between 4 and 200);

-- Allow 'minimal' product card layout
alter table public.settings
  drop constraint if exists settings_product_card_layout_chk;
alter table public.settings
  add constraint settings_product_card_layout_chk
    check (product_card_layout in ('compact','standard','spotlight','minimal'));

-- =====================================================================
-- customer_wishlists
--   One row per (customer_account, product). Only logged-in customers.
--   RPCs cover add/remove/list/merge so we never grant direct table access.
-- =====================================================================
create table if not exists public.customer_wishlists (
  customer_id uuid not null references public.customer_accounts(id) on delete cascade,
  product_id  uuid not null references public.products(id)          on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (customer_id, product_id)
);
create index if not exists idx_customer_wishlists_customer on public.customer_wishlists (customer_id);

alter table public.customer_wishlists enable row level security;

do $$ declare r record; begin
  for r in select policyname from pg_policies
           where schemaname = 'public' and tablename = 'customer_wishlists'
  loop execute format('drop policy if exists %I on public.customer_wishlists', r.policyname); end loop;
end $$;

create policy "customer_wishlists: admin all"
  on public.customer_wishlists for all
  using (public.is_admin()) with check (public.is_admin());

-- ---------- RPC: list wishlist (returns product rows) ----------
create or replace function public.get_my_wishlist(p_token uuid)
returns setof public.products
language plpgsql
security definer
stable
set search_path = public
as $$
declare v_id uuid := public._resolve_customer_token(p_token);
begin
  if v_id is null then return; end if;
  return query
    select p.*
      from public.products p
      join public.customer_wishlists w on w.product_id = p.id
     where w.customer_id = v_id
     order by w.created_at desc;
end $$;
grant execute on function public.get_my_wishlist(uuid) to anon, authenticated;

-- ---------- RPC: add to wishlist ----------
create or replace function public.wishlist_add(p_token uuid, p_product_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare v_id uuid := public._resolve_customer_token(p_token);
begin
  if v_id is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  insert into public.customer_wishlists (customer_id, product_id)
  values (v_id, p_product_id)
  on conflict do nothing;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.wishlist_add(uuid, uuid) to anon, authenticated;

-- ---------- RPC: remove from wishlist ----------
create or replace function public.wishlist_remove(p_token uuid, p_product_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare v_id uuid := public._resolve_customer_token(p_token);
begin
  if v_id is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  delete from public.customer_wishlists
   where customer_id = v_id and product_id = p_product_id;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.wishlist_remove(uuid, uuid) to anon, authenticated;

-- ---------- RPC: merge a guest's local wishlist on login ----------
create or replace function public.wishlist_merge(p_token uuid, p_product_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare v_id uuid := public._resolve_customer_token(p_token);
begin
  if v_id is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  if p_product_ids is null or array_length(p_product_ids, 1) is null then
    return jsonb_build_object('ok', true, 'added', 0);
  end if;
  insert into public.customer_wishlists (customer_id, product_id)
  select v_id, pid
    from unnest(p_product_ids) as pid
    join public.products p on p.id = pid
  on conflict do nothing;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.wishlist_merge(uuid, uuid[]) to anon, authenticated;
