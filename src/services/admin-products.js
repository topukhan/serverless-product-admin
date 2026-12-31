import { supabase } from './supabase.js';
import { invalidateCatalogCache } from './products.js';
import { uploadBucketImage, pathFromBucketUrl, deleteBucketImageByUrl } from './storage.js';

const PRODUCTS_BUCKET = 'products';

export async function getAdminProducts() {
  const { data, error } = await supabase
    .from('products')
    .select('*')
    .order('display_order', { ascending: true })
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data || [];
}

export async function getAdminProduct(id) {
  const { data, error } = await supabase
    .from('products')
    .select('*, product_categories(category_id)')
    .eq('id', id)
    .single();
  if (error) throw error;
  return {
    ...data,
    category_ids: (data.product_categories || []).map((r) => r.category_id),
  };
}

export async function getAllCategories() {
  const { data, error } = await supabase
    .from('categories').select('*').order('name');
  if (error) throw error;
  return data || [];
}

export async function createProduct(payload, categoryIds = []) {
  const { data, error } = await supabase
    .from('products').insert(payload).select().single();
  if (error) throw error;
  if (categoryIds.length > 0) await syncCategories(data.id, categoryIds);
  invalidateCatalogCache();
  return data;
}

export async function updateProduct(id, payload, categoryIds = null) {
  const { data, error } = await supabase
    .from('products').update(payload).eq('id', id).select().single();
  if (error) throw error;
  if (categoryIds !== null) await syncCategories(id, categoryIds);
  invalidateCatalogCache();
  return data;
}

export async function deleteProduct(product) {
  const owned = [product.image_url, ...(product.gallery_urls || [])]
    .map((u) => pathFromBucketUrl(PRODUCTS_BUCKET, u))
    .filter(Boolean);
  if (owned.length) {
    await supabase.storage.from(PRODUCTS_BUCKET).remove(owned).catch(() => {});
  }
  const { error } = await supabase.from('products').delete().eq('id', product.id);
  if (error) throw error;
  invalidateCatalogCache();
}

async function syncCategories(productId, categoryIds) {
  const { error: delErr } = await supabase
    .from('product_categories').delete().eq('product_id', productId);
  if (delErr) throw delErr;
  if (categoryIds.length === 0) return;
  const rows = categoryIds.map((cid) => ({ product_id: productId, category_id: cid }));
  const { error } = await supabase.from('product_categories').insert(rows);
  if (error) throw error;
}

export function uploadProductImage(file) {
  return uploadBucketImage(PRODUCTS_BUCKET, file);
}

export function deleteProductImageByUrl(url) {
  return deleteBucketImageByUrl(PRODUCTS_BUCKET, url);
}
