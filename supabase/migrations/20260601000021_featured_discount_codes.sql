-- =====================================================================
-- 21 / Feature flag for promotable discount codes
--   Adds:
--     - discount_codes.featured     : show in public banners
--     - discount_codes.description  : marketing copy displayed in banners
--   Public RPC:
--     - get_featured_codes()        : active, in-window, featured only
-- =====================================================================

alter table public.discount_codes
  add column if not exists featured    boolean not null default false,
  add column if not exists description text;

create index if not exists idx_discount_codes_featured
  on public.discount_codes (featured) where featured;

create or replace function public.get_featured_codes()
returns jsonb
language sql
security definer
stable
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'code', code,
    'type', type,
    'value', value,
    'min_subtotal', min_subtotal,
    'description', description,
    'valid_until', valid_until
  ) order by created_at desc), '[]'::jsonb)
  from public.discount_codes
  where featured
    and active
    and (valid_from  is null or now() >= valid_from)
    and (valid_until is null or now() <= valid_until);
$$;
grant execute on function public.get_featured_codes() to anon, authenticated;
