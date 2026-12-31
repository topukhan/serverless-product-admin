// Vercel Serverless Function: Direct Courier API Proxy (/api/courier)
// Supports Steadfast Courier and Pathao Courier parcel booking & live status checks.
// Admin-only (JWT verified via Supabase Auth + is_admin()).

import {
  verifyAdminRequest,
  callAdminRpc,
  loadIntegrationConfig,
  readJsonBody,
} from './_supabase-server.js';

function cleanBdPhone(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 13 && digits.startsWith('880')) return '0' + digits.slice(3);
  return digits;
}

async function bookSteadfast(cfg, parcel) {
  if (!cfg.steadfast_enabled || !cfg.steadfast_api_key || !cfg.steadfast_secret_key) {
    throw Object.assign(
      new Error('Steadfast API is not enabled or missing API Key / Secret Key. Configure it in Admin → Integrations.'),
      { statusCode: 400 }
    );
  }
  const res = await fetch('https://portal.packzy.com/api/v1/create_order', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Api-Key': cfg.steadfast_api_key,
      'Secret-Key': cfg.steadfast_secret_key,
    },
    body: JSON.stringify({
      invoice: String(parcel.order_number || '').slice(0, 50),
      recipient_name: String(parcel.recipient_name || '').slice(0, 100),
      recipient_phone: cleanBdPhone(parcel.recipient_phone),
      recipient_address: String(parcel.recipient_address || '').slice(0, 250),
      cod_amount: Math.max(0, Math.round(Number(parcel.cod_amount) || 0)),
      note: String(parcel.note || '').slice(0, 250),
    }),
    signal: AbortSignal.timeout(12000),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || (data?.status && Number(data.status) !== 200)) {
    throw Object.assign(new Error(data?.message || `Steadfast booking failed (${res.status})`), { statusCode: 502 });
  }
  const c = data?.consignment || data || {};
  return {
    provider: 'steadfast',
    consignment_id: String(c.consignment_id || ''),
    tracking_id: String(c.tracking_code || c.consignment_id || ''),
    courier_status: String(c.status || 'in_review'),
  };
}

