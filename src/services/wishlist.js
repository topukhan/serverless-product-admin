import { supabase, isSupabaseConfigured } from './supabase.js';
import { getCustomerToken, isCustomerLoggedIn, onCustomerAuthChange } from './customer-auth.js';
import { getProductsByIds } from './products.js';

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

function extractIds(data) {
  if (!Array.isArray(data)) return [];
  return data.map((item) => (typeof item === 'string' ? item : item?.id)).filter(Boolean);
}

async function mergeLocalIntoServer() {
  const local = readLocal();
  if (!local.length || !isSupabaseConfigured) return;
  const token = getCustomerToken();
  if (!token) return;
  try {
    const { data, error } = await supabase.rpc('wishlist_merge', { p_token: token, p_product_ids: local });
    if (!error) {
      writeLocal([]);
      if (Array.isArray(data)) cache = new Set(extractIds(data));
    }
  } catch {}
}

async function refreshFromServer() {
  if (!isSupabaseConfigured) return;
  const token = getCustomerToken();
  if (!token) return;
  try {
    const { data, error } = await supabase.rpc('get_my_wishlist', { p_token: token });
    // Keep existing cache intact on network/transient error instead of wiping it empty.
    if (error) return;
    cache = new Set(extractIds(data));
  } catch {}
}

export async function initWishlist() {
  if (isCustomerLoggedIn() && isSupabaseConfigured) {
    await mergeLocalIntoServer();
    await refreshFromServer();
  } else {
    cache = new Set(readLocal());
  }
  emit();

  onCustomerAuthChange(async (profile) => {
    if (profile && isSupabaseConfigured) {
      await mergeLocalIntoServer();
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
  if (isCustomerLoggedIn() && isSupabaseConfigured) {
    const token = getCustomerToken();
    try {
      const { error } = await supabase.rpc('wishlist_add', { p_token: token, p_product_id: productId });
      if (error) throw error;
    } catch (err) {
      cache.delete(productId);
      emit();
      throw err;
    }
  } else {
    writeLocal(Array.from(cache));
  }
  emit();
}

export async function removeFromWishlist(productId) {
  if (!cache) cache = new Set(readLocal());
  if (!cache.has(productId)) return;
  cache.delete(productId);
  if (isCustomerLoggedIn() && isSupabaseConfigured) {
    const token = getCustomerToken();
    try {
      const { error } = await supabase.rpc('wishlist_remove', { p_token: token, p_product_id: productId });
      if (error) throw error;
    } catch (err) {
      cache.add(productId);
      emit();
      throw err;
    }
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
  if (isCustomerLoggedIn() && isSupabaseConfigured) {
    const token = getCustomerToken();
    const { data, error } = await supabase.rpc('get_my_wishlist', { p_token: token });
    if (error) throw error;
    if (!Array.isArray(data) || !data.length) return [];
    // Migration 030 returns uuid[]; support both uuid[] and legacy product row arrays.
    if (typeof data[0] === 'string') {
      const rows = await getProductsByIds(data);
      const byId = new Map(rows.map((p) => [p.id, p]));
      return data.map((id) => byId.get(id)).filter(Boolean);
    }
    return data;
  }
  const ids = readLocal();
  if (!ids.length) return [];
  return getProductsByIds(ids);
}

export function onWishlistChange(handler) {
  const listener = (e) => handler(e.detail);
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}
