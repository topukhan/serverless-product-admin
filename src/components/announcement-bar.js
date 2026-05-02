import { getFeaturedCodes } from '../services/discounts.js';
import { hasActiveNotice } from './notice.js';
import { formatPrice } from '../services/products.js';
import { escapeHtml } from '../lib/dom.js';

const DISMISS_KEY = 'announcement_dismissed_v1';

// Sitewide promo strip rendered above the header. Lazy-fetches featured
// codes; hides itself entirely if none exist or the user dismissed it
// in this session. Rotates between codes every 6s when multiple are live.
export function AnnouncementBar() {
  const root = document.createElement('div');
  root.style.display = 'none';
  if (sessionStorage.getItem(DISMISS_KEY)) return root;

  // Render asynchronously so it doesn't block first paint of the header.
  load(root);
  return root;
}

async function load(root) {
  // Notice priority: a sitewide top_global notice takes the slot.
  if (await hasActiveNotice('top_global')) return;
  let codes = [];
  try { codes = await getFeaturedCodes(); } catch { return; }
  if (!codes.length) return;

  root.style.display = '';
  root.className = 'w-full text-sm';
  root.style.background  = 'var(--color-primary)';
  root.style.color       = 'var(--color-on-primary, #fff)';
  root.style.borderBottom = '1px solid var(--color-border)';

  root.innerHTML = `
    <div class="container-x flex items-center gap-3 py-2">
      <span aria-hidden="true" class="shrink-0" style="opacity:.85">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
             stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <line x1="19" y1="5" x2="5" y2="19"/>
          <circle cx="6.5" cy="6.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/>
        </svg>
      </span>
      <div data-track class="flex-1 min-w-0 overflow-hidden">
        <div data-msg class="truncate text-center sm:text-left transition-opacity duration-200"></div>
      </div>
      <button data-close type="button" aria-label="Dismiss announcement"
              class="shrink-0 inline-flex items-center justify-center w-7 h-7 rounded-full
                     hover:bg-black/10 focus:outline-none focus:ring-2 focus:ring-white/40
                     transition">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
             stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
        </svg>
      </button>
    </div>
  `;

  const msgEl = root.querySelector('[data-msg]');
  let i = 0;
  const paint = () => {
    msgEl.style.opacity = '0';
    setTimeout(() => {
      msgEl.innerHTML = renderMessage(codes[i % codes.length]);
      msgEl.style.opacity = '1';
    }, 180);
  };
  paint();

  let timer = null;
  if (codes.length > 1) {
    timer = setInterval(() => { i++; paint(); }, 6000);
  }

  root.querySelector('[data-close]').addEventListener('click', () => {
    sessionStorage.setItem(DISMISS_KEY, '1');
    if (timer) clearInterval(timer);
    root.style.transition = 'opacity 160ms ease, max-height 200ms ease';
    root.style.overflow = 'hidden';
    root.style.opacity = '0';
    root.style.maxHeight = '0';
    setTimeout(() => root.remove(), 220);
  });
}

function renderMessage(c) {
  const off = c.type === 'percent' ? `${Number(c.value)}% off` : `${formatPrice(c.value)} off`;
  const copy = c.description
    ? escapeHtml(c.description)
    : `${off}${Number(c.min_subtotal) > 0 ? ` on orders ${formatPrice(c.min_subtotal)}+` : ''}`;
  return `
    <span>${copy}</span>
    <span class="hidden sm:inline mx-2 opacity-60">·</span>
    <span class="hidden sm:inline">use code
      <span class="font-mono font-semibold tracking-wide">${escapeHtml(c.code)}</span>
    </span>
    <span class="sm:hidden ml-1">— <span class="font-mono font-semibold">${escapeHtml(c.code)}</span></span>
  `;
}
