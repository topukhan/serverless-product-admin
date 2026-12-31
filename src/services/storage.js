import { supabase } from './supabase.js';
import { toWebp } from '../lib/image.js';

export async function uploadBucketImage(bucket, file, { prefix = '', maxDim = 2000, quality = 0.85, maxBytes, allowIco = false } = {}) {
  const slim = await toWebp(file, { maxDim, quality, maxBytes, allowIco });
  const ext = (slim.name.split('.').pop() || 'webp').toLowerCase();
  const safeExt = /^[a-z0-9]+$/.test(ext) ? ext : 'webp';
  const id = typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const path = `${prefix}${id}.${safeExt}`;

  const { error } = await supabase.storage
    .from(bucket)
    .upload(path, slim, { contentType: slim.type, upsert: false });
  if (error) throw error;

  const { data } = supabase.storage.from(bucket).getPublicUrl(path);
  return { url: data.publicUrl, path };
}

export function pathFromBucketUrl(bucket, url) {
  if (!url) return null;
  const marker = `/storage/v1/object/public/${bucket}/`;
  const idx = url.indexOf(marker);
  if (idx === -1) return null;
  return url.slice(idx + marker.length);
}

export async function deleteBucketImageByUrl(bucket, url) {
  const path = pathFromBucketUrl(bucket, url);
  if (!path) return;
  await supabase.storage.from(bucket).remove([path]).catch(() => {});
}
