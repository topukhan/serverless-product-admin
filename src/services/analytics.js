import { supabase, isSupabaseConfigured } from './supabase.js';
import { getCustomerToken, onCustomerAuthChange } from './customer-auth.js';

const SESSION_KEY = 'analytics_session_v1';
const QUEUE_KEY   = 'analytics_queue_v1';
const FLUSH_MS    = 15_000;
const MAX_QUEUE   = 200;
const MAX_BATCH   = 50;
const BASE_BACKOFF_MS = 2_000;
const MAX_BACKOFF_MS  = 60_000;

let inited = false;
let cachedSessionId = null;
let flushTimer = null;
let retryTimer = null;
let inFlight = false;
let consecutiveFailures = 0;
let pageEnteredAt = 0;
let lastPath = null;

function newId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

function getSessionId() {
  if (cachedSessionId) return cachedSessionId;
  try { cachedSessionId = localStorage.getItem(SESSION_KEY); } catch {}
  if (!cachedSessionId) {
    cachedSessionId = newId();
    try { localStorage.setItem(SESSION_KEY, cachedSessionId); } catch {}
  }
  return cachedSessionId;
}

function readQueue() {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch { return []; }
}

function writeQueue(arr) {
  try { localStorage.setItem(QUEUE_KEY, JSON.stringify(arr)); } catch {}
}

function currentPath() {
  if (location.hash && location.hash.startsWith('#/')) {
    return location.hash.slice(1);
  }
  return location.pathname + (location.search || '');
}

export function track(event, props = {}) {
  if (!event || !isSupabaseConfigured) return;
  const payload = {
    session_id:     getSessionId(),
    customer_token: getCustomerToken(),
    event:          String(event).slice(0, 64),
    path:           props.path ?? currentPath(),
    target:         props.target ?? null,
    meta:           props.meta ?? {},
    occurred_at:    new Date().toISOString(),
    ua:             (navigator.userAgent || '').slice(0, 256),
    referrer:       (document.referrer || '').slice(0, 512),
  };
  const q = readQueue();
  q.push(payload);
  if (q.length > MAX_QUEUE) q.splice(0, q.length - MAX_QUEUE);
  writeQueue(q);
}

// In-flight locked + exponential backoff so offline/paused backends NEVER trigger retry storms.
export async function flushAnalytics() {
  if (!isSupabaseConfigured || inFlight) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

  const q = readQueue();
  if (!q.length) return;

  inFlight = true;
  const batch = q.slice(0, MAX_BATCH);
  writeQueue(q.slice(batch.length));

  try {
    const { error } = await supabase.rpc('track_events_batch', { events: batch });
    if (error) throw error;
    consecutiveFailures = 0;

    // Drain remaining batches gently if more exist.
    if (readQueue().length) {
      clearTimeout(retryTimer);
      retryTimer = setTimeout(() => flushAnalytics(), 500);
    }
  } catch {
    consecutiveFailures += 1;
    const merged = batch.concat(readQueue());
    writeQueue(merged.slice(-MAX_QUEUE));

    // Exponential backoff up to 60s; stop retrying aggressively while offline.
    const delay = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * Math.pow(2, consecutiveFailures - 1));
    clearTimeout(retryTimer);
    if (consecutiveFailures <= 5) {
      retryTimer = setTimeout(() => flushAnalytics(), delay);
    }
  } finally {
    inFlight = false;
  }
}

export function initAnalytics() {
  if (inited || !isSupabaseConfigured) return;
  inited = true;

  function firePageView() {
    const path = currentPath();
    if (path.startsWith('/admin')) return;
    const now = Date.now();
    if (lastPath && pageEnteredAt) {
      track('page_leave', {
        path: lastPath,
        meta: { duration_ms: now - pageEnteredAt },
      });
    }
    lastPath = path;
    pageEnteredAt = now;
    track('page_view', { path, meta: { from: document.referrer || null } });
  }

  firePageView();
  window.addEventListener('route:end', firePageView);

  document.addEventListener('click', (e) => {
    const el = e.target?.closest?.('[data-track]');
    if (!el) return;
    const target = el.getAttribute('data-track');
    if (!target) return;
    let meta = {};
    const rawMeta = el.getAttribute('data-track-meta');
    if (rawMeta) { try { meta = JSON.parse(rawMeta); } catch {} }
    track('click', { target, meta });
  }, true);

  flushTimer = setInterval(() => flushAnalytics(), FLUSH_MS);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      if (lastPath && pageEnteredAt) {
        track('page_leave', {
          path: lastPath,
          meta: { duration_ms: Date.now() - pageEnteredAt, reason: 'hidden' },
        });
      }
      flushAnalytics();
    }
  });

  window.addEventListener('online', () => {
    consecutiveFailures = 0;
    flushAnalytics();
  });

  onCustomerAuthChange(() => { flushAnalytics(); });
}

export function _resetAnalyticsForTests() {
  inited = false;
  inFlight = false;
  consecutiveFailures = 0;
  cachedSessionId = null;
  if (flushTimer) clearInterval(flushTimer);
  if (retryTimer) clearTimeout(retryTimer);
  flushTimer = null;
  retryTimer = null;
  try {
    localStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(QUEUE_KEY);
  } catch {}
}
