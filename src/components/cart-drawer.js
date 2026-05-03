import { supabase } from '../services/supabase.js';
import { getCart, removeFromCart, onCartChange } from '../services/cart.js';
import { formatPrice, effectivePrice } from '../services/products.js';
import { escapeHtml } from '../lib/dom.js';

// Slide-in cart sidebar shown when the user clicks the cart icon.
// Mounts a single shared instance lazily on the first open() call so
// multiple cart icons (header, mobile bottom nav) share state.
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
           class="absolute right-0 top-0 h-full w-3/4 sm:w-[420px] flex flex-col
                  shadow-2xl transition-transform duration-250"
           style="background:var(--color-surface); transform:translateX(100%)">
      <header class="flex items-center justify-between gap-3 px-5 py-4 border-b"
              style="border-color:var(--color-border)">
        <h2 class="text-lg font-semibold tracking-tight">Shopping cart</h2>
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

  // Re-render when cart changes (qty/remove/add from anywhere).
  onCartChange(() => {
    if (root.getAttribute('aria-hidden') === 'false') render();
  });
  // Close when navigating to a different route (so it doesn't sit on top
  // of the cart or checkout page after the user clicks View Cart).
  window.addEventListener('hashchange', close);

  async function render() {
    const items = getCart();
    if (items.length === 0) {
      body.innerHTML = `
        <div class="flex-1 flex flex-col items-center justify-center text-center px-6 py-16">
          <div class="w-14 h-14 rounded-full mb-4 flex items-center justify-center"
               style="background:var(--color-bg)">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                 stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/>
              <path d="M3 4h2l2.4 12.4a2 2 0 0 0 2 1.6h7.6a2 2 0 0 0 2-1.6L21 8H6"/>
            </svg>
          </div>
          <p class="font-medium">Your cart is empty</p>
          <p class="text-sm muted mt-1">Add some products to get started.</p>
        </div>
      `;
      footer.innerHTML = '';
      return;
    }

    body.innerHTML = `<ul data-list class="divide-y" style="border-color:var(--color-border)"></ul>`;
    const list = body.querySelector('[data-list]');
    const ids = items.map((i) => i.productId);
    const { data: products, error } = await supabase
      .from('products')
      .select('id, name, price, discount_price, image_url')
      .in('id', ids);
    if (error) {
      body.innerHTML = `<div class="p-6 text-sm" style="color:#b91c1c">Failed to load: ${escapeHtml(error.message)}</div>`;
      footer.innerHTML = '';
      return;
    }
    const byId = new Map((products || []).map((p) => [p.id, p]));
    let total = 0;
    for (const it of items) {
      const p = byId.get(it.productId);
      if (!p) { removeFromCart(it.productId); continue; }
      total += effectivePrice(p) * it.qty;
      list.appendChild(rowFor(p, it));
    }

    footer.innerHTML = `
      <div class="px-5 py-3 flex items-center justify-between text-base font-semibold">
        <span>Subtotal:</span>
        <span style="color:var(--color-primary)">${formatPrice(total)}</span>
      </div>
      <div class="px-5 pb-5 pt-1 grid grid-cols-1 sm:grid-cols-2 gap-2">
        <a href="#/cart" data-track="drawer-view-cart"
           class="btn btn-ghost text-center uppercase tracking-wide">View cart</a>
        <a href="#/checkout" data-track="drawer-checkout"
           class="btn btn-primary text-center uppercase tracking-wide">Checkout</a>
      </div>
    `;
  }

  function rowFor(product, item) {
    const li = document.createElement('li');
    li.className = 'flex items-start gap-3 px-5 py-3';
    li.innerHTML = `
      <a href="#/product/${product.id}" class="shrink-0 w-14 h-14 rounded-md overflow-hidden"
         style="background:var(--color-bg)">
        ${product.image_url
          ? `<img src="${product.image_url}" alt="" class="w-full h-full object-cover" loading="lazy" />`
          : ''}
      </a>
      <div class="flex-1 min-w-0">
        <a href="#/product/${product.id}" class="font-medium leading-snug line-clamp-2 hover:underline">
          ${escapeHtml(product.name)}
        </a>
        <div class="text-sm mt-1 flex items-baseline gap-1.5 flex-wrap">
          <span class="muted">${item.qty} ×</span>
          <span class="font-semibold" style="color:var(--color-primary)">
            ${formatPrice(effectivePrice(product))}
          </span>
          ${product.discount_price != null && Number(product.discount_price) < Number(product.price)
            ? `<span class="text-xs muted line-through">${formatPrice(product.price)}</span>`
            : ''}
        </div>
      </div>
      <button data-remove type="button" aria-label="Remove"
              class="shrink-0 w-7 h-7 rounded-full inline-flex items-center justify-center muted hover:opacity-70">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
             stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
        </svg>
      </button>
    `;
    li.querySelector('[data-remove]').addEventListener('click', () => removeFromCart(product.id));
    return li;
  }

  return { open, close };
}
