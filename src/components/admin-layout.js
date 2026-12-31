import { signOut, getUser } from '../services/auth.js';
import { getPendingOrderCount } from '../services/admin-orders.js';
import { getAdminUnreadMessageCount } from '../services/order-messages.js';
import {
  getResolvedColorScheme,
  setColorScheme,
  onColorSchemeChange,
} from '../services/branding.js';
import { navigate } from '../services/router.js';
import { showToast } from './toast.js';
import { confirmDialog } from './dialog.js';
import { escapeHtml } from '../lib/dom.js';

const NAV_GROUPS = [
  {
    label: null,
    items: [
      { key: 'dashboard', href: '/admin', label: 'Dashboard', icon: iconDashboard },
    ],
  },
  {
    label: 'Sales',
    items: [
      { key: 'orders',    href: '/admin/orders',    label: 'Orders',    icon: iconCart, badge: 'pending' },
      { key: 'customers', href: '/admin/customers', label: 'Customers', icon: iconUsers },
    ],
  },
  {
    label: 'Catalog',
    items: [
      { key: 'products',   href: '/admin/products',   label: 'Products',   icon: iconBox },
      { key: 'categories', href: '/admin/categories', label: 'Categories', icon: iconTag },
      { key: 'reviews',    href: '/admin/reviews',    label: 'Reviews',    icon: iconStar },
      { key: 'questions',  href: '/admin/questions',  label: 'Questions',  icon: iconChat },
    ],
  },
  {
    label: 'Marketing',
    items: [
      { key: 'banners',   href: '/admin/banners',   label: 'Banners',     icon: iconImage },
      { key: 'discounts', href: '/admin/discounts', label: 'Promo codes', icon: iconPercent },
      { key: 'notices',   href: '/admin/notices',   label: 'Notices',     icon: iconMegaphone },
    ],
  },
  {
    label: 'Pages',
    items: [
      { key: 'about',   href: '/admin/about',   label: 'About page', icon: iconBook },
      { key: 'contact', href: '/admin/contact', label: 'Contact',    icon: iconPhone },
      { key: 'footer',  href: '/admin/footer',  label: 'Footer',     icon: iconLayout },
    ],
  },
  {
    label: 'Insights',
    items: [
      { key: 'analytics', href: '/admin/analytics', label: 'Analytics', icon: iconChart },
    ],
  },
  {
    label: 'Settings',
    items: [
      { key: 'branding',      href: '/admin/branding',      label: 'Layouts & Themes', icon: iconPalette },
      { key: 'notifications', href: '/admin/notifications', label: 'Notifications',    icon: iconBell },
      { key: 'integrations',  href: '/admin/integrations',  label: 'Integrations & AI',icon: iconPlug },
      { key: 'site-settings', href: '/admin/site-settings', label: 'Site settings',    icon: iconSliders },
    ],
  },
];

// Persistent Admin Shell — mounts sidebar ONCE, swaps <main>, eliminates MutationObserver & listener leaks.
let adminShell = null;
let adminAside = null;
let adminMain  = null;
let pageUnmount = null;
let closeDrawerFn = null;

