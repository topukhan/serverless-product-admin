import { getCart, removeFromCart, onCartChange } from '../services/cart.js';
import { getProductsByIds, formatPrice, effectivePrice, productHref } from '../services/products.js';
import { getVariantsByIds, effectiveVariantPrice } from '../services/variants.js';
import { escapeHtml } from '../lib/dom.js';
import { safeImageSrc } from '../lib/safe-url.js';
import { userFriendlyError } from '../lib/error-service.js';
import { t } from '../services/i18n.js';

let singleton = null;

export function openCartDrawer() {
  if (!singleton) singleton = mount();
  singleton.open();
}

function mount() {
  const root = document.createElement('div');
  root.setAttribute('aria-hidden', 'true');
  root.className = 'fixed inset-0 z-[100] pointer-events-none';
  root.style.cssText = 'visibility:hidden';

  root.innerHTML = `
    <div data-overlay class="absolute inset-0 transition-opacity duration-200 opacity-0"
         style="background:rgb(0 0 0 / 0.45)"></div>
    <aside data-panel
           class="absolute right-0 top-0 h-full w-3/4 sm:w-[420px] flex flex-col shadow-2xl transition-transform duration-250"
           style="background:var(--color-surface); transform:translateX(100%)">
      <header class="flex items-center justify-between gap-3 px-5 py-4 border-b"
              style="border-color:var(--color-border)">
        <h2 class="text-lg font-semibold tracking-tight">${escapeHtml(t('cart'))}</h2>
        <button data-close type="button" aria-label="Close cart"
                class="inline-flex items-center gap-1.5 text-sm muted hover:opacity-80">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
               stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
          </svg>
          <span>Close</span>
        </button>
      </header>
      <div data-body class="flex-1 overflow-y-auto"></div>
      <footer data-footer class="border-t" style="border-color:var(--color-border)"></footer>
    </aside>
  `;
  document.body.appendChild(root);

  const overlay = root.querySelector('[data-overlay]');
  const panel   = root.querySelector('[data-panel]');
  const body    = root.querySelector('[data-body]');
  const footer  = root.querySelector('[data-footer]');

  let isRendering = false;

  function open() {
    root.style.visibility = 'visible';
    root.style.pointerEvents = 'auto';
    root.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
    requestAnimationFrame(() => {
      overlay.style.opacity = '1';
      panel.style.transform = 'translateX(0)';
    });
    render();
  }

  function close() {
    overlay.style.opacity = '0';
    panel.style.transform = 'translateX(100%)';
    root.setAttribute('aria-hidden', 'true');
    setTimeout(() => {
      root.style.visibility = 'hidden';
      root.style.pointerEvents = 'none';
      document.body.style.overflow = '';
    }, 250);
  }

  overlay.addEventListener('click', close);
  root.querySelector('[data-close]').addEventListener('click', close);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && root.getAttribute('aria-hidden') === 'false') close();
  });

  onCartChange(() => {
    if (!isRendering && root.getAttribute('aria-hidden') === 'false') render();
  });
  window.addEventListener('route:end', close);

  async function render() {
    isRendering = true;
    try {
      const items = getCart();
      if (items.length === 0) {
        body.innerHTML = `
          <div class="flex-1 flex flex-col items-center justify-center text-center px-6 py-16">
            <div class="w-14 h-14 rounded-full mb-4 flex items-center justify-center" style="background:var(--color-bg)">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/>
                <path d="M3 4h2l2.4 12.4a2 2 0 0 0 2 1.6h7.6a2 2 0 0 0 2-1.6L21 8H6"/>
              </svg>
            </div>
            <p class="font-medium">Your cart is empty</p>
            <p class="text-sm muted mt-1">Add some products to get started.</p>
          </div>`;
        footer.innerHTML = '';
        return;
      }

      body.innerHTML = `<div class="p-6 text-sm muted text-center">Loading cart…</div>`;
      const ids = items.map((i) => i.productId);
      let products = [];
      let variants = [];
      try {
        [products, variants] = await Promise.all([
          getProductsByIds(ids),
          getVariantsByIds(items.map((i) => i.variantId).filter(Boolean)),
        ]);
      } catch (err) {
        body.innerHTML = `
          <div class="p-6 text-center space-y-3">
            <p class="text-sm muted">${escapeHtml(userFriendlyError(err, { context: 'cart-drawer' }))}</p>
            <button type="button" data-retry class="btn btn-ghost text-xs">${escapeHtml(t('tryAgain'))}</button>
          </div>`;
        body.querySelector('[data-retry]')?.addEventListener('click', render);
        footer.innerHTML = '';
        return;
      }

      const byId = new Map(products.map((p) => [p.id, p]));
      const varById = new Map(variants.map((v) => [v.id, v]));
      const staleItems = [];
      const list = document.createElement('ul');
      list.className = 'divide-y';
      list.style.borderColor = 'var(--color-border)';

      let total = 0;
      for (const it of items) {
        const p = byId.get(it.productId);
        if (!p) { staleItems.push(it); continue; }
        const v = it.variantId ? varById.get(it.variantId) : null;
        total += effectiveVariantPrice(p, v) * it.qty;
        list.appendChild(rowFor(p, it, v));
      }

      if (staleItems.length) {
        staleItems.forEach((it) => removeFromCart(it.productId, it.variantId || null));
      }

      if (!list.children.length) {
        body.innerHTML = `<div class="p-6 text-center text-sm muted">Your cart is empty.</div>`;
        footer.innerHTML = '';
        return;
      }

      body.replaceChildren(list);
      footer.innerHTML = `
        <div class="px-5 py-3 flex items-center justify-between text-base font-semibold">
          <span>${escapeHtml(t('subtotal'))}:</span>
          <span style="color:var(--color-primary)">${formatPrice(total)}</span>
        </div>
        <div class="px-5 pb-5 pt-1 grid grid-cols-1 sm:grid-cols-2 gap-2">
          <a href="/cart" data-track="drawer-view-cart" class="btn btn-ghost text-center uppercase tracking-wide">${escapeHtml(t('cart'))}</a>
          <a href="/checkout" data-track="drawer-checkout" class="btn btn-primary text-center uppercase tracking-wide">${escapeHtml(t('checkout'))}</a>
        </div>`;
    } finally {
      isRendering = false;
    }
  }

  function rowFor(product, item, variant = null) {
    const imgSrc = safeImageSrc(variant?.image_url || product.image_url);
    const unitPrice = effectiveVariantPrice(product, variant);
    const label = variant?.label || item.variantLabel || '';
    const href = escapeHtml(productHref(product));
    const li = document.createElement('li');
    li.className = 'flex items-start gap-3 px-5 py-3';
    li.innerHTML = `
      <a href="${href}" class="shrink-0 w-14 h-14 rounded-md overflow-hidden" style="background:var(--color-bg)">
        ${imgSrc ? `<img src="${escapeHtml(imgSrc)}" alt="" class="w-full h-full object-cover" loading="lazy" />` : ''}
      </a>
      <div class="flex-1 min-w-0">
        <a href="${href}" class="font-medium leading-snug line-clamp-2 hover:underline">
          ${escapeHtml(product.name)}
        </a>
        ${label ? `<div class="text-[11px] muted mt-0.5">${escapeHtml(label)}</div>` : ''}
        <div class="text-sm mt-1 flex items-baseline gap-1.5 flex-wrap">
          <span class="muted">${item.qty} ×</span>
          <span class="font-semibold" style="color:var(--color-primary)">${formatPrice(unitPrice)}</span>
        </div>
      </div>
      <button data-remove type="button" aria-label="Remove"
              class="shrink-0 w-7 h-7 rounded-full inline-flex items-center justify-center muted hover:opacity-70">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
        </svg>
      </button>
    `;
    li.querySelector('[data-remove]').addEventListener('click', () => removeFromCart(product.id, item.variantId || null));
    return li;
  }

  return { open, close };
}
