import { supabase } from './supabase.js';
import { uploadBucketImage, deleteBucketImageByUrl } from './storage.js';

const BANNERS_BUCKET = 'banners';
const BANNER_TTL_MS = 60_000;
let bannerCache = null;

export function invalidateBannerCache() {
  bannerCache = null;
}

export async function getBannerSlides() {
  if (bannerCache && Date.now() - bannerCache.ts < BANNER_TTL_MS) {
    return bannerCache.data;
  }
  const { data, error } = await supabase
    .from('banner_slides')
    .select('*')
    .eq('enabled', true)
    .order('sort_order')
    .order('created_at');
  if (error) throw error;
  const rows = data || [];
  bannerCache = { data: rows, ts: Date.now() };
  return rows;
}

export async function getAllBannerSlides() {
  const { data, error } = await supabase
    .from('banner_slides')
    .select('*')
    .order('sort_order')
    .order('created_at');
  if (error) throw error;
  return data || [];
}

export async function saveBannerSlide(slide) {
  const fields = {
    title:           slide.title,
    subtitle:        slide.subtitle,
    image_url:       slide.image_url,
    text_align:      slide.text_align || 'left',
    cta_text:        slide.cta_text,
    cta_type:        slide.cta_type || 'url',
    cta_url:         slide.cta_url,
    cta_product_id:  slide.cta_product_id || null,
    cta_category_id: slide.cta_category_id || null,
    sort_order:      slide.sort_order,
    enabled:         slide.enabled,
  };
  if (slide.id) {
    const { error } = await supabase.from('banner_slides').update(fields).eq('id', slide.id);
    if (error) throw error;
  } else {
    const { error } = await supabase.from('banner_slides').insert(fields);
    if (error) throw error;
  }
  invalidateBannerCache();
}

export async function deleteBannerSlide(id, imageUrl = null) {
  if (imageUrl) await deleteBucketImageByUrl(BANNERS_BUCKET, imageUrl);
  const { error } = await supabase.from('banner_slides').delete().eq('id', id);
  if (error) throw error;
  invalidateBannerCache();
}

export async function toggleBannerSlide(id, enabled) {
  const { error } = await supabase.from('banner_slides').update({ enabled }).eq('id', id);
  if (error) throw error;
  invalidateBannerCache();
}

export function uploadBannerImage(file) {
  return uploadBucketImage(BANNERS_BUCKET, file, { maxDim: 2400 });
}

export function deleteBannerImageByUrl(url) {
  return deleteBucketImageByUrl(BANNERS_BUCKET, url);
}
