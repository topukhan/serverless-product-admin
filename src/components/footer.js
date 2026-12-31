import { getBranding } from '../services/branding.js';
import { getSiteContent } from '../services/site-content.js';
import { t } from '../services/i18n.js';
import { escapeHtml } from '../lib/dom.js';
import { safeHref, safeImageSrc } from '../lib/safe-url.js';

export function Footer() {
  const b = getBranding();
  const logoSrc = safeImageSrc(b.logo_url);
  const el = document.createElement('footer');
  el.className = 'mt-24';
  el.style.borderTop = '1px solid var(--color-border)';
  el.style.background = 'var(--color-surface)';

  el.innerHTML = `
    <div class="container-x py-12 sm:py-14">
      <div class="grid gap-10 lg:grid-cols-[1.4fr_1fr_1fr_1fr] text-sm">
        <div>
          <a href="/" class="flex items-center gap-2.5">
            ${logoSrc
              ? `<img src="${escapeHtml(logoSrc)}" alt="" class="h-8 w-auto" />`
              : `<span class="inline-block w-8 h-8 rounded-md" style="background: var(--color-primary)"></span>`}
            <span class="font-semibold tracking-tight text-base">${escapeHtml(b.site_name)}</span>
          </a>
          <p data-tagline class="mt-3 max-w-sm muted leading-relaxed"></p>
          <ul data-social class="mt-5 flex flex-wrap gap-2"></ul>
        </div>
        <div>
          <div class="text-xs font-semibold uppercase tracking-wider muted">${escapeHtml(t('shop'))}</div>
          <ul class="mt-4 space-y-2.5">
            ${footerLink('/products',    t('allProducts'))}
            ${footerLink('/cart',        t('cart'))}
            ${footerLink('/track-order', t('trackOrder'))}
          </ul>
        </div>
        <div>
          <div class="text-xs font-semibold uppercase tracking-wider muted">Company</div>
          <ul class="mt-4 space-y-2.5">
            ${footerLink('/about',   t('about'))}
            ${footerLink('/contact', t('contact'))}
          </ul>
        </div>
        <div>
          <div class="text-xs font-semibold uppercase tracking-wider muted">More</div>
          <ul data-quick-links class="mt-4 space-y-2.5"></ul>
        </div>
      </div>

      <div class="mt-10 pt-6 flex flex-wrap items-center justify-between gap-3"
           style="border-top:1px solid var(--color-border)">
        <p data-copyright class="text-xs muted">© ${new Date().getFullYear()} ${escapeHtml(b.site_name)}</p>
        <a href="/admin" class="text-xs muted hover:underline">Admin</a>
      </div>
    </div>
  `;

  hydrate(el, b);
  return el;
}

async function hydrate(el, brand) {
  let c = {};
  try { c = await getSiteContent(); } catch {}

  const taglineEl = el.querySelector('[data-tagline]');
  if (taglineEl) taglineEl.textContent = c.footer_tagline || `Curated goods from ${brand.site_name}.`;

  const cpEl = el.querySelector('[data-copyright]');
  if (cpEl && c.footer_copyright) cpEl.textContent = c.footer_copyright;

  const socialEl = el.querySelector('[data-social]');
  const social = (Array.isArray(c.social_links) ? c.social_links : [])
    .map((s) => ({ ...s, safeUrl: safeHref(s?.url || '', { allowHash: false, allowRelative: false }) }))
    .filter((s) => s.safeUrl);
  if (socialEl) {
    if (social.length) socialEl.innerHTML = social.map(socialButton).join('');
    else socialEl.remove();
  }

  const quickEl = el.querySelector('[data-quick-links]');
  const quick = (Array.isArray(c.footer_links) ? c.footer_links : [])
    .map((l) => ({ label: l?.label, safeHref: safeHref(l?.href || '') }))
    .filter((l) => l.label && l.safeHref);
  if (quickEl) {
    if (quick.length) {
      quickEl.innerHTML = quick.map((l) => footerLink(l.safeHref, l.label)).join('');
    } else {
      const col = quickEl.closest('div');
      if (col) {
        col.classList.add('hidden', 'lg:block');
        col.innerHTML = '';
      }
    }
  }
}

