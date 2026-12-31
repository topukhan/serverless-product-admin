import {
  getBranding,
  getFlag,
  getResolvedColorScheme,
  setColorScheme,
  onColorSchemeChange,
} from '../services/branding.js';
import {
  isCustomerLoggedIn, onCustomerAuthChange, getCachedCustomerProfile,
  logoutCustomer,
} from '../services/customer-auth.js';
import { getMyUnreadMessageCount } from '../services/customer-orders.js';
import { getWishlistIds, onWishlistChange } from '../services/wishlist.js';
import { getCatalog, formatPrice, effectivePrice, productHref } from '../services/products.js';
import { currentRoutePath, navigate } from '../services/router.js';
import { track } from '../services/analytics.js';
import { getLang, setLang, t } from '../services/i18n.js';
import { escapeHtml } from '../lib/dom.js';
import { safeImageSrc } from '../lib/safe-url.js';
import { CartIcon } from './cart-icon.js';
import { confirmDialog } from './dialog.js';
import { showToast } from './toast.js';

export function Header() {
  const b = getBranding();
  const logoSrc = safeImageSrc(b.logo_url);
  const lang = getLang();
  const el = document.createElement('header');
  el.className = 'sticky top-0 z-30 backdrop-blur-md';
  el.style.background = 'color-mix(in srgb, var(--color-surface) 85%, transparent)';
  el.style.borderBottom = '1px solid var(--color-border)';

  el.innerHTML = `
    <div class="container-x h-14 flex items-center gap-2 sm:gap-3">
      <a href="/" class="flex items-center gap-2 group shrink-0">
        ${logoSrc
          ? `<img src="${escapeHtml(logoSrc)}" alt="${escapeHtml(b.site_name)}" class="h-7 w-auto" />`
          : `<span class="inline-block w-7 h-7 rounded-md transition group-hover:scale-105"
                   style="background: var(--color-primary)"></span>`
        }
        <span class="hidden sm:inline font-semibold text-[15px] tracking-tight truncate">${escapeHtml(b.site_name)}</span>
      </a>

      <div class="flex-1 min-w-0 max-w-xl relative">
        <div class="relative">
          <input data-search type="search" placeholder="${escapeHtml(t('searchPlaceholder'))}"
                 autocomplete="off" enterkeyhint="search"
                 class="w-full h-9 pl-3 pr-10 rounded-md text-sm focus:outline-none"
                 style="background:var(--color-surface); border:1px solid var(--color-border); color:var(--color-text)" />
          <button data-search-submit type="button" aria-label="Search"
                  class="absolute right-0 top-0 h-9 w-9 inline-flex items-center justify-center rounded-r-md"
                  style="background:var(--color-primary); color:var(--color-primary-fg, #fff)">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                 stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
            </svg>
          </button>
        </div>
        <div data-search-dropdown
             class="hidden absolute left-0 right-0 top-full mt-1.5 z-40 rounded-md overflow-hidden"
             style="background:var(--color-surface); border:1px solid var(--color-border);
                    box-shadow:0 12px 32px rgb(0 0 0 / 0.15)">
        </div>
      </div>

      <div class="flex items-center gap-1 shrink-0">
        <a href="/products" data-link
           class="hidden lg:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium transition hover:bg-[color:var(--color-primary-soft)]"
           style="color:var(--color-text)">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
               stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
            <path d="M3 9.5L4 4h16l1 5.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5"/>
          </svg>
          <span>${escapeHtml(t('shop'))}</span>
        </a>
        <a href="/track-order" data-link
           class="hidden xl:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-sm font-medium transition hover:bg-[color:var(--color-primary-soft)]"
           style="color:var(--color-text)">
          <span>${escapeHtml(t('trackOrder'))}</span>
        </a>
        <a href="/account/wishlist" aria-label="${escapeHtml(t('wishlist'))}"
           class="hidden lg:inline-flex btn-icon relative" data-wishlist-slot>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
               stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
            <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>
          </svg>
          <span data-wishlist-badge
                class="hidden absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-semibold inline-flex items-center justify-center"
                style="background: var(--color-primary); color: var(--color-primary-fg, #fff)">0</span>
        </a>
        <span data-account-slot class="hidden lg:inline-flex"></span>
        <span data-cart-slot class="hidden lg:inline-flex"></span>
        <button data-lang-toggle type="button"
                class="hidden sm:inline-flex items-center justify-center px-2 h-8 rounded-md text-xs font-semibold transition hover:bg-[color:var(--color-primary-soft)]"
                style="border:1px solid var(--color-border); color:var(--color-text)"
                title="Switch language (English / বাংলা)">
          ${lang === 'bn' ? 'EN' : 'বাংলা'}
        </button>
        <button data-theme-toggle class="btn-icon hidden lg:inline-flex" aria-label="Toggle theme"></button>
        <button data-mobile-toggle class="btn-icon relative" aria-label="Open menu">
          <svg data-icon-bars width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
               stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M3 6h18M3 12h18M3 18h18"/>
          </svg>
          <svg data-icon-x class="hidden" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
               stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
          </svg>
        </button>
      </div>
    </div>

    <div data-mobile-nav class="hidden absolute left-0 right-0 top-full"
         style="transition: opacity 180ms ease, transform 200ms cubic-bezier(0.22,0.61,0.36,1); opacity: 0; transform: translateY(-4px); pointer-events: none; max-height: calc(100dvh - 3.5rem); overflow-y: auto; overscroll-behavior: contain;">
      <div class="mx-3 mt-1 mb-3 rounded-2xl overflow-hidden"
           style="background: var(--color-surface); border: 1px solid var(--color-border); box-shadow: 0 12px 32px rgb(0 0 0 / 0.12), 0 2px 6px rgb(0 0 0 / 0.06);">
        <nav class="py-1.5" aria-label="Mobile navigation">
          ${mobileNavLink('/',            t('home'),       iconHome)}
          ${mobileNavLink('/products',    t('shop'),       iconBag)}
          ${mobileNavLink('/track-order', t('trackOrder'), iconTruck)}
          <div class="mx-3 my-1.5 border-t" style="border-color:var(--color-border)"></div>
          ${mobileNavLink('/about',       t('about'),      iconInfo)}
          ${mobileNavLink('/contact',     t('contact'),    iconHelp)}
          <div data-mobile-account-slot></div>
        </nav>
        <div class="px-3 py-2 mt-1 border-t flex items-center justify-between gap-2"
             style="border-color:var(--color-border)">
          <button data-lang-toggle type="button"
                  class="px-2.5 py-1 rounded-md text-xs font-semibold"
                  style="border:1px solid var(--color-border); color:var(--color-text)">
            ${lang === 'bn' ? 'Switch to English' : 'বাংলায় দেখুন'}
          </button>
          <button data-theme-toggle data-mobile-theme class="btn-icon" aria-label="Toggle theme"></button>
        </div>
      </div>
    </div>
  `;

  el.querySelector('[data-cart-slot]').replaceWith(CartIcon());

  // Language switcher
  el.querySelectorAll('[data-lang-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setLang(getLang() === 'bn' ? 'en' : 'bn');
    });
  });

  // Theme toggle
  const themeBtns = el.querySelectorAll('[data-theme-toggle]');
  function paintTheme() {
    if (!el.isConnected) return;
    const scheme = getResolvedColorScheme();
    const title = scheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
    themeBtns.forEach((btn) => {
      btn.innerHTML = scheme === 'dark' ? sunIcon() : moonIcon();
      btn.title = title;
    });
  }
  paintTheme();
  themeBtns.forEach((btn) => btn.addEventListener('click', () => {
    setColorScheme(getResolvedColorScheme() === 'dark' ? 'light' : 'dark');
  }));
  onColorSchemeChange(paintTheme);

  // Mobile menu toggle
  const mobileNav = el.querySelector('[data-mobile-nav]');
  const mobileToggle = el.querySelector('[data-mobile-toggle]');
  const iconBars = mobileToggle.querySelector('[data-icon-bars]');
  const iconX    = mobileToggle.querySelector('[data-icon-x]');

  function openMobileNav() {
    mobileNav.classList.remove('hidden');
    iconBars?.classList.add('hidden');
    iconX?.classList.remove('hidden');
    requestAnimationFrame(() => {
      mobileNav.style.opacity = '1';
      mobileNav.style.transform = 'translateY(0)';
      mobileNav.style.pointerEvents = 'auto';
    });
  }
  function closeMobileNav() {
    mobileNav.style.opacity = '0';
    mobileNav.style.transform = 'translateY(-4px)';
    mobileNav.style.pointerEvents = 'none';
    iconBars?.classList.remove('hidden');
    iconX?.classList.add('hidden');
    setTimeout(() => mobileNav.classList.add('hidden'), 180);
  }
  function isMobileNavOpen() {
    return !mobileNav.classList.contains('hidden');
  }

  mobileToggle.addEventListener('click', (e) => {
    e.stopPropagation();
    if (isMobileNavOpen()) closeMobileNav(); else openMobileNav();
  });

  const closeOnOutside = (e) => {
    if (!el.isConnected) { document.removeEventListener('click', closeOnOutside); return; }
    if (!el.contains(e.target) && isMobileNavOpen()) closeMobileNav();
  };
  document.addEventListener('click', closeOnOutside);

  mobileNav.querySelectorAll('a[data-link]').forEach((a) =>
    a.addEventListener('click', closeMobileNav)
  );

  const updateActive = () => {
    if (!el.isConnected) return;
    const raw = currentRoutePath();
    const path = (raw.split('?')[0] || '/').replace(/\/+$/, '') || '/';
    el.querySelectorAll('[data-link]').forEach((a) => {
      const target = a.getAttribute('href');
      const isActive = target === path;
      a.classList.toggle('is-active', isActive);
      const isMobile = a.hasAttribute('data-mobile-link');
      if (isMobile) {
        a.style.background = isActive ? 'var(--color-primary)' : 'transparent';
        a.style.color = isActive ? 'var(--color-primary-fg, #fff)' : 'var(--color-text)';
        const iconChip = a.querySelector('[data-link-icon]');
        if (iconChip) {
          iconChip.style.background = isActive ? 'rgb(255 255 255 / 0.18)' : 'var(--color-bg)';
          iconChip.style.color = isActive ? 'var(--color-primary-fg, #fff)' : 'var(--color-text-muted, var(--color-text))';
        }
      } else {
        a.style.color = isActive ? 'var(--color-text)' : 'var(--color-muted)';
        a.style.background = isActive ? 'var(--color-primary-soft)' : 'transparent';
      }
    });
  };
  updateActive();
  window.addEventListener('route:end', updateActive);

  // Account slot (only shown when accounts feature flag is enabled OR customer is logged in).
  const accountSlot = el.querySelector('[data-account-slot]');
  const mobileAccountSlot = el.querySelector('[data-mobile-account-slot]');
  const accountsEnabled = () => !!getFlag('enable_customer_accounts');

  function paintMobileAccount() {
    if (!el.isConnected) return;
    const divider = `<div class="mx-3 my-1.5 border-t" style="border-color:var(--color-border)"></div>`;
    if (!isCustomerLoggedIn()) {
      if (!accountsEnabled()) {
        mobileAccountSlot.innerHTML = '';
        return;
      }
      mobileAccountSlot.innerHTML = `${divider}${mobileNavLink('/login', 'Sign in', iconUser)}`;
      mobileAccountSlot.querySelectorAll('a[data-link]').forEach((a) =>
        a.addEventListener('click', closeMobileNav)
      );
    } else {
      mobileAccountSlot.innerHTML = `
        ${divider}
        ${mobileNavLink('/account', 'My account', iconUser)}
        ${mobileNavLink('/account/orders', 'My orders', iconBag)}
        <button data-mobile-signout type="button"
           class="w-full mx-1.5 px-2.5 py-2 rounded-lg flex items-center gap-2.5 text-[14px] font-medium transition hover:bg-[color:var(--color-primary-soft)] text-left"
           style="color:var(--color-text); width:calc(100% - 0.75rem)">
          <span class="shrink-0 inline-flex items-center justify-center w-7 h-7 rounded-md"
                style="background:var(--color-bg); color:var(--color-text-muted, var(--color-text))">
            ${iconLogout()}
          </span>
          <span class="flex-1">Sign out</span>
        </button>
      `;
      mobileAccountSlot.querySelectorAll('a[data-link]').forEach((a) =>
        a.addEventListener('click', closeMobileNav)
      );
      mobileAccountSlot.querySelector('[data-mobile-signout]').addEventListener('click', async () => {
        closeMobileNav();
        const ok = await confirmDialog({
          title: 'Sign out?', confirmText: 'Sign out', cancelText: 'Stay',
          message: 'You can sign back in any time.',
        });
        if (!ok) return;
        await logoutCustomer();
        showToast('Signed out');
        navigate('/');
      });
    }
    updateActive();
  }

  async function paintAccount() {
    if (!el.isConnected) return;
    if (!isCustomerLoggedIn()) {
      accountSlot.innerHTML = '';
    } else {
      let unread = 0;
      try { unread = await getMyUnreadMessageCount(); } catch {}
      if (!el.isConnected) return;
      const initials = initialsFromProfile(getCachedCustomerProfile());
      const dot = unread > 0
        ? `<span class="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] inline-flex items-center justify-center rounded-full text-[10px] font-semibold px-1"
                 style="background:#1d4ed8;color:#fff;border:2px solid var(--color-surface)">${unread}</span>`
        : '';
      accountSlot.innerHTML = `
        <a href="/account" aria-label="My account"
           class="relative inline-flex items-center justify-center w-9 h-9 rounded-full text-sm font-semibold transition hover:opacity-90"
           style="background:var(--color-primary);color:var(--color-primary-fg, #fff)">
          ${initials ? escapeHtml(initials) : personIcon()}
          ${dot}
        </a>`;
    }
    updateActive();
  }

  paintAccount();
  paintMobileAccount();
  onCustomerAuthChange(() => { paintAccount(); paintMobileAccount(); });
  window.addEventListener('unread-messages:changed', paintAccount);

  wireHeaderSearch(el);

  const wlBadge = el.querySelector('[data-wishlist-badge]');
  if (wlBadge) {
    const paintWl = () => {
      if (!el.isConnected) return;
      const n = getWishlistIds().length;
      wlBadge.textContent = String(n);
      wlBadge.classList.toggle('hidden', n === 0);
    };
    paintWl();
    onWishlistChange(paintWl);
  }

  return el;
}

