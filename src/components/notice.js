import { getActiveNotices } from '../services/notices.js';
import { escapeHtml } from '../lib/dom.js';

// Tone tokens. Each tone resolves to a (border, soft-bg, fg-on-solid)
// triple. We blend with --color-surface via color-mix so dark/light
// themes both look right without per-theme overrides.
const TONES = {
  primary: { color: 'var(--color-primary)', solidFg: '#fff' },
  info:    { color: '#2563eb',              solidFg: '#fff' },
  warning: { color: '#d97706',              solidFg: '#fff' },
  success: { color: '#16a34a',              solidFg: '#fff' },
  neutral: { color: 'var(--color-text)',    solidFg: 'var(--color-surface)' },
};

const dismissKey = (id) => `notice_dismissed_${id}`;
const isDismissed = (id) => !!sessionStorage.getItem(dismissKey(id));
const remember    = (id) => sessionStorage.setItem(dismissKey(id), '1');

// Public — fetches notices for `placement` and appends matching renders
// into `target`. If a `seen` set is provided, IDs already painted on the
// page are skipped (prevents the same notice rendering twice when two
// placements both apply on the same route).
export async function mountNotices(target, placement, { seen } = {}) {
  if (!target) return [];
  const notices = await getActiveNotices(placement);
  const painted = [];
  for (const n of notices) {
    if (n.closeable && isDismissed(n.id)) continue;
    if (seen && seen.has(n.id)) continue;
    const node = render(n);
    if (!node) continue;
    target.appendChild(node);
    painted.push(n.id);
    if (seen) seen.add(n.id);
  }
  return painted;
}

// Sync-friendly variant: returns whether a notice would render at the
// given placement, without mutating the DOM. Used by Layout to decide
// whether to suppress the discount announcement bar.
export async function hasActiveNotice(placement) {
  const notices = await getActiveNotices(placement);
  return notices.some((n) => !n.closeable || !isDismissed(n.id));
}

function render(n) {
  if (n.style === 'strip')  return renderStrip(n);
  if (n.style === 'card')   return renderCard(n);
  if (n.style === 'modal')  return renderModal(n);
  return null;
}

function renderStrip(n) {
  const tone = TONES[n.tone] || TONES.primary;
  const wrap = document.createElement('div');
  wrap.className = 'w-full text-sm';
  wrap.style.background = tone.color;
  wrap.style.color = tone.solidFg;
  wrap.style.borderBottom = '1px solid var(--color-border)';

  const inner = `
    <div class="container-x flex items-center gap-3 py-2 min-h-[36px]">
      <div class="flex-1 min-w-0 ${n.marquee ? 'overflow-hidden' : ''}">
        ${n.marquee
          ? `<div class="whitespace-nowrap" data-marquee>${stripContent(n)}</div>`
          : `<div class="truncate text-center sm:text-left">${stripContent(n)}</div>`}
      </div>
      ${ctaButton(n, { onSolid: true })}
      ${closeBtn(n, { onSolid: true })}
    </div>
  `;
  wrap.innerHTML = inner;

  if (n.marquee) startMarquee(wrap.querySelector('[data-marquee]'));
  wireClose(wrap, n);
  return wrap;
}

function renderCard(n) {
  const tone = TONES[n.tone] || TONES.primary;
  const wrap = document.createElement('section');
  wrap.className = 'rounded-xl p-5 sm:p-6';
  wrap.style.background = `color-mix(in srgb, ${tone.color} 10%, var(--color-surface))`;
  wrap.style.border = `1px solid color-mix(in srgb, ${tone.color} 35%, transparent)`;
  wrap.style.color = 'var(--color-text)';

  wrap.innerHTML = `
    <div class="flex items-start gap-4">
      <span aria-hidden="true" class="shrink-0 inline-flex items-center justify-center w-9 h-9 rounded-full"
            style="background:${tone.color};color:${tone.solidFg}">
        ${iconForTone(n.tone)}
      </span>
      <div class="flex-1 min-w-0">
        ${n.title ? `<h3 class="font-semibold text-base sm:text-lg leading-tight">${escapeHtml(n.title)}</h3>` : ''}
        <p class="${n.title ? 'mt-1' : ''} text-sm sm:text-[15px]" style="color:var(--color-text-muted, var(--color-text))">
          ${escapeHtml(n.body).replace(/\n/g, '<br/>')}
        </p>
        ${n.cta_kind && n.cta_kind !== 'none'
          ? `<div class="mt-4">${ctaButton(n, { onSolid: false, prominent: true })}</div>`
          : ''}
      </div>
      ${closeBtn(n, { onSolid: false })}
    </div>
  `;
  wireClose(wrap, n);
  return wrap;
}

