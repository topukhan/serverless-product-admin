-- =====================================================================
-- 23 / Site content (About, Contact, Footer)
--   Singleton row keyed by id = 1. All admin-managed copy that the
--   storefront pulls via a single public RPC so customer pages can
--   render without any auth context.
-- =====================================================================

create table if not exists public.site_content (
  id                       integer primary key default 1,
  about_html               text,
  about_updated_at         timestamptz,
  contact_phone            text,
  contact_email            text,
  contact_address          text,
  contact_hours            text,
  contact_map_url          text,
  contact_external_url     text,
  contact_external_label   text,
  footer_tagline           text,
  footer_copyright         text,
  social_links             jsonb not null default '[]'::jsonb,
  footer_links             jsonb not null default '[]'::jsonb,
  updated_at               timestamptz not null default now(),
  constraint site_content_singleton check (id = 1)
);

insert into public.site_content (id) values (1) on conflict do nothing;

alter table public.site_content enable row level security;

do $$
declare r record;
begin
  for r in
    select policyname from pg_policies
    where schemaname = 'public' and tablename = 'site_content'
  loop
    execute format('drop policy if exists %I on public.site_content', r.policyname);
  end loop;
end $$;

create policy "site_content: admin all"
  on public.site_content for all
  using (public.is_admin()) with check (public.is_admin());

grant select, insert, update on public.site_content to authenticated;

-- Public read: everything except internal timestamps if you want to
-- hide them. Keeping them for now — they're harmless.
create or replace function public.get_site_content()
returns jsonb
language sql
security definer
stable
set search_path = public
as $$
  select to_jsonb(s) from public.site_content s where s.id = 1;
$$;
grant execute on function public.get_site_content() to anon, authenticated;
