// Strict image validator + WebP optimizer for admin uploads.
// Blocks SVG (stored XSS risk) and non-image files, enforces size caps,
// and always releases decoded ImageBitmap memory in finally.

export const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
]);

export const ALLOWED_FAVICON_MIMES = new Set([
  ...ALLOWED_IMAGE_MIMES,
  'image/x-icon',
  'image/vnd.microsoft.icon',
]);

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB

export function validateImageFile(file, { maxBytes = MAX_IMAGE_BYTES, allowIco = false } = {}) {
  if (!file) throw new Error('No file selected.');
  const allowed = allowIco ? ALLOWED_FAVICON_MIMES : ALLOWED_IMAGE_MIMES;
  if (!file.type || !allowed.has(file.type.toLowerCase())) {
    throw new Error('Unsupported image format. Please upload JPG, PNG, WebP, GIF, or AVIF.');
  }
  if (file.size > maxBytes) {
    const mb = (maxBytes / (1024 * 1024)).toFixed(0);
    throw new Error(`Image is too large. Maximum allowed size is ${mb} MB.`);
  }
  return file;
}

export async function toWebp(file, { quality = 0.85, maxDim = 2000, maxBytes = MAX_IMAGE_BYTES, allowIco = false } = {}) {
  validateImageFile(file, { maxBytes, allowIco });

  // Keep animated GIFs and ICO favicons untouched.
  const type = file.type.toLowerCase();
  if (type === 'image/gif' || type === 'image/x-icon' || type === 'image/vnd.microsoft.icon') {
    return file;
  }

  let bitmap = null;
  try {
    bitmap = await createImageBitmap(file);
    let { width, height } = bitmap;

    const longest = Math.max(width, height);
    if (longest > maxDim) {
      const scale = maxDim / longest;
      width = Math.round(width * scale);
      height = Math.round(height * scale);
    }

    const canvas = typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(width, height)
      : Object.assign(document.createElement('canvas'), { width, height });

    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0, width, height);

    const blob = canvas.convertToBlob
      ? await canvas.convertToBlob({ type: 'image/webp', quality })
      : await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', quality));

    if (!blob || blob.type !== 'image/webp') return file;

    const baseName = (file.name || 'image').replace(/\.[^.]+$/, '') || 'image';
    return new File([blob], `${baseName}.webp`, {
      type: 'image/webp',
      lastModified: Date.now(),
    });
  } catch (err) {
    console.warn('[image] WebP conversion failed, uploading validated original:', err);
    return file;
  } finally {
    bitmap?.close?.();
  }
}
