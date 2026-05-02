-- =====================================================================
-- 24 / Product card layout selector
--   Adds a settings column the admin can flip to change how products
--   render across the storefront. Three valid values:
--     - compact   : dense grid, inline icon buttons
--     - standard  : balanced default (existing look)
--     - spotlight : editorial hero cards with full-width CTA
-- =====================================================================

alter table public.settings
  add column if not exists product_card_layout text not null default 'standard';

alter table public.settings
  drop constraint if exists settings_product_card_layout_chk;
alter table public.settings
  add constraint settings_product_card_layout_chk
    check (product_card_layout in ('compact','standard','spotlight'));
