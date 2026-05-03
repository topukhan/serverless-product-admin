import { supabase } from './supabase.js';
import { getCustomerToken, isCustomerLoggedIn, onCustomerAuthChange } from './customer-auth.js';

// Wishlist with two backends:
//   - Guest: localStorage (key wishlist_v1) — array of product ids.
//   - Logged-in: Supabase via security-definer RPCs that take the customer token.
// On login we merge the local list into the account, then keep an in-memory
// cache synced from the server. The component layer uses isWishlisted() and
// toggleWishlist() — they handle the routing.

const KEY = 'wishlist_v1';
const EVENT = 'wishlist:change';

let cache = null; // Set<string> of product ids

function readLocal() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string') : [];
  } catch { return []; }
}
function writeLocal(ids) {
  try { localStorage.setItem(KEY, JSON.stringify(ids)); } catch {}
}

function emit() {
  window.dispatchEvent(new CustomEvent(EVENT, { detail: { ids: Array.from(cache || []) } }));
}

async function refreshFromServer() {
  const token = getCustomerToken();
  if (!token) return;
  const { data, error } = await supabase.rpc('get_my_wishlist', { p_token: token });
  if (error) { cache = new Set(); return; }
  cache = new Set((data || []).map((p) => p.id));
}

export async function initWishlist() {
  if (isCustomerLoggedIn()) {
    // If a guest wishlist exists, merge it then drop the local copy.
    const local = readLocal();
    if (local.length) {
      const token = getCustomerToken();
      try {
        await supabase.rpc('wishlist_merge', { p_token: token, p_product_ids: local });
        writeLocal([]);
      } catch {}
    }
    await refreshFromServer();
  } else {
    cache = new Set(readLocal());
  }
  emit();

  // React to login/logout: merge on login, fall back to local on logout.
  onCustomerAuthChange(async (profile) => {
    if (profile) {
      const local = readLocal();
      if (local.length) {
        const token = getCustomerToken();
        try {
          await supabase.rpc('wishlist_merge', { p_token: token, p_product_ids: local });
          writeLocal([]);
        } catch {}
      }
      await refreshFromServer();
    } else {
      cache = new Set(readLocal());
    }
    emit();
  });
}

export function getWishlistIds() {
  return Array.from(cache || new Set(readLocal()));
}

export function isWishlisted(productId) {
  if (cache) return cache.has(productId);
  return readLocal().includes(productId);
}

export async function addToWishlist(productId) {
  if (!cache) cache = new Set(readLocal());
  if (cache.has(productId)) return;
  cache.add(productId);
  if (isCustomerLoggedIn()) {
    const token = getCustomerToken();
    try { await supabase.rpc('wishlist_add', { p_token: token, p_product_id: productId }); }
    catch (err) { cache.delete(productId); emit(); throw err; }
  } else {
    writeLocal(Array.from(cache));
  }
  emit();
}

export async function removeFromWishlist(productId) {
  if (!cache) cache = new Set(readLocal());
  if (!cache.has(productId)) return;
  cache.delete(productId);
  if (isCustomerLoggedIn()) {
    const token = getCustomerToken();
    try { await supabase.rpc('wishlist_remove', { p_token: token, p_product_id: productId }); }
    catch (err) { cache.add(productId); emit(); throw err; }
  } else {
    writeLocal(Array.from(cache));
  }
  emit();
}

export async function toggleWishlist(productId) {
  if (isWishlisted(productId)) {
    await removeFromWishlist(productId);
    return false;
  }
  await addToWishlist(productId);
  return true;
}

export async function fetchWishlistProducts() {
  if (isCustomerLoggedIn()) {
    const token = getCustomerToken();
    const { data, error } = await supabase.rpc('get_my_wishlist', { p_token: token });
    if (error) throw error;
    return data || [];
  }
  const ids = readLocal();
  if (!ids.length) return [];
  const { data, error } = await supabase
    .from('products').select('*').in('id', ids);
  if (error) throw error;
  return data || [];
}

export function onWishlistChange(handler) {
  const listener = (e) => handler(e.detail);
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}