function wireHeaderSearch(el) {
  const input = el.querySelector('[data-search]');
  const dropdown = el.querySelector('[data-search-dropdown]');
  const submit = el.querySelector('[data-search-submit]');
  if (!input || !dropdown) return;

  let timer = null;
  let lastQ = '';

  function close() {
    dropdown.classList.add('hidden');
    dropdown.innerHTML = '';
  }

  async function runSearch(q) {
    if (q.length < 2) { close(); return; }
    dropdown.classList.remove('hidden');
    dropdown.innerHTML = `<div class="p-3 text-sm muted">Searching…</div>`;
    try {
      const { products } = await getCatalog();
      if (lastQ !== q) return;
      const lower = q.toLowerCase();
      const matches = products
        .filter((p) => (p.name || '').toLowerCase().includes(lower))
        .slice(0, 8);
      track('search', { meta: { query: q, results: matches.length } });
      if (!matches.length) {
        dropdown.innerHTML = `<div class="p-3 text-sm muted">No products match "${escapeHtml(q)}".</div>`;
        return;
      }
      dropdown.innerHTML = matches.map((p) => searchRow(p, q)).join('');
    } catch {
      dropdown.innerHTML = `<div class="p-3 text-sm muted">Unable to search right now.</div>`;
    }
  }

  input.addEventListener('input', () => {
    const q = input.value.trim();
    lastQ = q;
    if (timer) clearTimeout(timer);
    if (q.length < 2) { close(); return; }
    timer = setTimeout(() => runSearch(q), 180);
  });

  input.addEventListener('focus', () => {
    if (input.value.trim().length >= 2 && dropdown.innerHTML) {
      dropdown.classList.remove('hidden');
    }
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { input.blur(); close(); }
    if (e.key === 'Enter') {
      e.preventDefault();
      const q = input.value.trim();
      if (q) { navigate(`/products?q=${encodeURIComponent(q)}`); close(); }
    }
  });

  submit?.addEventListener('click', () => {
    const q = input.value.trim();
    if (q) { navigate(`/products?q=${encodeURIComponent(q)}`); close(); }
    else navigate('/products');
  });

  const onDocClick = (e) => {
    if (!el.isConnected) { document.removeEventListener('click', onDocClick); return; }
    if (!el.contains(e.target)) close();
  };
  document.addEventListener('click', onDocClick);
  window.addEventListener('route:end', () => {
    if (!el.isConnected) return;
    input.value = '';
    close();
  });
}

