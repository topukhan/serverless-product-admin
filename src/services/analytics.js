import { supabase } from './supabase.js';
import { getCachedCustomerProfile, onCustomerAuthChange } from './customer-auth.js';

// Lightweight self-hosted analytics.
//
// Public API (intentionally tiny — keep the surface stable so callers
// don't break when internals change):
//   - initAnalytics()                 idempotent boot; wires page views + clicks
//   - track(event, props?)            queue an event; flushed in batches
//   - flushAnalytics({ beacon? })     force a flush (used on visibility hide)
//
// Design:
//   - Events live in a localStorage queue. Flushed on a timer, on
//     visibility change, and after each track() if the batch is ready.
//   - Failures keep events in the queue (best-effort delivery; we never
//     block the UI on a network call).
//   - Session id is a v4 uuid in localStorage. Customer id attaches
//     automatically when known.
//   - Instrumentation is delegated via [data-track] attributes so
//     adding/removing tracking points stays a one-line change.
//   - The only DB contract is the track_events_batch RPC. Removing this
//     module from the app should not break anything else.

const SESSION_KEY = 'analytics_session_v1';
const QUEUE_KEY   = 'analytics_queue_v1';
const FLUSH_MS    = 10_000;
const MAX_QUEUE   = 200;
const MAX_BATCH   = 50;

let inited = false;
let cachedSessionId = null;
let flushTimer = null;
let pageEnteredAt = 0;
let lastPath = null;

// ---------- internal helpers ----------

function newId() {
  // crypto.randomUUID() is everywhere we run, but guard just in case.
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxxxxxx4xxxyxxxxxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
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
  return location.hash || '#/';
}

// ---------- public API ----------

export function track(event, props = {}) {
  if (!event) return;
  const profile = getCachedCustomerProfile();
  const payload = {
    session_id:  getSessionId(),
    customer_id: profile?.customer_id || null,
    event:       String(event),
    path:        props.path  ?? currentPath(),
    target:      props.target ?? null,
    meta:        props.meta   ?? {},
    occurred_at: new Date().toISOString(),
    ua:          navigator.userAgent || '',
    referrer:    document.referrer || '',
  };
  const q = readQueue();
  q.push(payload);
  if (q.length > MAX_QUEUE) q.splice(0, q.length - MAX_QUEUE);
  writeQueue(q);
}

export async function flushAnalytics({ beacon = false } = {}) {
  const q = readQueue();
  if (!q.length) return;
  const batch = q.slice(0, MAX_BATCH);
  // Optimistically dequeue. If the call fails we re-queue.
  writeQueue(q.slice(batch.length));
  try {
    const { error } = await supabase.rpc('track_events_batch', { events: batch });
    if (error) throw error;
  } catch {
    // Network/RPC failure — re-queue (cap to MAX_QUEUE to avoid runaway growth).
    const merged = batch.concat(readQueue());
    writeQueue(merged.slice(-MAX_QUEUE));
  }
  // If more to send, kick another flush soon.
  if (readQueue().length) {
    setTimeout(() => flushAnalytics({ beacon }), 250);
  }
}

export function initAnalytics() {
  if (inited) return;
  inited = true;

  // 1) Auto page views on hash change. We also fire a 'page_leave' for
  //    the previous path with its duration so the dashboard can compute
  //    average time on page without a separate sessions table.
  function firePageView() {
    const path = currentPath();
    const now  = Date.now();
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
  window.addEventListener('hashchange', firePageView);

  // 2) Delegated click capture for any element with [data-track].
  //    `data-track` is the canonical event target name.
  //    `data-track-meta` is optional JSON (parsed lazily).
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-track]');
    if (!el) return;
    const target = el.getAttribute('data-track');
    let meta = {};
    const rawMeta = el.getAttribute('data-track-meta');
    if (rawMeta) { try { meta = JSON.parse(rawMeta); } catch {} }
    track('click', { target, meta });
  }, true);

  // 3) Periodic flush.
  flushTimer = setInterval(() => flushAnalytics(), FLUSH_MS);

  // 4) Flush when the tab is hidden (best chance to deliver pending
  //    events before the user leaves).
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      // Also fire a page_leave for the current path so we don't lose its
      // duration when the user closes the tab from this page.
      if (lastPath && pageEnteredAt) {
        track('page_leave', {
          path: lastPath,
          meta: { duration_ms: Date.now() - pageEnteredAt, reason: 'hidden' },
        });
      }
      flushAnalytics({ beacon: true });
    }
  });

  // 5) When the customer logs in / out, flush so the next batch is
  //    correctly attributed (logged-in events get customer_id).
  onCustomerAuthChange(() => { flushAnalytics(); });
}

// Test-only / opt-out hooks (no UI for these yet, but cheap to expose).
export function _resetAnalyticsForTests() {
  inited = false;
  cachedSessionId = null;
  if (flushTimer) clearInterval(flushTimer);
  try {
    localStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(QUEUE_KEY);
  } catch {}
}
