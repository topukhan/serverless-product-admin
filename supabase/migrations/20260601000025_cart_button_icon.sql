-- =====================================================================
-- 25 / Cart button icon
--   Lets the admin pick which glyph the inline / floating "add to cart"
--   button shows. Affects every product card variant that surfaces an
--   icon-only add button.
--     - plus : neutral '+' (current default, fits busy layouts)
--     - cart : actual shopping-cart icon (clearer affordance)
-- =====================================================================

alter table public.settings
  add column if not exists cart_button_icon text not null default 'cart';

alter table public.settings
  drop constraint if exists settings_cart_button_icon_chk;
alter table public.settings
  add constraint settings_cart_button_icon_chk
    check (cart_button_icon in ('plus','cart'));