function searchRow(p, q) {
  const name = String(p.name || '');
  const idx = name.toLowerCase().indexOf(q.toLowerCase());
  const labelHtml = idx >= 0
    ? `${escapeHtml(name.slice(0, idx))}<u class="font-semibold">${escapeHtml(name.slice(idx, idx + q.length))}</u>${escapeHtml(name.slice(idx + q.length))}`
    : escapeHtml(name);
  const imgSrc = safeImageSrc(p.image_url);
  return `
    <a href="${escapeHtml(productHref(p))}" data-search-result
       class="flex items-center gap-3 px-3 py-2 hover:bg-[color:var(--color-primary-soft)] border-b last:border-b-0"
       style="border-color:var(--color-border); color:var(--color-text)">
      <span class="shrink-0 w-10 h-10 rounded overflow-hidden inline-flex items-center justify-center"
            style="background:var(--color-bg)">
        ${imgSrc ? `<img src="${escapeHtml(imgSrc)}" alt="" class="w-full h-full object-cover" loading="lazy" />` : ''}
      </span>
      <span class="flex-1 min-w-0">
        <span class="block text-sm leading-snug line-clamp-1">${labelHtml}</span>
        <span class="block text-sm font-semibold mt-0.5" style="color:var(--color-primary)">
          ${formatPrice(effectivePrice(p))}
        </span>
      </span>
    </a>
  `;
}

