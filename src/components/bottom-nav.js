import { cartCount, onCartChange } from '../services/cart.js';
import { getWishlistIds, onWishlistChange } from '../services/wishlist.js';
import { getFlag } from '../services/branding.js';
import { isCustomerLoggedIn, onCustomerAuthChange } from '../services/customer-auth.js';
import { currentRoutePath } from '../services/router.js';
import { t } from '../services/i18n.js';
import { escapeHtml } from '../lib/dom.js';
import { openCartDrawer } from './cart-drawer.js';

export function BottomNav() {
  const showAccount = !!getFlag('enable_customer_accounts') || isCustomerLoggedIn();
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
      <li>${itemTpl({ key: 'shop',     href: '/products',         label: t('shop'),       icon: shopIcon() })}</li>
      <li>${itemTpl({ key: 'wishlist', href: '/account/wishlist', label: t('wishlist'),   icon: heartIcon(), badge: true })}</li>
      <li>${itemTpl({ key: 'cart',     href: '/cart',             label: t('cart'),       icon: cartIcon(), badge: true })}</li>
      <li>${showAccount
        ? itemTpl({ key: 'account', href: isCustomerLoggedIn() ? '/account' : '/login', label: t('account'), icon: userIcon() })
        : itemTpl({ key: 'track',   href: '/track-order', label: t('trackOrder'), icon: truckIcon() })}</li>
    </ul>
  `;

  const cartLink    = wrap.querySelector('[data-key="cart"]');
  const cartBadge   = cartLink.querySelector('[data-badge]');
  const wlLink      = wrap.querySelector('[data-key="wishlist"]');
  const wlBadge     = wlLink.querySelector('[data-badge]');
  const accountLink = wrap.querySelector('[data-key="account"]');

  function paintBadge(el, n) {
    el.textContent = String(n);
    el.classList.toggle('hidden', n === 0);
  }
  const paintCart     = () => { if (wrap.isConnected) paintBadge(cartBadge, cartCount()); };
  const paintWishlist = () => { if (wrap.isConnected) paintBadge(wlBadge, getWishlistIds().length); };
  const paintAccount  = () => {
    if (accountLink && wrap.isConnected) {
      accountLink.href = isCustomerLoggedIn() ? '/account' : '/login';
    }
  };

  paintBadge(cartBadge, cartCount());
  paintBadge(wlBadge, getWishlistIds().length);
  onCartChange(paintCart);
  onWishlistChange(paintWishlist);
  onCustomerAuthChange(paintAccount);

  cartLink.addEventListener('click', (e) => {
    const path = currentRoutePath().split('?')[0];
    if (path === '/cart') return;
    e.preventDefault();
    openCartDrawer();
  });

  function paintActive() {
    if (!wrap.isConnected) return;
    const path = currentRoutePath().split('?')[0] || '/';
    wrap.querySelectorAll('[data-key]').forEach((a) => {
      const target = a.getAttribute('href');
      const isActive =
        (target === '/products' && path.startsWith('/products')) ||
        (target === '/account/wishlist' && path === '/account/wishlist') ||
        (target === '/cart' && path.startsWith('/cart')) ||
        (target === '/track-order' && path.startsWith('/track-order')) ||
        ((target === '/account' || target === '/login') && (path.startsWith('/account') || path === '/login'));
      a.style.color = isActive ? 'var(--color-primary)' : 'var(--color-text)';
    });
  }
  paintActive();
  window.addEventListener('route:end', paintActive);

  return wrap;
}

function itemTpl({ key, href, label, icon, badge = false }) {
  return `
    <a data-key="${key}" href="${escapeHtml(href)}"
       class="flex flex-col items-center gap-0.5 py-2 transition active:opacity-70"
       style="color:var(--color-text)">
      <span class="relative inline-flex items-center justify-center">
        ${icon}
        ${badge ? `
          <span data-badge
                class="hidden absolute -top-1.5 -right-2 min-w-[16px] h-[16px] px-1 inline-flex items-center justify-center rounded-full text-[10px] font-semibold"
                style="background:var(--color-primary); color:var(--color-primary-fg, #fff)">0</span>` : ''}
      </span>
      <span>${escapeHtml(label)}</span>
    </a>`;
}

function shopIcon()  { return `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9.5L4 4h16l1 5.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5"/><path d="M9 21v-6h6v6"/></svg>`; }
function heartIcon() { return `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>`; }
function cartIcon()  { return `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 7h14l-1.5 10a2 2 0 0 1-2 1.7H8.5a2 2 0 0 1-2-1.7L5 7z"/><path d="M9 7V5a3 3 0 0 1 6 0v2"/></svg>`; }
function userIcon()  { return `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>`; }
function truckIcon() { return `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="1" y="3" width="15" height="13"/><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/></svg>`; }
