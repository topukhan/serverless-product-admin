import { supabase, isSupabaseConfigured } from './supabase.js';
import { safeImageSrc } from '../lib/safe-url.js';

const FALLBACK_BRAND = {
  site_name: 'My Store',
  logo_url: null,
  favicon_url: null,
  font_family: 'ui-sans-serif, system-ui, sans-serif',
  order_rate_limit_count: 5,
  order_rate_limit_minutes: 15,
  order_reservation_hours: 24,
  delivery_charge_inside_dhaka: 60,
  delivery_charge_outside_dhaka: 130,
  delivery_label_inside_dhaka:  'Inside Dhaka',
  delivery_label_outside_dhaka: 'Outside Dhaka',
  order_message_limit:          10,
  password_reset_url:           '',
  top_bar_enabled:              false,
  top_bar_phone:                '',
  top_bar_button_label:         '',
  top_bar_button_url:           '',
  products_per_page:            12,
  storefront_lang:              'en',
  fb_pixel_id:                  '',
  manual_payment_config:        { enabled: false, bkash: '', nagad: '', rocket: '', instruction: '' },
};

export const DEFAULT_FLAGS = {
  show_stock:               true,
  show_sold:                true,
  show_route_loader:        true,
  enable_customer_accounts: false,
};

const FALLBACK_LIGHT = {
  bg: '#f7f3ed', surface: '#ffffff', border: '#e8e1d4',
  text: '#1f1c18', muted: '#6b6358',
  primary: '#4a5c3a', primary_hover: '#3a492d',
  secondary: '#a89580', accent: '#c8956d',
};

// WCAG AA contrast-checked dark palette (primary #5c8a47 / #4f79b8 ensures >= 4.5:1 with white text).
const FALLBACK_DARK = {
  bg: '#0f1115', surface: '#1a1d23', border: '#2a2e36',
  text: '#f1f5f9', muted: '#9ca3af',
  primary: '#4d7c41', primary_hover: '#5c914e',
  secondary: '#7a8a6e', accent: '#d4a373',
};

const PALETTE_KEYS = [
  ['bg',            '--color-bg'],
  ['surface',       '--color-surface'],
  ['border',        '--color-border'],
  ['text',          '--color-text'],
  ['muted',         '--color-muted'],
  ['primary',       '--color-primary'],
  ['primary_hover', '--color-primary-hover'],
  ['secondary',     '--color-secondary'],
  ['accent',        '--color-accent'],
];

let brandingLoaded = false;
let cachedBrand = null;
let cachedTheme = null;
let cachedFlags = null;

const SCHEME_KEYS = {
  public: 'color_scheme_public_v1',
  admin:  'color_scheme_admin_v1',
};
const SCHEME_CHANGE_EVENT = 'color-scheme:change';

function currentContext() {
  const hash = location.hash || '';
  const path = location.pathname || '/';
  return hash.startsWith('#/admin') || path.startsWith('/admin') ? 'admin' : 'public';
}

export async function loadBranding() {
  if (brandingLoaded && cachedBrand) {
    return { brand: cachedBrand, theme: cachedTheme, flags: cachedFlags };
  }

  if (!isSupabaseConfigured) {
    cachedBrand = { ...FALLBACK_BRAND };
    cachedTheme = null;
    cachedFlags = { ...DEFAULT_FLAGS };
    brandingLoaded = true;
    installSchemeMediaListener();
    applyBranding(cachedBrand, cachedTheme);
    return { brand: cachedBrand, theme: cachedTheme, flags: cachedFlags };
  }

  try {
    const { data, error } = await supabase
      .from('settings')
      .select('*, theme:themes!active_theme_id(*)')
      .eq('id', 1)
      .single();

    if (error) {
      console.warn('[branding] using fallback:', error.message);
      cachedBrand = { ...FALLBACK_BRAND };
      cachedTheme = null;
      cachedFlags = { ...DEFAULT_FLAGS };
    } else {
      cachedBrand = { ...FALLBACK_BRAND, ...data };
      cachedTheme = data.theme || null;
      cachedFlags = { ...DEFAULT_FLAGS, ...(data.flags || {}) };
    }
  } catch (err) {
    console.warn('[branding] using fallback:', err?.message || err);
    cachedBrand = { ...FALLBACK_BRAND };
    cachedTheme = null;
    cachedFlags = { ...DEFAULT_FLAGS };
  }

  brandingLoaded = true;
  installSchemeMediaListener();
  applyBranding(cachedBrand, cachedTheme);
  return { brand: cachedBrand, theme: cachedTheme, flags: cachedFlags };
}

export function getBranding() {
  return cachedBrand ?? FALLBACK_BRAND;
}
export function getTheme() {
  return cachedTheme;
}
export function getFlags() {
  return cachedFlags ?? { ...DEFAULT_FLAGS };
}
export function getFlag(name) {
  return getFlags()[name];
}

export const PRODUCT_CARD_LAYOUTS = ['compact', 'standard', 'spotlight', 'minimal'];
export function getProductCardLayout() {
  const layout = (cachedBrand?.product_card_layout || '').toLowerCase();
  return PRODUCT_CARD_LAYOUTS.includes(layout) ? layout : 'standard';
}