function footerLink(href, label) {
  const isExt = /^https?:\/\//i.test(href);
  const ext = isExt ? ' target="_blank" rel="noopener noreferrer"' : '';
  return `<li>
    <a href="${escapeHtml(href)}"${ext}
       class="muted hover:text-[color:var(--color-text)] transition text-sm">
      ${escapeHtml(label)}
    </a>
  </li>`;
}

function socialButton(s) {
  const url = escapeHtml(s.safeUrl);
  const label = escapeHtml(s.platform || 'link');
  return `
    <li>
      <a href="${url}" target="_blank" rel="noopener noreferrer" aria-label="${label}"
         class="inline-flex items-center justify-center w-9 h-9 rounded-full transition"
         style="background:var(--color-bg); color:var(--color-text-muted, var(--color-text)); border:1px solid var(--color-border)">
        ${socialIcon(s.platform)}
      </a>
    </li>`;
}

function socialIcon(platform) {
  const I = `width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"`;
  switch ((platform || '').toLowerCase()) {
    case 'facebook':  return `<svg ${I}><path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z"/></svg>`;
    case 'instagram': return `<svg ${I}><rect x="2" y="2" width="20" height="20" rx="5"/><path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z"/><line x1="17.5" y1="6.5" x2="17.51" y2="6.5"/></svg>`;
    case 'twitter':   return `<svg ${I}><path d="M23 3a10.9 10.9 0 0 1-3.14 1.53 4.48 4.48 0 0 0-7.86 3v1A10.66 10.66 0 0 1 3 4s-4 9 5 13a11.64 11.64 0 0 1-7 2c9 5 20 0 20-11.5a4.5 4.5 0 0 0-.08-.83A7.72 7.72 0 0 0 23 3z"/></svg>`;
    case 'youtube':   return `<svg ${I}><path d="M22.54 6.42a2.78 2.78 0 0 0-1.94-2C18.88 4 12 4 12 4s-6.88 0-8.6.46a2.78 2.78 0 0 0-1.94 2A29 29 0 0 0 1 11.75a29 29 0 0 0 .46 5.33A2.78 2.78 0 0 0 3.4 19c1.72.46 8.6.46 8.6.46s6.88 0 8.6-.46a2.78 2.78 0 0 0 1.94-2 29 29 0 0 0 .46-5.25 29 29 0 0 0-.46-5.33z"/><polygon points="9.75 15.02 15.5 11.75 9.75 8.48 9.75 15.02"/></svg>`;
    case 'tiktok':    return `<svg ${I}><path d="M9 12a4 4 0 1 0 4 4V4a5 5 0 0 0 5 5"/></svg>`;
    case 'linkedin':  return `<svg ${I}><path d="M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-4 0v7h-4v-7a6 6 0 0 1 6-6z"/><rect x="2" y="9" width="4" height="12"/><circle cx="4" cy="4" r="2"/></svg>`;
    case 'whatsapp':  return `<svg ${I}><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8z"/></svg>`;
    case 'telegram':  return `<svg ${I}><path d="M22 2L11 13"/><path d="M22 2l-7 20-4-9-9-4z"/></svg>`;
    case 'github':    return `<svg ${I}><path d="M9 19c-5 1.5-5-2.5-7-3m14 6v-3.87a3.37 3.37 0 0 0-.94-2.61c3.14-.35 6.44-1.54 6.44-7A5.44 5.44 0 0 0 20 4.77 5.07 5.07 0 0 0 19.91 1S18.73.65 16 2.48a13.38 13.38 0 0 0-7 0C6.27.65 5.09 1 5.09 1A5.07 5.07 0 0 0 5 4.77a5.44 5.44 0 0 0-1.5 3.78c0 5.42 3.3 6.61 6.44 7A3.37 3.37 0 0 0 9 18.13V22"/></svg>`;
    default:          return `<svg ${I}><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>`;
  }
}
