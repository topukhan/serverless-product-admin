import { describe, it, expect } from 'vitest';
import { safeHref, safeImageSrc, safeTelHref } from '../../src/lib/safe-url.js';
import { normaliseBdPhone, isValidBdPhone, toBdInternational, maskPhone } from '../../src/lib/bd-phone.js';
import { sanitizeHtml } from '../../src/lib/sanitize.js';
import { validateImageFile, MAX_IMAGE_BYTES } from '../../src/lib/image.js';
import { toLocalDatetimeInput, fromLocalDatetimeInput } from '../../src/lib/datetime.js';
import { sanitizePostgrestSearch } from '../../src/services/admin-orders.js';
import { normalizeError, isNetworkError } from '../../src/lib/error-service.js';
import { contrastForegroundFor } from '../../src/services/branding.js';

describe('URL & Attribute Security (safe-url)', () => {
  it('blocks javascript:, data:, vbscript:, and protocol-relative URLs', () => {
    expect(safeHref('javascript:alert(1)')).toBeNull();
    expect(safeHref('  JaVaScRiPt:alert(1)')).toBeNull();
    expect(safeHref('java\tscript:alert(1)')).toBeNull();
    expect(safeHref('data:text/html,<script>alert(1)</script>')).toBeNull();
    expect(safeHref('vbscript:msgbox(1)')).toBeNull();
    expect(safeHref('//evil.com/phish')).toBeNull();
  });

  it('allows safe http(s), relative, and hash URLs', () => {
    expect(safeHref('https://example.com/shop?a=1&b=2')).toBe('https://example.com/shop?a=1&b=2');
    expect(safeHref('/products?cat=oil')).toBe('/products?cat=oil');
    expect(safeHref('#/products')).toBe('#/products');
    expect(safeHref('mailto:hi@store.com', { allowMailto: true })).toBe('mailto:hi@store.com');
    expect(safeHref('mailto:hi@store.com')).toBeNull();
  });

  it('validates image srcs and blocks data/javascript URIs', () => {
    expect(safeImageSrc('https://cdn.example.com/img.webp')).toBe('https://cdn.example.com/img.webp');
    expect(safeImageSrc('/favicon.svg')).toBe('/favicon.svg');
    expect(safeImageSrc('javascript:alert(1)')).toBe('');
    expect(safeImageSrc('data:image/svg+xml,<svg onload=alert(1)>')).toBe('');
  });

  it('strips injection characters from tel: links', () => {
    expect(safeTelHref('01712-345678" onclick="alert(1)')).toBe('tel:017123456781');
    expect(safeTelHref('+880 1712 345 678')).toBe('tel:+8801712345678');
    expect(safeTelHref('abc')).toBeNull();
  });
});

describe('HTML Sanitization (DOMPurify)', () => {
  it('strips scripts, event handlers, forms, iframes, and enforces rel on target=_blank', () => {
    const dirty = '<p>Hello</p><script>alert(1)</script><form action="/steal"><input name="pw"></form><a href="https://example.com" target="_blank">Link</a><img src=x onerror=alert(1)>';
    const clean = sanitizeHtml(dirty);
    expect(clean).not.toContain('<script');
    expect(clean).not.toContain('<form');
    expect(clean).not.toContain('<input');
    expect(clean).not.toContain('onerror');
    expect(clean).toContain('rel="noopener noreferrer"');
  });
});

describe('Image Upload Validation (SVG XSS & Size Guard)', () => {
  it('rejects SVG and non-image files', () => {
    const svg = new File(['<svg onload=alert(1)></svg>'], 'evil.svg', { type: 'image/svg+xml' });
    expect(() => validateImageFile(svg)).toThrow(/Unsupported image format/);

    const html = new File(['<script>alert(1)</script>'], 'x.html', { type: 'text/html' });
    expect(() => validateImageFile(html)).toThrow(/Unsupported image format/);
  });

  it('rejects oversized images and accepts valid WebP/PNG/JPEG', () => {
    const ok = new File([new Uint8Array(100)], 'photo.webp', { type: 'image/webp' });
    expect(validateImageFile(ok)).toBe(ok);

    const big = new File([new Uint8Array(MAX_IMAGE_BYTES + 1)], 'huge.png', { type: 'image/png' });
    expect(() => validateImageFile(big)).toThrow(/too large/i);
  });
});

describe('Bangladesh Phone Helpers', () => {
  it('normalizes +880 and 880 prefixes to 11-digit 01XXXXXXXXX', () => {
    expect(normaliseBdPhone('+880 1712-345678')).toBe('01712345678');
    expect(normaliseBdPhone('8801812345678')).toBe('01812345678');
    expect(isValidBdPhone('01712345678')).toBe(true);
    expect(isValidBdPhone('01212345678')).toBe(false); // 012 is not a valid BD mobile prefix
    expect(isValidBdPhone('0171234')).toBe(false);
    expect(toBdInternational('01712345678')).toBe('8801712345678');
    expect(maskPhone('01712345678')).toBe('017****5678');
  });
});

describe('PostgREST Search Sanitizer', () => {
  it('strips filter-injection metacharacters', () => {
    expect(sanitizePostgrestSearch('ORD-1000,status.eq.delivered')).toBe('ORD-1000 status.eq.delivered');
    expect(sanitizePostgrestSearch('a)%*(b\\c')).toBe('a b c');
  });
});

describe('Local Datetime Conversion (Timezone Shift Fix)', () => {
  it('round-trips local datetime without shifting by UTC offset', () => {
    const iso = fromLocalDatetimeInput('2026-06-15T14:30');
    expect(iso).toBeTruthy();
    expect(toLocalDatetimeInput(iso)).toBe('2026-06-15T14:30');
  });
});

describe('Two-Tier Error Normalizer', () => {
  it('never leaks raw TypeError: Failed to fetch to customers', () => {
    const err = new TypeError('Failed to fetch');
    expect(isNetworkError(err)).toBe(true);
    const out = normalizeError(err, { context: 'catalog', lang: 'en' });
    expect(out.kind).toBe('network');
    expect(out.userMessage).not.toContain('TypeError');
    expect(out.userMessage).not.toContain('Failed to fetch');
    expect(out.adminHint).toContain('Supabase');
  });

  it('computes WCAG AA foreground color for light dark-mode primary', () => {
    expect(contrastForegroundFor('#7aa6d8')).toBe('#0f172a');
    expect(contrastForegroundFor('#1e3a5f')).toBe('#ffffff');
  });
});
