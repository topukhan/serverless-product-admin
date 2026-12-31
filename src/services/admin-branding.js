import { supabase } from './supabase.js';
import { uploadBucketImage, deleteBucketImageByUrl } from './storage.js';

const BRANDING_BUCKET = 'branding';

export async function getSettings() {
  const { data, error } = await supabase
    .from('settings')
    .select('*')
    .eq('id', 1)
    .single();
  if (error) throw error;
  return data;
}

export async function updateSiteIdentity({ site_name, font_family }) {
  const patch = {};
  if (typeof site_name === 'string') patch.site_name = site_name.trim();
  if (typeof font_family === 'string') patch.font_family = font_family.trim();
  const { data, error } = await supabase
    .from('settings')
    .update(patch)
    .eq('id', 1)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export function uploadBrandingAsset(file, kind) {
  return uploadBucketImage(BRANDING_BUCKET, file, {
    prefix: `${kind}-`,
    maxDim: kind === 'favicon' ? 256 : 2000,
    quality: kind === 'favicon' ? 0.9 : 0.85,
    maxBytes: 2 * 1024 * 1024,
    allowIco: kind === 'favicon',
  });
}

export async function setBrandingAssetUrl(kind, url) {
  const column = kind === 'logo' ? 'logo_url' : 'favicon_url';
  const { data, error } = await supabase
    .from('settings')
    .update({ [column]: url || null })
    .eq('id', 1)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export function deleteBrandingAssetByUrl(url) {
  return deleteBucketImageByUrl(BRANDING_BUCKET, url);
}

export async function listThemes() {
  const { data, error } = await supabase
    .from('themes')
    .select('*')
    .order('created_at', { ascending: true });
  if (error) throw error;
  return data || [];
}

export async function createTheme(payload) {
  const { data, error } = await supabase
    .from('themes').insert(payload).select().single();
  if (error) throw error;
  return data;
}

export async function updateTheme(id, payload) {
  const { data, error } = await supabase
    .from('themes').update(payload).eq('id', id).select().single();
  if (error) throw error;
  return data;
}

export async function deleteTheme(id) {
  const { error } = await supabase.from('themes').delete().eq('id', id);
  if (error) throw error;
}

export async function setActiveTheme(themeId) {
  const { data, error } = await supabase
    .from('settings')
    .update({ active_theme_id: themeId })
    .eq('id', 1)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function setProductCardLayout(layout) {
  const { data, error } = await supabase
    .from('settings')
    .update({ product_card_layout: layout })
    .eq('id', 1)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function setCartButtonIcon(icon) {
  const { data, error } = await supabase
    .from('settings')
    .update({ cart_button_icon: icon })
    .eq('id', 1)
    .select()
    .single();
  if (error) throw error;
  return data;
}
