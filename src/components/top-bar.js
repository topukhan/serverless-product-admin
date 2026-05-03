import { getBranding } from '../services/branding.js';
import { escapeHtml } from '../lib/dom.js';

// Admin-managed strip rendered at the very top of every public page.
// Phone number on the left, CTA button on the right (typically a WhatsApp
// link). Hidden entirely when top_bar_enabled is false or both sides are
// blank.
export function TopBar() {
  const b = getBranding();
  const root = document.createElement('div');
  if (!b.top_bar_enabled) return root;

  const phone = (b.top_bar_phone || '').trim();
  const label = (b.top_bar_button_label || '').trim();
  const url   = (b.top_bar_button_url   || '').trim();
  if (!phone && !(label && url)) return root;

  root.className = 'w-full text-[13px] sm:text-sm';
  root.style.background = 'var(--color-primary)';
  root.style.color = '#fff';

  const phoneFrag = phone
    ? `<a href="tel:${escapeHtml(phone)}"
            class="inline-flex items-center gap-1.5 font-semibold hover:underline">
         <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
           <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/>
         </svg>
         <span>Call: ${escapeHtml(phone)}</span>
       </a>`
    : '<span></span>';

  const btnFrag = (label && url)
    ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener"
            class="font-semibold uppercase tracking-wide hover:underline">
         ${escapeHtml(label)}
       </a>`
    : '';

  root.innerHTML = `
    <div class="container-x flex items-center justify-between gap-3 py-1.5">
      ${phoneFrag}
      ${btnFrag}
    </div>
  `;
  return root;
}
