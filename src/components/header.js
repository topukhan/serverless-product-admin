import {
  getBranding,
  getResolvedColorScheme,
  setColorScheme,
  onColorSchemeChange,
} from '../services/branding.js';
import {
  isCustomerLoggedIn, onCustomerAuthChange, getCachedCustomerProfile,
} from '../services/customer-auth.js';
import { getMyUnreadMessageCount } from '../services/customer-orders.js';
import { escapeHtml } from '../lib/dom.js';
import { CartIcon } from './cart-icon.js';

export function Header() {
  const b = getBranding();
  const el = document.createElement('header');
  el.className = 'sticky top-0 z-30 backdrop-blur-md';
  el.style.background = 'color-mix(in srgb, var(--color-surface) 80%, transparent)';
  el.style.borderBottom = '1px solid var(--color-border)';

  el.innerHTML = `
    <div class="container-x h-14 flex items-center gap-2">
      <!-- Logo + brand name -->
      <a href="#/" class="flex items-center gap-2 group min-w-0 flex-1">
        ${b.logo_url
          ? `<img src="${b.logo_url}" alt="${escapeHtml(b.site_name)}" class="h-7 w-auto shrink-0" />`
          : `<span class="inline-block w-7 h-7 rounded-md shrink-0 transition group-hover:scale-105"
                   style="background: var(--color-primary)"></span>`
        }
        <span class="font-semibold text-[15px] tracking-tight truncate">${escapeHtml(b.site_name)}</span>
      </a>

      <!-- Desktop nav (hidden on mobile) -->
      <nav class="hidden sm:flex items-center gap-1 text-sm" aria-label="Main navigation">
        ${navLink('#/',            'Home')}
        ${navLink('#/products',    'Products')}
        ${navLink('#/track-order', 'Track')}
        ${navLink('#/about',       'About')}
        ${navLink('#/contact',     'Contact')}
      </nav>

      <!-- Right side. Mobile order: Account → Cart → Hamburger (theme
           lives inside the menu). Desktop adds the theme toggle inline. -->
      <div class="flex items-center gap-1.5 shrink-0">
        <span data-account-slot></span>
        <span data-cart-slot></span>
        <button data-theme-toggle class="btn-icon hidden sm:inline-flex" aria-label="Toggle theme"></button>
        <button data-mobile-toggle class="btn-icon sm:hidden relative" aria-label="Open menu">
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

    <!-- Mobile dropdown nav (sm:hidden so it only shows on mobile) -->
    <div data-mobile-nav class="hidden sm:!hidden absolute left-0 right-0 top-full overflow-hidden"
         style="transition: opacity 180ms ease, transform 200ms cubic-bezier(0.22,0.61,0.36,1); opacity: 0; transform: translateY(-4px); pointer-events: none;">
      <div class="mx-3 mt-1 mb-3 rounded-2xl overflow-hidden"
           style="background: var(--color-surface);
                  border: 1px solid var(--color-border);
                  box-shadow: 0 12px 32px rgb(0 0 0 / 0.12), 0 2px 6px rgb(0 0 0 / 0.06);">
        <nav class="py-1.5" aria-label="Mobile navigation">
          ${mobileNavLink('#/',            'Home',     iconHome)}
          ${mobileNavLink('#/products',    'Products', iconBag)}
          ${mobileNavLink('#/track-order', 'Track',    iconTruck)}
          <div class="mx-3 my-1.5 border-t" style="border-color:var(--color-border)"></div>
          ${mobileNavLink('#/about',       'About',    iconInfo)}
          ${mobileNavLink('#/contact',     'Contact',  iconHelp)}
        </nav>
        <div class="px-3 py-2 mt-1 border-t flex items-center justify-between"
             style="border-color:var(--color-border)">
          <span class="text-xs muted">Appearance</span>
          <button data-theme-toggle data-mobile-theme class="btn-icon" aria-label="Toggle theme"></button>
        </div>
      </div>
    </div>
  `;

  el.querySelector('[data-cart-slot]').replaceWith(CartIcon());

  // Theme toggle — there are two buttons (desktop top-bar + inside mobile menu).
  const themeBtns = el.querySelectorAll('[data-theme-toggle]');
  function paintTheme() {
    const scheme = getResolvedColorScheme();
    const title = scheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
    themeBtns.forEach((btn) => {
      btn.innerHTML = scheme === 'dark' ? sunIcon() : moonIcon();
      btn.title = title;
    });
  }
  paintTheme();
  themeBtns.forEach((btn) => btn.addEventListener('click', () => {
    const next = getResolvedColorScheme() === 'dark' ? 'light' : 'dark';
    setColorScheme(next);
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

  // Close when clicking outside the header
  const closeOnOutside = (e) => {
    if (!el.isConnected) { document.removeEventListener('click', closeOnOutside); return; }
    if (!el.contains(e.target) && isMobileNavOpen()) closeMobileNav();
  };
  document.addEventListener('click', closeOnOutside);

  // Close when a mobile nav link is clicked
  mobileNav.querySelectorAll('a[data-link]').forEach((a) =>
    a.addEventListener('click', closeMobileNav)
  );

  // Active route highlight. Mobile links use a stronger filled-primary
  // active state for a more premium feel; desktop keeps the soft pill.
  const updateActive = () => {
    const hash = location.hash || '#/';
    el.querySelectorAll('[data-link]').forEach((a) => {
      const isActive = a.getAttribute('href') === hash;
      a.classList.toggle('is-active', isActive);
      const isMobile = a.hasAttribute('data-mobile-link');
      if (isMobile) {
        a.style.background = isActive ? 'var(--color-primary)' : 'transparent';
        a.style.color = isActive ? '#fff' : 'var(--color-text)';
        const iconChip = a.querySelector('[data-link-icon]');
        if (iconChip) {
          iconChip.style.background = isActive ? 'rgb(255 255 255 / 0.18)' : 'var(--color-bg)';
          iconChip.style.color = isActive ? '#fff' : 'var(--color-text-muted, var(--color-text))';
        }
      } else {
        a.style.color = isActive ? 'var(--color-text)' : 'var(--color-muted)';
        a.style.background = isActive ? 'var(--color-primary-soft)' : 'transparent';
      }
    });
  };
  updateActive();
  window.addEventListener('hashchange', updateActive);

  // Account / sign-in slot reflects auth state. Logged out -> primary
  // "Sign in" pill; logged in -> circular avatar icon with unread dot.
  const accountSlot = el.querySelector('[data-account-slot]');

  async function paintAccount() {
    if (!isCustomerLoggedIn()) {
      accountSlot.innerHTML = `
        <a href="#/login"
           class="btn btn-primary text-xs sm:text-sm px-3 py-1.5 sm:px-4 sm:py-2"
           style="border-radius:999px">
          Sign in
        </a>`;
    } else {
      let unread = 0;
      try { unread = await getMyUnreadMessageCount(); } catch {}
      const initials = initialsFromProfile(getCachedCustomerProfile());
      const dot = unread > 0
        ? `<span class="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] inline-flex items-center justify-center
                       rounded-full text-[10px] font-semibold px-1"
                 style="background:#1d4ed8;color:#fff;border:2px solid var(--color-surface)">${unread}</span>`
        : '';
      accountSlot.innerHTML = `
        <a href="#/account" aria-label="My account"
           class="relative inline-flex items-center justify-center w-9 h-9 rounded-full
                  text-sm font-semibold transition hover:opacity-90"
           style="background:var(--color-primary);color:#fff">
          ${initials || personIcon()}
          ${dot}
        </a>`;
    }
    updateActive();
  }
  paintAccount();
  onCustomerAuthChange(() => paintAccount());
  window.addEventListener('hashchange', paintAccount);
  window.addEventListener('unread-messages:changed', paintAccount);

  return el;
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
  return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
               stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
    <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/>
    <circle cx="12" cy="7" r="4"/>
  </svg>`;
}

function navLink(href, label) {
  return `<a data-link href="${href}"
            class="px-3 py-1.5 rounded-md transition hover:text-[color:var(--color-text)]">
            ${label}
          </a>`;
}

function mobileNavLink(href, label, icon) {
  return `
    <a data-link data-mobile-link href="${href}"
       class="mx-1.5 px-2.5 py-2 rounded-lg flex items-center gap-2.5 text-[14px] font-medium transition
              hover:bg-[color:var(--color-primary-soft)]"
       style="color:var(--color-text)">
      <span data-link-icon class="shrink-0 inline-flex items-center justify-center w-7 h-7 rounded-md transition"
            style="background:var(--color-bg); color:var(--color-text-muted, var(--color-text))">
        ${icon ? icon() : ''}
      </span>
      <span class="flex-1">${label}</span>
    </a>`;
}

const NAV_ICON = `width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
  stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"`;
function iconHome()  { return `<svg ${NAV_ICON}><path d="M3 9.5L12 3l9 6.5V20a2 2 0 0 1-2 2h-3v-7H10v7H5a2 2 0 0 1-2-2z"/></svg>`; }
function iconBag()   { return `<svg ${NAV_ICON}><path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>`; }
function iconTruck() { return `<svg ${NAV_ICON}><rect x="1" y="3" width="15" height="13"/><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/></svg>`; }
function iconInfo()  { return `<svg ${NAV_ICON}><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>`; }
function iconHelp()  { return `<svg ${NAV_ICON}><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>`; }

function sunIcon() {
  return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
               stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
    <circle cx="12" cy="12" r="4"/>
    <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/>
  </svg>`;
}
function moonIcon() {
  return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
               stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
    <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>
  </svg>`;
}