function initialsFromProfile(p) {
  if (!p) return '';
  const name = (p.full_name || '').trim();
  if (!name) return '';
  const parts = name.split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] || '';
  const last  = parts.length > 1 ? parts[parts.length - 1][0] : '';
  return (first + last).toUpperCase().slice(0, 2);
}

function personIcon() {
  return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>`;
}

function mobileNavLink(href, label, icon) {
  return `
    <a data-link data-mobile-link href="${escapeHtml(href)}"
       class="mx-1.5 px-2.5 py-2 rounded-lg flex items-center gap-2.5 text-[14px] font-medium transition hover:bg-[color:var(--color-primary-soft)]"
       style="color:var(--color-text)">
      <span data-link-icon class="shrink-0 inline-flex items-center justify-center w-7 h-7 rounded-md transition"
            style="background:var(--color-bg); color:var(--color-text-muted, var(--color-text))">
        ${icon ? icon() : ''}
      </span>
      <span class="flex-1">${escapeHtml(label)}</span>
    </a>`;
}

const NAV_ICON = `width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"`;
function iconHome()  { return `<svg ${NAV_ICON}><path d="M3 9.5L12 3l9 6.5V20a2 2 0 0 1-2 2h-3v-7H10v7H5a2 2 0 0 1-2-2z"/></svg>`; }
function iconBag()   { return `<svg ${NAV_ICON}><path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>`; }
function iconTruck() { return `<svg ${NAV_ICON}><rect x="1" y="3" width="15" height="13"/><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/></svg>`; }
function iconInfo()  { return `<svg ${NAV_ICON}><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>`; }
function iconHelp()  { return `<svg ${NAV_ICON}><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>`; }
function iconUser()  { return `<svg ${NAV_ICON}><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>`; }
function iconLogout(){ return `<svg ${NAV_ICON}><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>`; }
function sunIcon()   { return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg>`; }
function moonIcon()  { return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`; }