export const CART_BUTTON_ICONS = ['plus', 'cart'];
export function getCartButtonIcon() {
  const icon = (cachedBrand?.cart_button_icon || '').toLowerCase();
  return CART_BUTTON_ICONS.includes(icon) ? icon : 'cart';
}

export function getColorSchemePreference(ctx = currentContext()) {
  try {
    const v = localStorage.getItem(SCHEME_KEYS[ctx]);
    return v === 'light' || v === 'dark' ? v : 'auto';
  } catch { return 'auto'; }
}

export function getResolvedColorScheme(ctx = currentContext()) {
  const pref = getColorSchemePreference(ctx);
  if (pref === 'light' || pref === 'dark') return pref;
  if (typeof window === 'undefined' || !window.matchMedia) return 'light';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function setColorScheme(next) {
  const ctx = currentContext();
  try {
    if (next === 'auto') localStorage.removeItem(SCHEME_KEYS[ctx]);
    else localStorage.setItem(SCHEME_KEYS[ctx], next);
  } catch {}
  applyBranding(cachedBrand || FALLBACK_BRAND, cachedTheme);
  window.dispatchEvent(new CustomEvent(SCHEME_CHANGE_EVENT, {
    detail: { resolved: getResolvedColorScheme(), pref: getColorSchemePreference(), context: ctx },
  }));
}

export function onColorSchemeChange(handler) {
  const listener = (e) => handler(e.detail);
  window.addEventListener(SCHEME_CHANGE_EVENT, listener);
  return () => window.removeEventListener(SCHEME_CHANGE_EVENT, listener);
}

export function paletteOf(theme, mode) {
  const fb = mode === 'dark' ? FALLBACK_DARK : FALLBACK_LIGHT;
  const t = theme || {};
  const get = (key) => t[`${mode}_${key}`] || fb[key];
  return Object.fromEntries(PALETTE_KEYS.map(([k]) => [k, get(k)]));
}

let schemeListenerInstalled = false;
function installSchemeMediaListener() {
  if (schemeListenerInstalled || typeof window === 'undefined') return;
  schemeListenerInstalled = true;
  try {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', () => {
      if (getColorSchemePreference() === 'auto') {
        applyBranding(cachedBrand || FALLBACK_BRAND, cachedTheme);
        window.dispatchEvent(new CustomEvent(SCHEME_CHANGE_EVENT, {
          detail: { resolved: getResolvedColorScheme(), pref: 'auto', context: currentContext() },
        }));
      }
    });
  } catch {}

  let lastContext = currentContext();
  const onRouteCheck = () => {
    const ctx = currentContext();
    if (ctx === lastContext) return;
    lastContext = ctx;
    applyBranding(cachedBrand || FALLBACK_BRAND, cachedTheme);
    window.dispatchEvent(new CustomEvent(SCHEME_CHANGE_EVENT, {
      detail: { resolved: getResolvedColorScheme(), pref: getColorSchemePreference(), context: ctx },
    }));
  };
  window.addEventListener('hashchange', onRouteCheck);
  window.addEventListener('route:end', onRouteCheck);
}

export function _setCachedFlags(flags) {
  cachedFlags = { ...DEFAULT_FLAGS, ...flags };
}

export async function refreshBranding() {
  brandingLoaded = false;
  cachedBrand = null;
  cachedTheme = null;
  cachedFlags = null;
  return loadBranding();
}

export function previewTheme(theme) {
  applyBranding(getBranding(), theme);
}

export function restoreTheme() {
  applyBranding(getBranding(), cachedTheme);
}

// Compute WCAG contrast-safe foreground color (#ffffff vs #0f172a) for any primary hex color!
export function contrastForegroundFor(hex) {
  const rgb = parseRgb(hex);
  if (!rgb) return '#ffffff';
  const [r, g, b] = rgb.map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const whiteContrast = (1.05) / (lum + 0.05);
  return whiteContrast >= 4.5 ? '#ffffff' : '#0f172a';
}

function applyBranding(brand, theme) {
  const root = document.documentElement.style;
  const scheme = getResolvedColorScheme();
  document.documentElement.setAttribute('data-color-scheme', scheme);

  const palette = paletteOf(theme, scheme);
  for (const [k, cssVar] of PALETTE_KEYS) {
    if (palette[k]) root.setProperty(cssVar, palette[k]);
  }

  // Ensure buttons & badges using var(--color-primary) always pass WCAG AA contrast!
  root.setProperty('--color-primary-fg', contrastForegroundFor(palette.primary));

  const rgb = hexToRgb(palette.primary);
  if (rgb) {
    root.setProperty('--color-primary-soft', `rgb(${rgb} / 0.10)`);
    root.setProperty('--ring-focus',         `0 0 0 3px rgb(${rgb} / 0.24)`);
  }

  if (brand.font_family) root.setProperty('--font-family', brand.font_family);
  document.title = brand.site_name || 'My Store';

  const safeFav = safeImageSrc(brand.favicon_url);
  if (safeFav) {
    const link = document.getElementById('favicon');
    if (link) link.href = safeFav;
  }
}

function parseRgb(hex) {
  if (!hex) return null;
  const m = String(hex).replace('#', '').match(/^([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i);
  if (!m) return null;
  return [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)];
}

function hexToRgb(hex) {
  const p = parseRgb(hex);
  return p ? `${p[0]} ${p[1]} ${p[2]}` : null;
}
