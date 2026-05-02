import DOMPurify from 'dompurify';

// Sanitize admin-authored HTML before rendering on the public site.
// Default config strips scripts, event handlers, and unsafe schemes
// while keeping all common formatting tags Quill can produce.
export function sanitizeHtml(html) {
  if (!html) return '';
  return DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    ADD_ATTR: ['target', 'rel'],
  });
}
