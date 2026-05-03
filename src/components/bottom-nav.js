import { cartCount, onCartChange } from '../services/cart.js';
import { getWishlistIds, onWishlistChange } from '../services/wishlist.js';
import { isCustomerLoggedIn, onCustomerAuthChange } from '../services/customer-auth.js';
import { openCartDrawer } from './cart-drawer.js';

// Fixed bottom navigation rendered on mobile/tablet only. Hidden on lg+
// where the same destinations live in the header. Order: Shop, Wishlist,
// Cart, My account. Cart click opens the drawer (or no-ops on the cart
// page); My account points to the login page when signed out.
export function BottomNav() {
  const wrap = document.createElement('nav');
  wrap.setAttribute('aria-label', 'Primary');
  wrap.className = 'lg:hidden fixed bottom-0 left-0 right-0 z-30';
  wrap.style.cssText = `
    background: var(--color-surface);
    border-top: 1px solid var(--color-border);
    padding-bottom: env(safe-area-inset-bottom, 0px);
    box-shadow: 0 -4px 16px rgb(0 0 0 / 0.06);
  `;

  wrap.innerHTML = `
    <ul class="grid grid-cols-4 text-[11px]">
      <li>${itemTpl({ key: 'shop', href: '#/products', label: 'Shop', icon: shopIcon() })}</li>
      <li>${itemTpl({ key: 'wishlist', href: '#/account/wishlist', label: 'Wishlist', icon: heartIcon(), badge: true })}</li>
      <li>${itemTpl({ key: 'cart', href: '#/cart', label: 'Cart', icon: cartIcon(), badge: true, drawer: true })}</li>
      <li>${itemTpl({ key: 'account', href: '#/account', label: 'My account', icon: userIcon() })}</li>
    </ul>
  `;

  const cartLink   = wrap.querySelector('[data-key="cart"]');
  const cartBadge  = cartLink.querySelector('[data-badge]');
  const wlLink     = wrap.querySelector('[data-key="wishlist"]');
  const wlBadge    = wlLink.querySelector('[data-badge]');
  const accountLink = wrap.querySelector('[data-key="account"]');

  function paintBadge(el, n) {
    el.textContent = String(n);
    el.classList.toggle('hidden', n === 0);
  }
  function paintCart() { paintBadge(cartBadge, cartCount()); }
  function paintWishlist() { paintBadge(wlBadge, getWishlistIds().length); }
  function paintAccount() {
    accountLink.href = isCustomerLoggedIn() ? '#/account' : '#/login';
  }
  paintCart(); paintWishlist(); paintAccount();
  onCartChange(paintCart);
  onWishlistChange(paintWishlist);
  onCustomerAuthChange(paintAccount);

  // Cart tap -> drawer (or no-op on cart page).
  cartLink.addEventListener('click', (e) => {
    const hash = location.hash || '';
    if (hash === '#/cart' || hash.startsWith('#/cart?')) return; // let nav happen / no-op
    e.preventDefault();
    openCartDrawer();
  });

  // Active highlight on hash change.
  function paintActive() {
    const hash = location.hash || '#/';
    wrap.querySelectorAll('[data-key]').forEach((a) => {
      const target = a.getAttribute('href');
      const isActive =
        (target === '#/products' && hash.startsWith('#/products')) ||
        (target === '#/account/wishlist' && hash === '#/account/wishlist') ||
        (target === '#/cart' && hash.startsWith('#/cart')) ||
        ((target === '#/account' || target === '#/login') && (hash.startsWith('#/account') || hash === '#/login'));
      a.style.color = isActive ? 'var(--color-primary)' : 'var(--color-text)';
    });
  }
  paintActive();
  window.addEventListener('hashchange', paintActive);

  return wrap;
}

function itemTpl({ key, href, label, icon, badge = false, drawer = false }) {
  return `
    <a data-key="${key}" href="${href}"
       class="flex flex-col items-center gap-0.5 py-2 transition active:opacity-70"
       style="color:var(--color-text)">
      <span class="relative inline-flex items-center justify-center">
        ${icon}
        ${badge ? `
          <span data-badge
                class="hidden absolute -top-1.5 -right-2 min-w-[16px] h-[16px] px-1 inline-flex items-center justify-center
                       rounded-full text-[10px] font-semibold text-white"
                style="background:var(--color-primary)">0</span>` : ''}
      </span>
      <span>${label}</span>
    </a>`;
}

function shopIcon() {
  return `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
               stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
    <path d="M3 9.5L4 4h16l1 5.5"/>
    <path d="M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5"/>
    <path d="M9 21v-6h6v6"/>
  </svg>`;
}
function heartIcon() {
  return `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
               stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
    <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>
  </svg>`;
}
function cartIcon() {
  return `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
               stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
    <path d="M5 7h14l-1.5 10a2 2 0 0 1-2 1.7H8.5a2 2 0 0 1-2-1.7L5 7z"/>
    <path d="M9 7V5a3 3 0 0 1 6 0v2"/>
  </svg>`;
}
function userIcon() {
  return `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
               stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
    <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/>
    <circle cx="12" cy="7" r="4"/>
  </svg>`;
}
