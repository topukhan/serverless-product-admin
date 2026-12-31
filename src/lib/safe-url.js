// Strict URL validation to block javascript:, vbscript:, data:, and
// attribute-breakout payloads across all dynamic href/src placements.

const SAFE_HTTP_PROTOCOLS = new Set(['http:', 'https:']);

/**
 * Validate a navigation href. Allows relative paths (/..., #/...),
 * http(s) URLs, and optionally mailto: / tel:. Returns null if unsafe.
 */
export function safeHref(raw, { allowHash = true, allowRelative = true, allowMailto = false, allowTel = false } = {}) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Reject control characters / whitespace tricks like "java\tscript:".
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return null;

  if (allowHash && trimmed.startsWith('#')) {
    return trimmed;
  }
  if (allowRelative && trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    if (SAFE_HTTP_PROTOCOLS.has(parsed.protocol)) return parsed.href;
    if (allowMailto && parsed.protocol === 'mailto:') return parsed.href;
    if (allowTel && parsed.protocol === 'tel:') return parsed.href;
  } catch {
    return null;
  }
  return null;
}

/**
 * Validate an image/favicon src URL. Allows http(s) and same-origin
 * root-relative paths (/...). Blocks javascript:, data:, blob:, svg-data, etc.
 */
export function safeImageSrc(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || /[\u0000-\u001f\u007f]/.test(trimmed)) return '';
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (SAFE_HTTP_PROTOCOLS.has(parsed.protocol)) return parsed.href;
  } catch {
    return '';
  }
  return '';
}

/**
 * Build a safe tel: href from arbitrary phone text (digits and leading + only).
 */
export function safeTelHref(phone) {
  if (typeof phone !== 'string') return null;
  const cleaned = phone.replace(/[^0-9+]/g, '');
  if (cleaned.replace(/\+/g, '').length < 6) return null;
  return `tel:${cleaned}`;
}
