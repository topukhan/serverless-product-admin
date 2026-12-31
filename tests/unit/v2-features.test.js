import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { addToCart, getCart, setQty, removeFromCart, clearCart } from '../../src/services/cart.js';
import { availableVariantStock, effectiveVariantPrice } from '../../src/services/variants.js';
import aiHandler from '../../api/ai.js';
import courierHandler from '../../api/courier.js';
import capiHandler, { hashForMeta, normalizePhoneForMeta } from '../../api/capi.js';

function mockRes() {
  const out = { statusCode: 200, body: null };
  return {
    out,
    status(code) { out.statusCode = code; return this; },
    json(data) { out.body = data; return this; },
    send(data) { out.body = data; return this; },
  };
}

describe('v2 Product Variants & Variant-Aware Cart', () => {
  beforeEach(() => {
    localStorage.clear();
    clearCart();
  });

  it('tracks separate lines per (productId, variantId) while remaining backward-compatible', () => {
    addToCart('prod-1', 1, { variantId: 'var-s', variantLabel: 'Small / Black' });
    addToCart('prod-1', 2, { variantId: 'var-l', variantLabel: 'Large / Black' });
    addToCart('prod-1', 1, { variantId: 'var-s', variantLabel: 'Small / Black' });
    addToCart('prod-2', 1); // Simple product (no variant)

    const items = getCart();
    expect(items).toHaveLength(3);
    expect(items.find((i) => i.variantId === 'var-s').qty).toBe(2);
    expect(items.find((i) => i.variantId === 'var-l').qty).toBe(2);
    expect(items.find((i) => i.productId === 'prod-2').variantId).toBeNull();

    setQty('prod-1', 5, 'var-s');
    expect(getCart().find((i) => i.variantId === 'var-s').qty).toBe(5);

    removeFromCart('prod-1', 'var-l');
    expect(getCart()).toHaveLength(2);
  });

  it('computes available variant stock and variant effective price with parent fallback', () => {
    const parent = { price: 1000, discount_price: 850 };
    expect(availableVariantStock({ stock: 10, reserved_quantity: 3 })).toBe(7);
    expect(effectiveVariantPrice(parent, null)).toBe(850);
    expect(effectiveVariantPrice(parent, { price: null, discount_price: null })).toBe(850);
    expect(effectiveVariantPrice(parent, { price: 1200, discount_price: null })).toBe(1200);
    expect(effectiveVariantPrice(parent, { price: 1200, discount_price: 990 })).toBe(990);
  });
});

