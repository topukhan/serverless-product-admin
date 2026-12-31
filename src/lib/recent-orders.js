// Per-device record of recent orders placed from this browser.
// Stores { orderNumber, trackingToken, placedAt, totalAmount } so the shopper
// can reopen their invoice/tracking view without re-entering credentials.

const KEY = 'recent_orders_v2';
const LEGACY_KEY = 'recent_orders_v1';
const MAX = 8;

export function getRecentOrders() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) {
        return arr
          .filter((item) => item && typeof item.orderNumber === 'string' && item.orderNumber.length > 0)
          .slice(0, MAX);
      }
    }
    // Migrate legacy v1 string array gracefully.
    const legacyRaw = localStorage.getItem(LEGACY_KEY);
    if (legacyRaw) {
      const legacy = JSON.parse(legacyRaw);
      if (Array.isArray(legacy)) {
        return legacy
          .filter((s) => typeof s === 'string' && s.length > 0)
          .slice(0, MAX)
          .map((orderNumber) => ({ orderNumber, trackingToken: null, placedAt: null, totalAmount: null }));
      }
    }
    return [];
  } catch {
    return [];
  }
}

export function pushRecentOrder(entry) {
  const rec = typeof entry === 'string'
    ? { orderNumber: entry, trackingToken: null, placedAt: new Date().toISOString(), totalAmount: null }
    : {
        orderNumber: entry?.orderNumber || entry?.order_number || '',
        trackingToken: entry?.trackingToken || entry?.tracking_token || null,
        placedAt: entry?.placedAt || new Date().toISOString(),
        totalAmount: entry?.totalAmount ?? entry?.total_amount ?? null,
      };
  if (!rec.orderNumber) return;

  const existing = getRecentOrders();
  const prev = existing.find((o) => o.orderNumber === rec.orderNumber);
  const merged = {
    ...rec,
    trackingToken: rec.trackingToken || prev?.trackingToken || null,
  };
  const next = [merged, ...existing.filter((o) => o.orderNumber !== rec.orderNumber)].slice(0, MAX);
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {}
}

export function getRecentOrderToken(orderNumber) {
  if (!orderNumber) return null;
  const hit = getRecentOrders().find((o) => o.orderNumber === orderNumber);
  return hit?.trackingToken || null;
}

export function clearRecentOrders() {
  try {
    localStorage.removeItem(KEY);
    localStorage.removeItem(LEGACY_KEY);
  } catch {}
}
