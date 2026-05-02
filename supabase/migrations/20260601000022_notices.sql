-- =====================================================================
-- 22 / Notices (admin-authored announcements)
--   A flexible alert/announcement system separate from promo banners.
--   Admins compose a message with a style + placement + optional CTA;
--   the storefront renders the right form factor at the right spot.
--
--   - style       : 'strip' | 'card' | 'modal'
--   - placements  : subset of {top_global, home_below_nav, home_modal,
--                              product_detail}
--   - tone        : 'primary' | 'info' | 'warning' | 'success' | 'neutral'
--   - cta_kind    : 'none' | 'product' | 'category' | 'url'
--   - cta_target  : product_id (uuid as text) | category slug | full URL
-- =====================================================================

create table if not exists public.notices (
  id           uuid primary key default gen_random_uuid(),
  title        text,
  body         text not null,
  style        text not null check (style in ('strip','card','modal')),
  marquee      boolean not null default false,
  placements   text[] not null default '{}'::text[],
  tone         text not null default 'primary'
                check (tone in ('primary','info','warning','success','neutral')),
  starts_at    timestamptz,
  ends_at      timestamptz,
  cta_kind     text not null default 'none'
                check (cta_kind in ('none','product','category','url')),
  cta_label    text,
  cta_target   text,
  closeable    boolean not null default true,
  active       boolean not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint notices_window check (ends_at is null or starts_at is null or ends_at > starts_at),
  -- marquee only makes sense on strips
  constraint notices_marquee_only_strip check (not marquee or style = 'strip'),
  -- top_global placement only valid for strip style
  constraint notices_top_global_strip_only
    check (not ('top_global' = any(placements)) or style = 'strip'),
  -- home_modal placement only valid for modal style
  constraint notices_home_modal_modal_only
    check (not ('home_modal' = any(placements)) or style = 'modal')
);

create index if not exists idx_notices_active on public.notices (active) where active;

alter table public.notices enable row level security;

do $$
declare r record;
begin
  for r in
    select policyname from pg_policies
    where schemaname = 'public' and tablename = 'notices'
  loop
    execute format('drop policy if exists %I on public.notices', r.policyname);
  end loop;
end $$;

create policy "notices: admin all"
  on public.notices for all
  using (public.is_admin()) with check (public.is_admin());

grant select, insert, update, delete on public.notices to authenticated;

-- Public RPC: callers pass the placement string for the surface they're
-- about to render. Only active, currently-in-window notices come back.
create or replace function public.get_active_notices(p_placement text)
returns jsonb
language sql
security definer
stable
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', id,
    'title', title,
    'body', body,
    'style', style,
    'marquee', marquee,
    'tone', tone,
    'cta_kind', cta_kind,
    'cta_label', cta_label,
    'cta_target', cta_target,
    'closeable', closeable
  ) order by created_at desc), '[]'::jsonb)
  from public.notices
  where active
    and p_placement = any(placements)
    and (starts_at is null or now() >= starts_at)
    and (ends_at   is null or now() <= ends_at);
$$;
grant execute on function public.get_active_notices(text) to anon, authenticated;