describe('v2 Vercel Serverless Proxies (/api/ai, /api/courier, /api/capi)', () => {
  const origEnv = { ...process.env };
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    process.env.SUPABASE_URL = 'https://demo.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'anon-key';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-key';
  });

  afterEach(() => {
    process.env = { ...origEnv };
    globalThis.fetch = origFetch;
  });

  it('/api/ai rejects unauthenticated requests with 401', async () => {
    const res = mockRes();
    await aiHandler({ method: 'POST', headers: {}, body: { action: 'product_description' } }, res);
    expect(res.out.statusCode).toBe(401);
  });

  it('/api/ai routes to Gemini (default) for authenticated admin and enforces quota', async () => {
    globalThis.fetch = vi.fn()
      // verifyAdminRequest: /auth/v1/user & /rest/v1/rpc/is_admin
      .mockResolvedValueOnce({ ok: true, json: async () => ({ id: 'admin-1' }) })
      .mockResolvedValueOnce({ ok: true, json: async () => true })
      // loadIntegrationConfig('ai')
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          ai_enabled: true,
          ai_provider: 'gemini',
          ai_model: 'gemini-2.5-flash',
          ai_daily_limit: 50,
          gemini_api_key: 'AIza-test-key',
        }),
      })
      // server_consume_ai_quota
      .mockResolvedValueOnce({ ok: true, json: async () => ({ allowed: true, used: 1, limit: 50 }) })
      // Gemini generateContent
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: '<p>দারুণ কটন পাঞ্জাবি!</p>' }] } }],
        }),
      });

    const res = mockRes();
    await aiHandler({
      method: 'POST',
      headers: { authorization: 'Bearer ' + 'a'.repeat(40) },
      body: { action: 'product_description', input: { name: 'Cotton Panjabi', price: 1200, lang: 'bn' } },
    }, res);

    expect(res.out.statusCode).toBe(200);
    expect(res.out.body.provider).toBe('gemini');
    expect(res.out.body.text).toContain('দারুণ কটন পাঞ্জাবি!');
  });

  it('/api/courier books Steadfast parcel and persists tracking via record_courier_booking', async () => {
    globalThis.fetch = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ id: 'admin-1' }) })
      .mockResolvedValueOnce({ ok: true, json: async () => true })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          steadfast_enabled: true,
          steadfast_api_key: 'sf-key',
          steadfast_secret_key: 'sf-secret',
        }),
      })
      // Steadfast create_order
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          status: 200,
          consignment: { consignment_id: 987654, tracking_code: 'SF-987654', status: 'in_review' },
        }),
      })
      // record_courier_booking RPC
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true }) });

    const res = mockRes();
    await courierHandler({
      method: 'POST',
      headers: { authorization: 'Bearer ' + 'b'.repeat(40) },
      body: {
        action: 'book',
        provider: 'steadfast',
        order_id: 'ord-uuid-1',
        parcel: {
          order_number: 'ORD-000101',
          recipient_name: 'Karim',
          recipient_phone: '01712345678',
          recipient_address: 'Dhanmondi, Dhaka',
          cod_amount: 1200,
        },
      },
    }, res);

    expect(res.out.statusCode).toBe(200);
    expect(res.out.body.tracking_id).toBe('SF-987654');
    expect(res.out.body.consignment_id).toBe('987654');
  });

  it('/api/capi hashes BD phone with SHA-256 and forwards deduplicated Purchase event', async () => {
    expect(normalizePhoneForMeta('01712-345678')).toBe('8801712345678');
    expect(hashForMeta('8801712345678')).toMatch(/^[0-9a-f]{64}$/);

    globalThis.fetch = vi.fn()
      // loadIntegrationConfig('capi')
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          fb_capi_enabled: true,
          fb_pixel_id: '123456789012345',
          fb_capi_access_token: 'EAA-test-token',
        }),
      })
      // server_verify_order_for_capi
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          order_number: 'ORD-000101',
          total_amount: 1200,
          phone_norm: '01712345678',
          content_ids: ['prod-1'],
        }),
      })
      // Meta Graph API
      .mockResolvedValueOnce({ ok: true, json: async () => ({ events_received: 1 }) });

    const res = mockRes();
    await capiHandler({
      method: 'POST',
      headers: { 'user-agent': 'TestBrowser/1.0' },
      body: {
        order_number: 'ORD-000101',
        tracking_token: 't'.repeat(64),
        event_id: 'ord-ORD-000101',
        source_url: 'https://shop.example/checkout',
      },
    }, res);

    expect(res.out.statusCode).toBe(200);
    expect(res.out.body.ok).toBe(true);
    expect(res.out.body.events_received).toBe(1);
  });
});

describe('v2 Migrations 035 & 036 Static Security & Grammar Assertions', () => {
  const m35 = fs.readFileSync(path.resolve('supabase/migrations/20260601000035_v2_variants_and_risk.sql'), 'utf8');
  const m36 = fs.readFileSync(path.resolve('supabase/migrations/20260601000036_v2_integrations_courier_ai_capi.sql'), 'utf8');

  it('contains zero invalid pg_catalog SQL keyword prefixes or LEFT JOIN FOR UPDATE clauses', () => {
    for (const sql of [m35, m36]) {
      expect(sql).not.toMatch(/pg_catalog\.(nullif|greatest|least|coalesce|substring|position|trim|extract)\s*\(/i);
      expect(sql).not.toMatch(/left\s+join[\s\S]{0,120}for\s+update\s+of/i);
    }
  });

  it('locks down private.integration_secrets and restricts server_* RPCs strictly to service_role', () => {
    expect(m36).toMatch(/revoke all on table private\.integration_secrets from public, anon, authenticated/i);
    expect(m36).toMatch(/revoke all on function public\.server_get_integration_config\(text\) from public, anon, authenticated/i);
    expect(m36).toMatch(/grant execute on function public\.server_get_integration_config\(text\) to service_role/i);
    expect(m36).toMatch(/revoke all on function public\.server_consume_ai_quota\(uuid, text, text, text\) from public, anon, authenticated/i);
    expect(m36).toMatch(/grant execute on function public\.server_consume_ai_quota\(uuid, text, text, text\) to service_role/i);
    expect(m36).toMatch(/revoke all on function public\.server_verify_order_for_capi\(text, text\) from public, anon, authenticated/i);
    expect(m36).toMatch(/grant execute on function public\.server_verify_order_for_capi\(text, text\) to service_role/i);
  });
});
