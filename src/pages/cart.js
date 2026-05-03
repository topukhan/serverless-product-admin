import { getCart, setQty, removeFromCart, clearCart, onCartChange } from '../services/cart.js';
import { supabase } from '../services/supabase.js';
import { formatPrice, effectivePrice } from '../services/products.js';
import { getFlag } from '../services/branding.js';
import { getFeaturedCodes } from '../services/discounts.js';
import { isCustomerLoggedIn } from '../services/customer-auth.js';
import { confirmDialog } from '../components/dialog.js';
import { showToast } from '../components/toast.js';
import { escapeHtml } from '../lib/dom.js';

export async function CartPage() {
  const root = document.createElement('section');
  root.className = 'container-x py-10';

  const items = getCart();
  if (items.length === 0) {
    root.appendChild(emptyState());
    return root;
  }

  // Hydrate cart items with product data.
  const ids = items.map((i) => i.productId);
  const { data: products, error } = await supabase
    .from('products')
    .select('id, name, price, discount_price, image_url, stock')
    .in('id', ids);

  if (error) {
    root.innerHTML = `
      <div class="p-6 rounded-lg" style="background:#fef2f2;color:#991b1b">
        Failed to load cart: ${escapeHtml(error.message)}
      </div>`;
    return root;
  }

  const byId = new Map(products.map((p) => [p.id, p]));
  // Drop any cart entries whose product no longer exists.
  const valid = items.filter((it) => byId.has(it.productId));
  if (valid.length !== items.length) {
    items
      .filter((it) => !byId.has(it.productId))
      .forEach((it) => removeFromCart(it.productId));
  }

  // Featured promo codes — fetched once, rendered conditionally on each
  // re-render based on whether the current subtotal qualifies.
  let featuredCodes = [];
  getFeaturedCodes().then((codes) => { featuredCodes = codes; render(); });

  const promoBanner = document.createElement('div');
  promoBanner.className = 'mb-6';
  promoBanner.style.display = 'none';
  root.appendChild(promoBanner);

  const heading = document.createElement('header');
  heading.className = 'mb-8 flex items-end justify-between flex-wrap gap-3';
  heading.innerHTML = `
    <div>
      <h1 class="text-3xl sm:text-4xl font-bold tracking-tight">Your cart</h1>
      <p class="mt-1 muted text-sm" data-summary></p>
    </div>
    <button data-clear class="btn btn-ghost text-sm">Clear cart</button>
  `;
  root.appendChild(heading);

  const grid = document.createElement('div');
  grid.className = 'grid lg:grid-cols-[1fr_360px] gap-8 items-start';
  root.appendChild(grid);

  const list = document.createElement('div');
  list.className = 'card divide-y';
  list.style.borderColor = 'var(--color-border)';
  grid.appendChild(list);

  const summary = document.createElement('aside');
  summary.className = 'card p-5 sm:p-6 lg:sticky lg:top-20';
  grid.appendChild(summary);

  const summaryEl = heading.querySelector('[data-summary]');
  heading.querySelector('[data-clear]').addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: 'Clear your cart?',
      message: 'This will remove all items from your cart. You can always add them back later.',
      confirmText: 'Clear cart',
      cancelText: 'Keep items',
      variant: 'danger',
    });
    if (ok) {
      clearCart();
      showToast('Cart cleared');
    }
  });

  function render() {
    const current = getCart().filter((it) => byId.has(it.productId));
    if (current.length === 0) {
      root.replaceChildren(emptyState());
      return;
    }

    const total = current.reduce(
      (s, it) => s + effectivePrice(byId.get(it.productId)) * it.qty,
      0
    );
    const itemCount = current.reduce((s, it) => s + it.qty, 0);

    summaryEl.textContent = `${itemCount} item${itemCount === 1 ? '' : 's'}`;

    paintPromoBanner(promoBanner, featuredCodes, total);

    list.replaceChildren(...current.map((it) => CartRow(it, byId.get(it.productId))));

    summary.innerHTML = `
      <div class="text-sm font-semibold">Order summary</div>
      <dl class="mt-4 space-y-2 text-sm">
        <div class="flex justify-between"><dt class="muted">Items</dt><dd>${itemCount}</dd></div>
        <div class="flex justify-between"><dt class="muted">Subtotal</dt><dd>${formatPrice(total)}</dd></div>
        <div class="flex justify-between"><dt class="muted">Shipping</dt><dd class="muted">Calculated at checkout</dd></div>
      </dl>
      <div class="mt-4 pt-4 border-t flex justify-between items-baseline divider"
           style="border-color:var(--color-border)">
        <span class="font-semibold">Total</span>
        <span class="text-xl font-semibold" style="color:var(--color-primary)">
          ${formatPrice(total)}
        </span>
      </div>
      <a href="#/checkout" class="btn btn-primary w-full mt-5">
        Checkout
      </a>
      <p class="mt-2 text-xs muted text-center">
        ${isCustomerLoggedIn()
          ? 'Cash on delivery. We\'ll save it to your orders.'
          : 'Cash on delivery. No account needed.'}
      </p>
    `;
  }

  render();
  onCartChange(render);
  return root;
}

