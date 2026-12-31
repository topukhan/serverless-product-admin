import { supabase } from './supabase.js';

const CATALOG_TTL_MS = 60_000;
const SESSION_CACHE_KEY = 'catalog_swr_v1';

let memCache = null; // { data, ts }
let inFlight = null;

export function invalidateCatalogCache() {
  memCache = null;
  inFlight = null;
  try { sessionStorage.removeItem(SESSION_CACHE_KEY); } catch {}
}

function saveSessionFallback(catalog) {
  try {
    sessionStorage.setItem(
      SESSION_CACHE_KEY,
      JSON.stringify({
        ts: Date.now(),
        products: catalog.products,
        categories: catalog.categories,
        catsEntries: Array.from(catalog.catsByProduct.entries()),
        reviewEntries: Array.from(catalog.reviewStats.entries()),
      })
    );
  } catch {}
}

export function readCachedCatalogFallback() {
  if (memCache?.data) return memCache.data;
  try {
    const raw = sessionStorage.getItem(SESSION_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed.products)) return null;
    return {
      products: parsed.products,
      categories: parsed.categories || [],
      catsByProduct: new Map(parsed.catsEntries || []),
      reviewStats: new Map(parsed.reviewEntries || []),
      fromCache: true,
    };
  } catch {
    return null;
  }
}

export async function getCatalog({ force = false } = {}) {
  if (!force && memCache && Date.now() - memCache.ts < CATALOG_TTL_MS) {
    return memCache.data;
  }
  if (!force && inFlight) return inFlight;

  inFlight = (async () => {
    const [products, categories, junction, statsRes] = await Promise.all([
      supabase
        .from('products')
        .select('*')
        .order('display_order', { ascending: true })
        .order('created_at', { ascending: false }),
      supabase.from('categories').select('*').eq('enabled', true).order('name'),
      supabase.from('product_categories').select('*'),
      // Prefer aggregated product_review_stats view (migration 033); fall back to reviews if older DB.
      supabase.from('product_review_stats').select('product_id, avg_rating, review_count'),
    ]);

    if (products.error) throw products.error;
    if (categories.error) throw categories.error;
    if (junction.error) throw junction.error;

    const catsByProduct = new Map();
    for (const row of junction.data || []) {
      if (!catsByProduct.has(row.product_id)) catsByProduct.set(row.product_id, []);
      catsByProduct.get(row.product_id).push(row.category_id);
    }

    const reviewStats = new Map();
    if (!statsRes.error && Array.isArray(statsRes.data)) {
      for (const s of statsRes.data) {
        reviewStats.set(s.product_id, {
          avg: Number(s.avg_rating) || 0,
          count: Number(s.review_count) || 0,
        });
      }
    } else {
      // Fallback for pre-033 schemas.
      const reviews = await supabase.from('reviews').select('product_id, rating').eq('enabled', true);
      if (!reviews.error) {
        const sums = new Map();
        for (const r of reviews.data || []) {
          const cur = sums.get(r.product_id) || { sum: 0, count: 0 };
          cur.sum += r.rating;
          cur.count++;
          sums.set(r.product_id, cur);
        }
        for (const [pid, { sum, count }] of sums) {
          reviewStats.set(pid, { avg: Math.round((sum / count) * 10) / 10, count });
        }
      }
    }

    // Filter out unpublished products if `is_published` column is present.
    const visibleProducts = (products.data || []).filter((p) => p.is_published !== false);

    const result = {
      products: visibleProducts,
      categories: categories.data || [],
      catsByProduct,
      reviewStats,
      fromCache: false,
    };
    memCache = { data: result, ts: Date.now() };
    saveSessionFallback(result);
    return result;
  })().finally(() => {
    inFlight = null;
  });

  return inFlight;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function getProduct(idOrSlug) {
  const key = String(idOrSlug || '').trim();
  if (!key) throw new Error('Product not found');

  if (UUID_RE.test(key)) {
    const { data, error } = await supabase.from('products').select('*').eq('id', key).single();
    if (error) throw error;
    return data;
  }
  // Lookup by slug (clean URLs /product/:slug).
  const { data, error } = await supabase.from('products').select('*').eq('slug', key).single();
  if (error) throw error;
  return data;
}

export async function getProductsByIds(ids) {
  const clean = Array.from(new Set((ids || []).filter(Boolean)));
  if (!clean.length) return [];
  const { data, error } = await supabase.from('products').select('*').in('id', clean);
  if (error) throw error;
  return data || [];
}

export function productHref(product) {
  const ident = product?.slug || product?.id;
  return `/product/${encodeURIComponent(ident)}`;
}

// Available stock accounts for active atomic reservations (`stock - reserved_quantity`).
export function availableStock(p) {
  const onHand = Math.max(0, Number(p?.stock) || 0);
  const reserved = Math.max(0, Number(p?.reserved_quantity) || 0);
  return Math.max(0, onHand - reserved);
}

export function effectivePrice(p) {
  const reg = Number(p?.price) || 0;
  const disc = p?.discount_price != null ? Number(p.discount_price) : null;
  if (disc != null && Number.isFinite(disc) && disc >= 0 && disc < reg) return disc;
  return reg;
}

export function formatPrice(n) {
  const v = Number(n) || 0;
  const hasDecimals = v % 1 !== 0;
  const formatted = v.toLocaleString('en-US', {
    minimumFractionDigits: hasDecimals ? 2 : 0,
    maximumFractionDigits: 2,
  });
  return `৳${formatted}`;
}
