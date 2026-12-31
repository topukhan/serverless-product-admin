// Vercel Serverless Function: Facebook Conversions API (CAPI) Purchase Proxy (/api/capi)
// Verifies the freshly placed order using its high-entropy tracking token so random
// callers cannot spoof Purchase events, SHA-256 hashes phone server-side, and sends
// event_id matching the client Facebook Pixel for Meta deduplication.

import crypto from 'node:crypto';
import {
  loadIntegrationConfig,
  callServiceRpc,
  readJsonBody,
} from './_supabase-server.js';

export function hashForMeta(value) {
  if (!value) return undefined;
  return crypto.createHash('sha256').update(String(value).trim().toLowerCase()).digest('hex');
}

export function normalizePhoneForMeta(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return null;
  if (digits.startsWith('880')) return digits;
  if (digits.startsWith('0')) return '880' + digits.slice(1);
  return digits;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  try {
    const body = readJsonBody(req, 16 * 1024);
    const orderNumber = String(body.order_number || '').trim();
    const trackingToken = String(body.tracking_token || '').trim();
    const eventId = String(body.event_id || '').trim().slice(0, 80);
    const sourceUrl = String(body.source_url || '').trim().slice(0, 400);

    if (!orderNumber || trackingToken.length < 32) {
      res.status(400).json({ ok: false, skipped: true, reason: 'invalid_order_proof' });
      return;
    }

    const cfg = await loadIntegrationConfig('capi');
    if (!cfg.fb_capi_enabled || !cfg.fb_pixel_id || !cfg.fb_capi_access_token) {
      res.status(200).json({ ok: true, skipped: true, reason: 'capi_disabled' });
      return;
    }

    // Verify order exists & matches tracking_token via service_role RPC.
    const verified = await callServiceRpc('server_verify_order_for_capi', {
      p_order_number: orderNumber,
      p_tracking_token: trackingToken,
    });
    if (!verified) {
      res.status(200).json({ ok: false, skipped: true, reason: 'unverified_order' });
      return;
    }

    const intlPhone = normalizePhoneForMeta(verified.phone_norm);
    const clientIp = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || undefined;
    const ua = String(req.headers['user-agent'] || '').slice(0, 256) || undefined;

    const eventPayload = {
      data: [
        {
          event_name: 'Purchase',
          event_time: Math.floor(Date.now() / 1000),
          event_id: eventId || `ord-${verified.order_number}`,
          action_source: 'website',
          event_source_url: /^https?:\/\//i.test(sourceUrl) ? sourceUrl : undefined,
          user_data: {
            ph: intlPhone ? [hashForMeta(intlPhone)] : undefined,
            client_ip_address: clientIp,
            client_user_agent: ua,
          },
          custom_data: {
            currency: 'BDT',
            value: Number(verified.total_amount) || 0,
            order_id: verified.order_number,
            content_ids: Array.isArray(verified.content_ids) ? verified.content_ids : [],
            content_type: 'product',
          },
        },
      ],
      ...(cfg.fb_capi_test_code ? { test_event_code: cfg.fb_capi_test_code } : {}),
    };

    const metaUrl = `https://graph.facebook.com/v21.0/${encodeURIComponent(cfg.fb_pixel_id)}/events?access_token=${encodeURIComponent(cfg.fb_capi_access_token)}`;
    const metaRes = await fetch(metaUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(eventPayload),
      signal: AbortSignal.timeout(8000),
    });
    const metaData = await metaRes.json().catch(() => null);
    if (!metaRes.ok) {
      res.status(200).json({ ok: false, error: metaData?.error?.message || 'Meta CAPI rejected event' });
      return;
    }

    res.status(200).json({ ok: true, events_received: metaData?.events_received ?? 1 });
  } catch (err) {
    res.status(200).json({ ok: false, error: err.message || 'CAPI error' });
  }
}
