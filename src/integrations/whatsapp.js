import { toBdInternational } from '../lib/bd-phone.js';
import { safeHref } from '../lib/safe-url.js';

/**
 * Extract a base wa.me URL from either a phone number ("017...") or an existing wa.me URL.
 */
export function resolveWhatsAppBase(phoneOrUrl) {
  if (!phoneOrUrl) return null;
  const raw = String(phoneOrUrl).trim();
  if (!raw) return null;

  if (raw.startsWith('http://') || raw.startsWith('https://')) {
    const valid = safeHref(raw, { allowHash: false, allowRelative: false });
    if (!valid) return null;
    try {
      const u = new URL(valid);
      if (u.hostname === 'wa.me' || u.hostname.endsWith('.whatsapp.com')) {
        return `${u.origin}${u.pathname}`;
      }
    } catch {
      return null;
    }
    return null;
  }

  const intl = toBdInternational(raw);
  if (!intl || intl.length < 10) return null;
  return `https://wa.me/${intl}`;
}

export function buildWhatsAppOrderUrl({ phoneOrUrl, productName, priceFormatted, qty = 1, productUrl = '' }) {
  const base = resolveWhatsAppBase(phoneOrUrl);
  if (!base) return null;
  const lines = [
    `Assalamu Alaikum, I would like to order:`,
    `Product: ${productName}`,
    `Qty: ${qty}`,
    priceFormatted ? `Price: ${priceFormatted}` : null,
    productUrl ? `Link: ${productUrl}` : null,
  ].filter(Boolean);
  return `${base}?text=${encodeURIComponent(lines.join('\n'))}`;
}

export function buildWhatsAppSupportUrl(phoneOrUrl, message = 'Hello, I need help with an order.') {
  const base = resolveWhatsAppBase(phoneOrUrl);
  if (!base) return null;
  return `${base}?text=${encodeURIComponent(message)}`;
}
