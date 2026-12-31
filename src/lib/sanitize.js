import DOMPurify from 'dompurify';

let hookInstalled = false;

function ensureHooks() {
  if (hookInstalled || typeof window === 'undefined') return;
  hookInstalled = true;
  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    if (node.tagName === 'A' && node.getAttribute('target') === '_blank') {
      node.setAttribute('rel', 'noopener noreferrer');
    }
  });
}

// Sanitize admin-authored HTML before rendering on the public site.
// Strips scripts, event handlers, unsafe URI schemes, forms, iframes, and inline styles.
export function sanitizeHtml(html) {
  if (!html) return '';
  ensureHooks();
  return DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    ADD_ATTR: ['target', 'rel'],
    FORBID_TAGS: ['form', 'input', 'button', 'textarea', 'select', 'style', 'iframe', 'object', 'embed'],
    FORBID_ATTR: ['style', 'srcdoc'],
  });
}