function CartRow(item, product) {
  const row = document.createElement('div');
  row.className = 'p-4 sm:p-5 flex items-start gap-4';
  row.innerHTML = `
    <div class="w-20 h-20 sm:w-24 sm:h-24 rounded-md overflow-hidden flex-shrink-0"
         style="background: var(--color-bg)">
      ${product.image_url
        ? `<img src="${product.image_url}" alt="" class="w-full h-full object-cover" />`
        : `<div class="w-full h-full flex items-center justify-center muted text-xs">No image</div>`}
    </div>
    <div class="flex-1 min-w-0">
      <a href="#/product/${product.id}" class="font-medium hover:underline line-clamp-1">
        ${escapeHtml(product.name)}
      </a>
      <div class="text-sm mt-0.5 flex items-baseline gap-1.5 flex-wrap">
        <span class="muted">${formatPrice(effectivePrice(product))} each</span>
        ${product.discount_price != null && Number(product.discount_price) < Number(product.price)
          ? `<span class="text-xs muted line-through">${formatPrice(product.price)}</span>`
          : ''}
      </div>
      <div class="mt-3 flex items-center gap-3">
        <div class="inline-flex items-center rounded-md overflow-hidden"
             style="border: 1px solid var(--color-border)">
          <button data-dec aria-label="Decrease"
                  class="w-8 h-8 hover:bg-[color:var(--color-primary-soft)]">−</button>
          <span data-qty class="w-9 text-center text-sm">${item.qty}</span>
          <button data-inc aria-label="Increase"
                  class="w-8 h-8 hover:bg-[color:var(--color-primary-soft)]"
                  ${item.qty >= product.stock ? 'disabled' : ''}>+</button>
        </div>
        <button data-remove class="text-xs muted hover:text-[color:var(--color-text)]">
          Remove
        </button>
      </div>
    </div>
    <div class="text-right">
      <div class="font-semibold" style="color: var(--color-primary)">
        ${formatPrice(effectivePrice(product) * item.qty)}
      </div>
      ${product.stock < item.qty
        ? `<div class="text-xs mt-1" style="color:#b45309">${
            getFlag('show_stock')
              ? `Only ${product.stock} in stock`
              : 'Limited stock'
          }</div>`
        : ''}
    </div>
  `;
  row.querySelector('[data-dec]').addEventListener('click', () => setQty(product.id, item.qty - 1));
  row.querySelector('[data-inc]').addEventListener('click', () => setQty(product.id, item.qty + 1));
  row.querySelector('[data-remove]').addEventListener('click', () => removeFromCart(product.id));
  return row;
}

// Renders a friendly banner when the current cart subtotal qualifies for one
// or more featured codes. If multiple qualify, picks the one giving the
// largest saving (so the customer sees the best offer they can use right now).
function paintPromoBanner(el, codes, subtotal) {
  if (!codes?.length || subtotal <= 0) { el.style.display = 'none'; return; }
  const eligible = codes
    .filter((c) => Number(subtotal) >= Number(c.min_subtotal || 0))
    .map((c) => ({
      ...c,
      _saving: c.type === 'percent'
        ? Math.round(subtotal * Number(c.value) / 100 * 100) / 100
        : Math.min(Number(c.value), subtotal),
    }))
    .sort((a, b) => b._saving - a._saving);
  if (!eligible.length) { el.style.display = 'none'; return; }

  const best = eligible[0];
  el.style.display = '';
  el.innerHTML = `
    <div class="rounded-lg p-4 sm:p-5 flex items-center gap-3 sm:gap-4"
         style="background:var(--color-primary-soft);
                border:1px solid color-mix(in srgb, var(--color-primary) 30%, transparent)">
      <span class="shrink-0 w-9 h-9 rounded-full inline-flex items-center justify-center"
            style="background:var(--color-primary);color:#fff">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
             stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <line x1="19" y1="5" x2="5" y2="19"/>
          <circle cx="6.5" cy="6.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/>
        </svg>
      </span>
      <div class="flex-1 min-w-0 text-sm">
        <div class="font-semibold" style="color:var(--color-text)">
          You'll save ${formatPrice(best._saving)} with this cart
        </div>
        <div class="muted text-xs sm:text-[13px] mt-0.5">
          Apply code <span class="font-mono font-semibold"
            style="color:var(--color-primary)">${escapeHtml(best.code)}</span> at checkout${best.description ? ` — ${escapeHtml(best.description)}` : ''}.
        </div>
      </div>
    </div>
  `;
}

function emptyState() {
  const el = document.createElement('section');
  el.className = 'container-x py-20 text-center';
  el.innerHTML = `
    <div class="mx-auto w-16 h-16 rounded-full flex items-center justify-center"
         style="background: var(--color-primary-soft); color: var(--color-primary)">
      <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor"
           stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
        <circle cx="9"  cy="20" r="1.5"/>
        <circle cx="18" cy="20" r="1.5"/>
        <path d="M3 4h2l2.4 12.4a2 2 0 0 0 2 1.6h7.6a2 2 0 0 0 2-1.6L21 8H6"/>
      </svg>
    </div>
    <h1 class="mt-5 text-2xl font-bold tracking-tight">Your cart is empty</h1>
    <p class="mt-2 muted">Browse the catalog to add something nice.</p>
    <a href="#/products" class="btn btn-primary mt-6">Browse products</a>
  `;
  return el;
}
