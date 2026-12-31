// Guest cart — browser state persisted in localStorage with variant support.
// Backward-compatible with legacy `{ productId, qty }` items (variantId = null).

const KEY = 'cart_v1';
const EVENT = 'cart:change';

let memoryFallback = [];

function sameLine(item, productId, variantId = null) {
  return item.productId === productId && (item.variantId || null) === (variantId || null);
}

function read() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return memoryFallback;
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return memoryFallback;
  }
}

function write(items) {
  memoryFallback = items;
  try { localStorage.setItem(KEY, JSON.stringify(items)); } catch {}
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(EVENT, { detail: items }));
  }
}

export function getCart() {
  return read();
}

export function cartCount() {
  return read().reduce((n, it) => n + (Number(it.qty) || 0), 0);
}

export function addToCart(productId, qty = 1, { variantId = null, variantLabel = null } = {}) {
  const add = Math.max(1, Number(qty) || 1);
  const items = read().map((it) => ({ ...it }));
  const existing = items.find((it) => sameLine(it, productId, variantId));
  if (existing) {
    existing.qty += add;
    if (variantLabel) existing.variantLabel = variantLabel;
  } else {
    items.push({
      productId,
      variantId: variantId || null,
      variantLabel: variantLabel || null,
      qty: add,
    });
  }
  write(items);
}

export function setQty(productId, qty, variantId = null) {
  const items = read()
    .map((it) => (sameLine(it, productId, variantId) ? { ...it, qty: Math.max(0, Number(qty) || 0) } : it))
    .filter((it) => it.qty > 0);
  write(items);
}

export function removeFromCart(productId, variantId = null) {
  write(read().filter((it) => !sameLine(it, productId, variantId)));
}

export function clearCart() {
  write([]);
}

export function onCartChange(handler) {
  const listener = (e) => handler(e.detail);
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}
