-- =============================================================================
-- Migration 034: Gate 4 Merchant MVP Features
--   - Clean product URLs (`products.slug` + unique index + auto-slug trigger)
--   - Curated homepage merchandising (`products.is_featured`, `products.is_published`)
--   - Enforce `is_published = true` in public products RLS policy
--   - Storefront language (`settings.storefront_lang`: 'en' | 'bn')
--   - Optional Facebook Pixel ID (`settings.fb_pixel_id`)
--   - Manual advance payment config (`settings.manual_payment_config`: bKash/Nagad/Rocket)
-- =============================================================================

-- 1. Products columns ---------------------------------------------------------

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS slug text,
  ADD COLUMN IF NOT EXISTS is_featured boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_published boolean NOT NULL DEFAULT true;

-- Helper: turn text into a lowercase URL-safe slug.
CREATE OR REPLACE FUNCTION private.slugify(input text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog
AS $$
  SELECT trim(both '-' from regexp_replace(
    regexp_replace(lower(coalesce(input, '')), '[^a-z0-9]+', '-', 'g'),
    '-{2,}', '-', 'g'
  ));
$$;
REVOKE ALL ON FUNCTION private.slugify(text) FROM PUBLIC, anon, authenticated;

-- Backfill slugs for existing products cleanly without collisions.
DO $$
DECLARE
  r record;
  base_slug text;
  candidate text;
  suffix int;
BEGIN
  FOR r IN
    SELECT id, name, slug
    FROM public.products
    WHERE slug IS NULL OR btrim(slug) = ''
    ORDER BY created_at ASC, id ASC
  LOOP
    base_slug := private.slugify(r.name);
    IF base_slug IS NULL OR base_slug = '' THEN
      base_slug := 'product-' || left(r.id::text, 8);
    END IF;
    base_slug := left(base_slug, 100);
    candidate := base_slug;
    suffix := 2;

    WHILE EXISTS (SELECT 1 FROM public.products WHERE slug = candidate AND id <> r.id) LOOP
      candidate := left(base_slug, 90) || '-' || left(r.id::text, 6);
      IF EXISTS (SELECT 1 FROM public.products WHERE slug = candidate AND id <> r.id) THEN
        candidate := left(base_slug, 85) || '-' || suffix::text;
        suffix := suffix + 1;
      END IF;
    END LOOP;

    UPDATE public.products SET slug = candidate WHERE id = r.id;
  END LOOP;
END;
$$;

-- Trigger to auto-generate / normalize unique slug on insert or update.
CREATE OR REPLACE FUNCTION private.ensure_product_slug()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, pg_catalog
AS $$
DECLARE
  base_slug text;
  candidate text;
  suffix int := 2;
BEGIN
  IF NEW.slug IS NULL OR btrim(NEW.slug) = '' THEN
    base_slug := private.slugify(NEW.name);
  ELSE
    base_slug := private.slugify(NEW.slug);
  END IF;

  IF base_slug IS NULL OR base_slug = '' THEN
    base_slug := 'product-' || left(coalesce(NEW.id, gen_random_uuid())::text, 8);
  END IF;
  base_slug := left(base_slug, 100);
  candidate := base_slug;

  WHILE EXISTS (
    SELECT 1 FROM public.products
    WHERE slug = candidate AND id IS DISTINCT FROM NEW.id
  ) LOOP
    candidate := left(base_slug, 88) || '-' || suffix::text;
    suffix := suffix + 1;
  END LOOP;

  NEW.slug := candidate;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.ensure_product_slug() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_products_ensure_slug ON public.products;
CREATE TRIGGER trg_products_ensure_slug
  BEFORE INSERT OR UPDATE OF name, slug ON public.products
  FOR EACH ROW
  EXECUTE FUNCTION private.ensure_product_slug();

ALTER TABLE public.products
  ALTER COLUMN slug SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_products_slug
  ON public.products (slug);

CREATE INDEX IF NOT EXISTS idx_products_published_featured
  ON public.products (is_published, is_featured DESC, display_order ASC);

-- Restrict anonymous product reads to published products only; admins still see all.
DROP POLICY IF EXISTS "products: public read" ON public.products;
CREATE POLICY "products: public read"
  ON public.products
  FOR SELECT
  USING (is_published = true OR public.is_admin());

-- 2. Settings columns for Storefront MVP --------------------------------------

ALTER TABLE public.settings
  ADD COLUMN IF NOT EXISTS storefront_lang text NOT NULL DEFAULT 'en',
  ADD COLUMN IF NOT EXISTS fb_pixel_id text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS manual_payment_config jsonb NOT NULL DEFAULT
    '{"enabled":false,"bkash":"","nagad":"","rocket":"","instruction":""}'::jsonb;

ALTER TABLE public.settings
  DROP CONSTRAINT IF EXISTS settings_storefront_lang_check;
ALTER TABLE public.settings
  ADD CONSTRAINT settings_storefront_lang_check
  CHECK (storefront_lang IN ('en', 'bn'));

-- Ensure `flags` JSONB on existing settings row carries `enable_customer_accounts` default if unset.
UPDATE public.settings
SET flags = COALESCE(flags, '{}'::jsonb)
  || jsonb_build_object(
       'enable_customer_accounts',
       COALESCE((flags->>'enable_customer_accounts')::boolean, false)
     )
WHERE id = 1;