function renderModal(n) {
  const tone = TONES[n.tone] || TONES.primary;
  const backdrop = document.createElement('div');
  backdrop.className = 'fixed inset-0 z-50 flex items-center justify-center p-4';
  backdrop.style.background = 'rgb(15 17 13 / 0.45)';
  backdrop.style.backdropFilter = 'blur(4px)';
  backdrop.style.opacity = '0';
  backdrop.style.transition = 'opacity 160ms ease-out';

  const card = document.createElement('div');
  card.className = 'card w-full max-w-md p-6 sm:p-7 shadow-lg';
  card.style.transform = 'scale(0.96) translateY(6px)';
  card.style.transition = 'transform 200ms cubic-bezier(0.2, 0.9, 0.3, 1.2)';

  card.innerHTML = `
    <div class="flex items-start gap-4">
      <span aria-hidden="true" class="shrink-0 inline-flex items-center justify-center w-10 h-10 rounded-full"
            style="background:${tone.color};color:${tone.solidFg}">
        ${iconForTone(n.tone)}
      </span>
      <div class="flex-1 min-w-0">
        ${n.title ? `<h2 class="text-lg sm:text-xl font-semibold leading-tight">${escapeHtml(n.title)}</h2>` : ''}
        <p class="${n.title ? 'mt-2' : ''} text-sm sm:text-[15px] muted">
          ${escapeHtml(n.body).replace(/\n/g, '<br/>')}
        </p>
      </div>
    </div>
    <div class="mt-6 flex flex-wrap gap-2 justify-end">
      ${n.cta_kind && n.cta_kind !== 'none' ? ctaButton(n, { onSolid: false, prominent: true }) : ''}
      ${n.closeable ? `<button data-close type="button" class="btn btn-ghost">Close</button>` : ''}
    </div>
  `;
  backdrop.appendChild(card);

  const close = () => {
    if (n.closeable) remember(n.id);
    backdrop.style.opacity = '0';
    card.style.transform = 'scale(0.96) translateY(6px)';
    setTimeout(() => backdrop.remove(), 180);
  };

  if (n.closeable) {
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });
    document.addEventListener('keydown', function onKey(e) {
      if (e.key === 'Escape') { close(); document.removeEventListener('keydown', onKey); }
    });
    card.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
  }

  // The CTA also closes once it has triggered navigation.
  const ctaBtn = card.querySelector('[data-cta]');
  if (ctaBtn) ctaBtn.addEventListener('click', () => setTimeout(close, 50));

  // Animate in next tick.
  requestAnimationFrame(() => {
    backdrop.style.opacity = '1';
    card.style.transform = 'scale(1) translateY(0)';
  });

  return backdrop;
}

function stripContent(n) {
  const text = `${n.title ? `<strong>${escapeHtml(n.title)}</strong> &nbsp;` : ''}${escapeHtml(n.body)}`;
  return text;
}

function ctaButton(n, { onSolid, prominent } = {}) {
  if (!n.cta_kind || n.cta_kind === 'none' || !n.cta_target) return '';
  const href = ctaHref(n);
  if (!href) return '';
  const label = n.cta_label || 'Learn more';
  if (prominent) {
    return `<a data-cta href="${escapeHtml(href)}"
                class="btn btn-primary text-sm">${escapeHtml(label)}</a>`;
  }
  // Strip-style: compact pill that reads against the solid tone bg.
  return `<a data-cta href="${escapeHtml(href)}"
              class="hidden sm:inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1 rounded-full shrink-0"
              style="background:${onSolid ? 'rgb(255 255 255 / 0.18)' : 'var(--color-primary-soft)'};
                     color:${onSolid ? 'inherit' : 'var(--color-primary)'}">
    ${escapeHtml(label)}
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor"
         stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/>
    </svg>
  </a>`;
}

function ctaHref(n) {
  const t = n.cta_target;
  if (!t) return '';
  if (n.cta_kind === 'product')  return `#/product/${encodeURIComponent(t)}`;
  if (n.cta_kind === 'category') return `#/products?category=${encodeURIComponent(t)}`;
  if (n.cta_kind === 'url')      return t;
  return '';
}

function closeBtn(n, { onSolid } = {}) {
  if (!n.closeable) return '';
  return `<button data-close type="button" aria-label="Dismiss notice"
            class="shrink-0 inline-flex items-center justify-center w-7 h-7 rounded-full transition focus:outline-none"
            style="${onSolid
              ? 'color:inherit'
              : 'color:var(--color-text-muted, var(--color-text))'}">
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
         stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
    </svg>
  </button>`;
}

function wireClose(wrap, n) {
  if (!n.closeable) return;
  const btn = wrap.querySelector('[data-close]');
  if (!btn) return;
  btn.addEventListener('click', () => {
    remember(n.id);
    wrap.style.transition = 'opacity 160ms ease, max-height 200ms ease, padding 200ms ease, margin 200ms ease';
    wrap.style.overflow = 'hidden';
    wrap.style.opacity = '0';
    wrap.style.maxHeight = '0';
    wrap.style.paddingTop = '0';
    wrap.style.paddingBottom = '0';
    wrap.style.marginTop = '0';
    wrap.style.marginBottom = '0';
    setTimeout(() => wrap.remove(), 220);
  });
}

function startMarquee(el) {
  if (!el) return;
  // Duplicate text for seamless wrap. Speed scales with length.
  const text = el.innerHTML;
  el.innerHTML = `<span style="padding-right:3rem">${text}</span><span>${text}</span>`;
  el.style.display = 'inline-block';
  el.style.willChange = 'transform';
  const distance = el.scrollWidth / 2;
  const seconds = Math.max(12, Math.round(distance / 60));
  el.animate(
    [{ transform: 'translateX(0)' }, { transform: `translateX(-${distance}px)` }],
    { duration: seconds * 1000, iterations: Infinity, easing: 'linear' }
  );
}

function iconForTone(tone) {
  if (tone === 'warning') {
    return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                 stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/>
      <line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>
    </svg>`;
  }
  if (tone === 'success') {
    return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                 stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <polyline points="20 6 9 17 4 12"/>
    </svg>`;
  }
  if (tone === 'info') {
    return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                 stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <circle cx="12" cy="12" r="10"/>
      <line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>
    </svg>`;
  }
  // primary / neutral default — megaphone
  return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
               stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
    <path d="M3 11v2a2 2 0 0 0 2 2h1l4 4V5L6 9H5a2 2 0 0 0-2 2z"/>
    <path d="M14 7a5 5 0 0 1 0 10"/>
  </svg>`;
}
