import { supabase } from './supabase.js';
import { getSession } from './auth.js';

async function adminAuthHeader() {
  const session = await getSession();
  if (!session?.access_token) throw new Error('Admin session required.');
  return { Authorization: `Bearer ${session.access_token}` };
}

/* ---------- Admin Settings RPCs (write-only secrets) ---------- */

export async function getIntegrationSettings() {
  const { data, error } = await supabase.rpc('get_integration_settings');
  if (error) throw error;
  return data;
}

export async function updateIntegrationSettings(payload) {
  const { data, error } = await supabase.rpc('update_integration_settings', { payload });
  if (error) throw error;
  return data;
}

/* ---------- Customer Risk Indicator RPC ---------- */

export async function getCustomerRiskSummary(phones = []) {
  const clean = Array.from(new Set((phones || []).filter(Boolean)));
  if (!clean.length) return {};
  const { data, error } = await supabase.rpc('get_customer_risk_summary', { p_phones: clean });
  if (error) return {};
  return data || {};
}

/* ---------- AI Assistant Proxy (/api/ai) ---------- */

export async function getAiSalesContext(days = 30) {
  const { data, error } = await supabase.rpc('get_ai_sales_context', { p_days: days });
  if (error) throw error;
  return data;
}

export async function requestAiAssistant(action, input = {}) {
  const headers = await adminAuthHeader();
  const res = await fetch('/api/ai', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ action, input }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    throw new Error(data.error || `AI request failed (${res.status})`);
  }
  return data;
}

/* ---------- Direct Courier API Proxy (/api/courier) ---------- */

export async function bookCourierParcel({ provider, orderId, parcel, markShipped = true }) {
  const headers = await adminAuthHeader();
  const res = await fetch('/api/courier', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({
      action: 'book',
      provider,
      order_id: orderId,
      parcel,
      mark_shipped: markShipped,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    throw new Error(data.error || `Courier booking failed (${res.status})`);
  }
  return data;
}

export async function checkCourierStatus({ provider, orderId, consignmentId }) {
  const headers = await adminAuthHeader();
  const res = await fetch('/api/courier', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({
      action: 'status',
      provider,
      order_id: orderId,
      consignment_id: consignmentId,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    throw new Error(data.error || `Courier status check failed (${res.status})`);
  }
  return data;
}

/* ---------- Facebook CAPI Proxy (/api/capi — fire-and-forget) ---------- */

export function fireServerPurchaseCapi({ orderNumber, trackingToken, eventId }) {
  if (!orderNumber || !trackingToken || typeof fetch !== 'function') return;
  fetch('/api/capi', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    keepalive: true,
    body: JSON.stringify({
      order_number: orderNumber,
      tracking_token: trackingToken,
      event_id: eventId,
      source_url: typeof location !== 'undefined' ? location.href : '',
    }),
  }).catch(() => {});
}
