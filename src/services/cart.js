// Guest cart — browser state persisted in localStorage with safe fallbacks.

const KEY = 'cart_v1';
const EVENT = 'cart:change';

let memoryFallback = [];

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
  window.dispatchEvent(new CustomEvent(EVENT, { detail: items }));
}

export function getCart() {
  return read();
}

export function cartCount() {
  return read().reduce((n, it) => n + (Number(it.qty) || 0), 0);
}

export function addToCart(productId, qty = 1) {
  const add = Math.max(1, Number(qty) || 1);
  const items = read().map((it) => ({ ...it }));
  const existing = items.find((it) => it.productId === productId);
  if (existing) existing.qty += add;
  else items.push({ productId, qty: add });
  write(items);
}

export function setQty(productId, qty) {
  const items = read()
    .map((it) => (it.productId === productId ? { ...it, qty: Math.max(0, Number(qty) || 0) } : it))
    .filter((it) => it.qty > 0);
  write(items);
}

export function removeFromCart(productId) {
  write(read().filter((it) => it.productId !== productId));
}

export function clearCart() {
  write([]);
}

export function onCartChange(handler) {
  const listener = (e) => handler(e.detail);
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}
