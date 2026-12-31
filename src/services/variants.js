import { supabase } from './supabase.js';
import { invalidateCatalogCache, effectivePrice } from './products.js';

export async function getProductVariants(productId, { includeInactive = false } = {}) {
  if (!productId) return [];
  let q = supabase
    .from('product_variants')
    .select('*')
    .eq('product_id', productId)
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true });
  if (!includeInactive) q = q.eq('is_active', true);
  const { data, error } = await q;
  // Gracefully return [] if migration 035 hasn't been pushed yet.
  if (error) return [];
  return data || [];
}

export async function getVariantsByIds(variantIds) {
  const clean = Array.from(new Set((variantIds || []).filter(Boolean)));
  if (!clean.length) return [];
  const { data, error } = await supabase
    .from('product_variants')
    .select('*')
    .in('id', clean);
  if (error) return [];
  return data || [];
}

export async function syncProductVariants(productId, variants = []) {
  const existing = await getProductVariants(productId, { includeInactive: true });
  const keepIds = new Set(variants.map((v) => v.id).filter(Boolean));

  // Delete removed variants first.
  const toDelete = existing.filter((e) => !keepIds.has(e.id)).map((e) => e.id);
  if (toDelete.length > 0) {
    const { error } = await supabase.from('product_variants').delete().in('id', toDelete);
    if (error) throw error;
  }

  for (let i = 0; i < variants.length; i++) {
    const v = variants[i];
    const row = {
      product_id: productId,
      label: String(v.label || '').trim(),
      sku: String(v.sku || '').trim() || null,
      price: v.price !== '' && v.price != null ? Number(v.price) : null,
      discount_price: v.discount_price !== '' && v.discount_price != null ? Number(v.discount_price) : null,
      stock: Math.max(0, parseInt(v.stock, 10) || 0),
      image_url: String(v.image_url || '').trim() || null,
      is_active: v.is_active !== false,
      sort_order: i,
      updated_at: new Date().toISOString(),
    };
    if (!row.label) continue;

    if (v.id) {
      const { error } = await supabase.from('product_variants').update(row).eq('id', v.id);
      if (error) throw error;
    } else {
      const { error } = await supabase.from('product_variants').insert(row);
      if (error) throw error;
    }
  }

  invalidateCatalogCache();
}

export function availableVariantStock(variant) {
  const onHand = Math.max(0, Number(variant?.stock) || 0);
  const reserved = Math.max(0, Number(variant?.reserved_quantity) || 0);
  return Math.max(0, onHand - reserved);
}

export function effectiveVariantPrice(product, variant) {
  if (!variant) return effectivePrice(product);
  const base = variant.price != null ? Number(variant.price) : Number(product?.price || 0);
  const disc = variant.discount_price != null ? Number(variant.discount_price) : null;
  if (disc != null && Number.isFinite(disc) && disc >= 0 && disc < base) return disc;
  if (variant.price != null && Number.isFinite(base)) return base;
  return effectivePrice(product);
}