async function ensureShell() {
  if (adminShell) return adminShell;

  const user = await getUser();
  const root = document.createElement('div');
  root.className = 'min-h-screen flex flex-col lg:flex-row';
  root.style.background = 'var(--color-bg)';

  const aside = document.createElement('aside');
  aside.className =
    'sticky top-0 z-30 lg:w-60 lg:shrink-0 lg:h-screen lg:flex lg:flex-col ' +
    'border-b lg:border-b-0 lg:border-r';
  aside.style.background = 'var(--color-surface)';
  aside.style.borderColor = 'var(--color-border)';

  aside.innerHTML = `
    <div class="px-4 py-3 flex items-center gap-2 lg:px-5 lg:py-4">
      <a href="/admin" class="flex items-center gap-2 flex-1 min-w-0">
        <span class="inline-block w-7 h-7 rounded-md shrink-0" style="background: var(--color-primary)"></span>
        <span class="font-semibold tracking-tight">Admin</span>
      </a>
      <a href="/" target="_blank" rel="noopener noreferrer" title="View storefront"
         class="btn-icon text-xs muted" aria-label="View storefront">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/>
        </svg>
      </a>
      <button data-theme-toggle class="btn-icon lg:hidden" aria-label="Toggle theme"></button>
      <button data-mobile-toggle aria-label="Toggle navigation" class="lg:hidden btn-icon relative">
        <svg data-icon-bars width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M3 12h18M3 18h18"/></svg>
        <svg data-icon-x class="hidden" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
      </button>
    </div>

    <nav data-nav class="px-2 pb-4 lg:pb-2 lg:flex-1 lg:overflow-y-auto hidden lg:block">
      ${NAV_GROUPS.map((g, i) => navGroup(g, '', i === 0)).join('')}
    </nav>
    <div data-mobile-backdrop class="hidden"></div>

    <div class="hidden lg:block px-5 py-4 border-t" style="border-color: var(--color-border)">
      <div class="flex items-center justify-between gap-2">
        <div class="text-xs muted truncate flex-1" data-user-email>${escapeHtml(user?.email || 'Signed in')}</div>
        <button data-theme-toggle class="btn-icon shrink-0" aria-label="Toggle admin theme"></button>
      </div>
      <button data-signout class="btn btn-ghost w-full mt-2 text-sm">Sign out</button>
    </div>
  `;

  const mobileNav = aside.querySelector('[data-nav]');
  const backdrop  = aside.querySelector('[data-mobile-backdrop]');
  const toggleBtn = aside.querySelector('[data-mobile-toggle]');
  const iconBars  = toggleBtn.querySelector('[data-icon-bars]');
  const iconX     = toggleBtn.querySelector('[data-icon-x]');
  let isOpen = false;
  let savedBodyOverflow = '';

  function openMobileNav() {
    if (isOpen) return;
    isOpen = true;
    mobileNav.classList.remove('hidden');
    mobileNav.classList.add('admin-nav-mobile-open');
    backdrop.classList.remove('hidden');
    backdrop.classList.add('admin-nav-mobile-backdrop');
    iconBars.classList.add('hidden');
    iconX.classList.remove('hidden');
    savedBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  function closeMobileNav() {
    if (!isOpen) return;
    isOpen = false;
    mobileNav.classList.add('hidden');
    mobileNav.classList.remove('admin-nav-mobile-open');
    backdrop.classList.add('hidden');
    backdrop.classList.remove('admin-nav-mobile-backdrop');
    iconBars.classList.remove('hidden');
    iconX.classList.add('hidden');
    document.body.style.overflow = savedBodyOverflow;
  }
  closeDrawerFn = closeMobileNav;

  toggleBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (isOpen) closeMobileNav(); else openMobileNav();
  });
  backdrop.addEventListener('click', closeMobileNav);
  mobileNav.querySelectorAll('a').forEach((a) => a.addEventListener('click', closeMobileNav));

  const themeBtns = aside.querySelectorAll('[data-theme-toggle]');
  function paintTheme() {
    const scheme = getResolvedColorScheme();
    const title = scheme === 'dark' ? 'Switch admin to light mode' : 'Switch admin to dark mode';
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

  aside.querySelector('[data-signout]').addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: 'Sign out?',
      message: 'You can sign back in at any time.',
      confirmText: 'Sign out',
      cancelText: 'Stay',
    });
    if (!ok) return;
    await signOut();
    adminShell = null;
    adminAside = null;
    adminMain = null;
    showToast('Signed out');
    navigate('/admin/login');
  });

  const main = document.createElement('main');
  main.className = 'flex-1 min-w-0';
  root.append(aside, main);

  adminShell = root;
  adminAside = aside;
  adminMain  = main;
  return root;
}

export async function AdminLayout(pageResult, { active = '' } = {}) {
  await ensureShell();
  closeDrawerFn?.();

  if (typeof pageUnmount === 'function') {
    try { pageUnmount(); } catch {}
    pageUnmount = null;
  }

  let content = pageResult;
  if (pageResult && typeof pageResult === 'object' && 'node' in pageResult) {
    content = pageResult.node;
    pageUnmount = typeof pageResult.unmount === 'function' ? pageResult.unmount : null;
  } else if (typeof pageResult?._unmount === 'function') {
    pageUnmount = pageResult._unmount;
  }

  // Highlight active nav item
  adminAside.querySelectorAll('[data-nav-key]').forEach((a) => {
    const isActive = a.dataset.navKey === active;
    a.style.background = isActive ? 'var(--color-primary-soft)' : '';
    a.style.color = isActive ? 'var(--color-primary)' : 'var(--color-text)';
    a.style.fontWeight = isActive ? '600' : '';
  });

  adminMain.replaceChildren(content);
  paintPendingBadge(adminAside);

  return {
    node: adminShell,
    unmount: () => {
      closeDrawerFn?.();
      if (typeof pageUnmount === 'function') {
        try { pageUnmount(); } catch {}
        pageUnmount = null;
      }
    },
  };
}

export function notifyPendingChanged() {
  if (adminAside && adminAside.isConnected) paintPendingBadge(adminAside);
}

// Parallelized badge fetch!
async function paintPendingBadge(aside) {
  const [pending, unread] = await Promise.all([
    getPendingOrderCount().catch(() => 0),
    getAdminUnreadMessageCount().catch(() => 0),
  ]);
  if (!aside.isConnected) return;
  const link = aside.querySelector('a[data-nav-key="orders"]');
  if (!link) return;
  setBadge(link, '[data-pending-badge]', 'pendingBadge', pending, '#b91c1c');
  setBadge(link, '[data-msg-badge]',     'msgBadge',     unread,  '#1d4ed8', '💬 ');
}

