// Lightweight optional client-side Facebook Pixel loader.
// No-ops completely when no valid numeric fb_pixel_id is configured in Site Settings.

let loadedPixelId = null;

export function initPixel(pixelId) {
  const clean = String(pixelId || '').trim();
  if (!/^\d{6,20}$/.test(clean)) return;
  if (loadedPixelId === clean || typeof window === 'undefined') return;
  loadedPixelId = clean;

  if (!window.fbq) {
    const fbq = function (...args) {
      if (fbq.callMethod) fbq.callMethod.apply(fbq, args);
      else fbq.queue.push(args);
    };
    fbq.push = fbq;
    fbq.loaded = true;
    fbq.version = '2.0';
    fbq.queue = [];
    window.fbq = fbq;
    if (!window._fbq) window._fbq = fbq;

    const s = document.createElement('script');
    s.async = true;
    s.src = 'https://connect.facebook.net/en_US/fbevents.js';
    document.head.appendChild(s);
  }

  window.fbq('init', clean);
  window.fbq('track', 'PageView');
}

export function trackPixel(eventName, params = {}, options = null) {
  if (!loadedPixelId || typeof window === 'undefined' || typeof window.fbq !== 'function') return;
  try {
    if (options && options.eventID) {
      window.fbq('track', eventName, params, { eventID: options.eventID });
    } else {
      window.fbq('track', eventName, params);
    }
  } catch {}
}