async function statusSteadfast(cfg, consignmentId) {
  if (!cfg.steadfast_api_key || !cfg.steadfast_secret_key) {
    throw Object.assign(new Error('Steadfast API keys not configured.'), { statusCode: 400 });
  }
  const res = await fetch(`https://portal.packzy.com/api/v1/status_by_cid/${encodeURIComponent(consignmentId)}`, {
    headers: {
      'Api-Key': cfg.steadfast_api_key,
      'Secret-Key': cfg.steadfast_secret_key,
    },
    signal: AbortSignal.timeout(10000),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw Object.assign(new Error(data?.message || `Steadfast status failed (${res.status})`), { statusCode: 502 });
  }
  return {
    provider: 'steadfast',
    consignment_id: String(consignmentId),
    courier_status: String(data?.delivery_status || data?.status || 'unknown'),
  };
}

async function getPathaoToken(cfg) {
  const baseUrl = cfg.pathao_sandbox
    ? 'https://courier-api-sandbox.pathao.com'
    : 'https://api-hermes.pathao.com';
  const res = await fetch(`${baseUrl}/aladdin/api/v1/issue-token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      client_id: cfg.pathao_client_id,
      client_secret: cfg.pathao_client_secret,
      username: cfg.pathao_username,
      password: cfg.pathao_password,
      grant_type: 'password',
    }),
    signal: AbortSignal.timeout(10000),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.access_token) {
    throw Object.assign(new Error(data?.message || 'Pathao authentication failed. Check credentials in Admin → Integrations.'), { statusCode: 502 });
  }
  return { baseUrl, token: data.access_token };
}

async function bookPathao(cfg, parcel) {
  if (!cfg.pathao_enabled || !cfg.pathao_client_id || !cfg.pathao_client_secret || !cfg.pathao_username || !cfg.pathao_password || !cfg.pathao_store_id) {
    throw Object.assign(
      new Error('Pathao API is not enabled or missing credentials / Store ID. Configure it in Admin → Integrations.'),
      { statusCode: 400 }
    );
  }
  const { baseUrl, token } = await getPathaoToken(cfg);
  const res = await fetch(`${baseUrl}/aladdin/api/v1/orders`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      store_id: Number(cfg.pathao_store_id) || cfg.pathao_store_id,
      merchant_order_id: String(parcel.order_number || '').slice(0, 50),
      recipient_name: String(parcel.recipient_name || '').slice(0, 100),
      recipient_phone: cleanBdPhone(parcel.recipient_phone),
      recipient_address: String(parcel.recipient_address || '').slice(0, 220),
      delivery_type: 48, // Normal Delivery
      item_type: 2,      // Parcel
      item_quantity: Math.max(1, Number(parcel.item_quantity) || 1),
      item_weight: Number(parcel.item_weight) || 0.5,
      amount_to_collect: Math.max(0, Math.round(Number(parcel.cod_amount) || 0)),
      item_description: String(parcel.item_description || 'Order items').slice(0, 250),
      special_instruction: String(parcel.note || '').slice(0, 250),
    }),
    signal: AbortSignal.timeout(12000),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw Object.assign(new Error(data?.message || `Pathao booking failed (${res.status})`), { statusCode: 502 });
  }
  const d = data?.data || data || {};
  const cid = String(d.consignment_id || '');
  return {
    provider: 'pathao',
    consignment_id: cid,
    tracking_id: cid,
    courier_status: String(d.order_status || 'Pending'),
  };
}

async function statusPathao(cfg, consignmentId) {
  if (!cfg.pathao_client_id || !cfg.pathao_client_secret) {
    throw Object.assign(new Error('Pathao credentials not configured.'), { statusCode: 400 });
  }
  const { baseUrl, token } = await getPathaoToken(cfg);
  const res = await fetch(`${baseUrl}/aladdin/api/v1/orders/${encodeURIComponent(consignmentId)}/info`, {
    headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(10000),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw Object.assign(new Error(data?.message || `Pathao status failed (${res.status})`), { statusCode: 502 });
  }
  return {
    provider: 'pathao',
    consignment_id: String(consignmentId),
    courier_status: String(data?.data?.order_status || 'unknown'),
  };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  try {
    const { jwt } = await verifyAdminRequest(req);
    const body = readJsonBody(req, 32 * 1024);
    const provider = String(body.provider || '').toLowerCase();
    const action = String(body.action || 'book').toLowerCase();
    const orderId = String(body.order_id || '').trim();

    if (!['steadfast', 'pathao'].includes(provider)) {
      res.status(400).json({ error: 'Unsupported courier provider.' });
      return;
    }

    const cfg = await loadIntegrationConfig('courier');

    if (action === 'book') {
      if (!orderId) {
        res.status(400).json({ error: 'order_id is required.' });
        return;
      }
      const result = provider === 'steadfast'
        ? await bookSteadfast(cfg, body.parcel || {})
        : await bookPathao(cfg, body.parcel || {});

      // Persist consignment + tracking ID atomically via admin RPC.
      await callAdminRpc(jwt, 'record_courier_booking', {
        p_order_id: orderId,
        p_provider: result.provider,
        p_consignment_id: result.consignment_id,
        p_tracking_id: result.tracking_id,
        p_courier_status: result.courier_status,
        p_mark_shipped: body.mark_shipped !== false,
      });

      res.status(200).json({ ok: true, ...result });
      return;
    }

    if (action === 'status') {
      const cid = String(body.consignment_id || '').trim();
      if (!cid) {
        res.status(400).json({ error: 'consignment_id is required.' });
        return;
      }
      const result = provider === 'steadfast'
        ? await statusSteadfast(cfg, cid)
        : await statusPathao(cfg, cid);

      if (orderId) {
        await callAdminRpc(jwt, 'record_courier_booking', {
          p_order_id: orderId,
          p_provider: result.provider,
          p_consignment_id: result.consignment_id,
          p_tracking_id: null,
          p_courier_status: result.courier_status,
          p_mark_shipped: false,
        }).catch(() => {});
      }

      res.status(200).json({ ok: true, ...result });
      return;
    }

    res.status(400).json({ error: 'Unsupported courier action.' });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message || 'Courier request failed.' });
  }
}