function setBadge(parent, selector, dataKey, count, bg, prefix = '') {
  let badge = parent.querySelector(selector);
  if (count > 0) {
    if (!badge) {
      badge = document.createElement('span');
      badge.dataset[dataKey] = '';
      badge.className = 'ml-1 text-[11px] font-semibold px-1.5 py-0.5 rounded-full';
      badge.style.background = bg;
      badge.style.color = '#fff';
      parent.appendChild(badge);
    }
    badge.textContent = `${prefix}${count}`;
    if (selector === '[data-pending-badge]') badge.classList.add('ml-auto');
  } else if (badge) {
    badge.remove();
  }
}

function navGroup(group, active, isFirst) {
  const divider = isFirst ? '' : `<div class="mx-3 mt-4 mb-3 border-t" style="border-color:var(--color-border)"></div>`;
  const heading = group.label
    ? `<div class="px-3 ${isFirst ? 'pt-2' : ''} mb-1.5 text-[11px] font-semibold uppercase tracking-[0.14em]"
            style="color:var(--color-text-muted, var(--color-text)); opacity:.65">${escapeHtml(group.label)}</div>`
    : `<div class="${isFirst ? 'pt-2' : ''}"></div>`;
  return divider + heading + group.items.map((it) => navItem(it, active)).join('');
}

function navItem({ href, label, icon, key }, active) {
  const isActive = active === key;
  return `
    <a href="${href}" data-nav-key="${key}"
       class="flex items-center gap-2.5 px-3 py-2 rounded-md text-sm transition mb-0.5 hover:bg-[color:var(--color-primary-soft)]"
       style="${isActive ? 'background: var(--color-primary-soft); color: var(--color-primary); font-weight: 600;' : 'color: var(--color-text);'}">
      ${icon()}
      <span>${escapeHtml(label)}</span>
    </a>`;
}

const ICON_BASE = `width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"`;
function iconDashboard() { return `<svg ${ICON_BASE}><rect x="3" y="3" width="7" height="9"/><rect x="14" y="3" width="7" height="5"/><rect x="14" y="12" width="7" height="9"/><rect x="3" y="16" width="7" height="5"/></svg>`; }
function iconCart()      { return `<svg ${ICON_BASE}><circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M3 4h2l2.4 12.4a2 2 0 0 0 2 1.6h7.6a2 2 0 0 0 2-1.6L21 8H6"/></svg>`; }
function iconBox()       { return `<svg ${ICON_BASE}><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>`; }
function iconTag()       { return `<svg ${ICON_BASE}><path d="M20.59 13.41 13.42 20.58a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/></svg>`; }
function iconStar()      { return `<svg ${ICON_BASE}><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`; }
function iconChat()      { return `<svg ${ICON_BASE}><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>`; }
function iconPalette()   { return `<svg ${ICON_BASE}><circle cx="13.5" cy="6.5" r=".5"/><circle cx="17.5" cy="10.5" r=".5"/><circle cx="8.5" cy="7.5" r=".5"/><circle cx="6.5" cy="12.5" r=".5"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"/></svg>`; }
function iconSliders()   { return `<svg ${ICON_BASE}><line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/></svg>`; }
function iconBell()      { return `<svg ${ICON_BASE}><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>`; }
function iconImage()     { return `<svg ${ICON_BASE}><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>`; }
function iconUsers()     { return `<svg ${ICON_BASE}><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`; }
function iconPercent()   { return `<svg ${ICON_BASE}><line x1="19" y1="5" x2="5" y2="19"/><circle cx="6.5" cy="6.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/></svg>`; }
function iconMegaphone() { return `<svg ${ICON_BASE}><path d="M3 11v2a2 2 0 0 0 2 2h1l4 4V5L6 9H5a2 2 0 0 0-2 2z"/><path d="M14 7a5 5 0 0 1 0 10"/></svg>`; }
function iconBook()      { return `<svg ${ICON_BASE}><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>`; }
function iconPhone()     { return `<svg ${ICON_BASE}><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>`; }
function iconLayout()    { return `<svg ${ICON_BASE}><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="15" x2="21" y2="15"/></svg>`; }
function iconChart()     { return `<svg ${ICON_BASE}><line x1="3" y1="20" x2="21" y2="20"/><rect x="6" y="11" width="3" height="7"/><rect x="11" y="6" width="3" height="12"/><rect x="16" y="14" width="3" height="4"/></svg>`; }
function iconPlug()      { return `<svg ${ICON_BASE}><path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z"/></svg>`; }
function sunIcon()       { return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg>`; }
function moonIcon()      { return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`; }
