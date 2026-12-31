import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  escapeCsvCell,
  computeCodDue,
  buildCourierCsv,
} from '../../src/integrations/courier-csv.js';
import {
  resolveWhatsAppBase,
  buildWhatsAppOrderUrl,
} from '../../src/integrations/whatsapp.js';
import {
  setDefaultStorefrontLang,
  setLang,
  getLang,
  t,
} from '../../src/services/i18n.js';
import {
  toLocalDatetimeInput,
  fromLocalDatetimeInput,
} from '../../src/lib/datetime.js';
import ogHandler from '../../api/og.js';

describe('Courier CSV exporter (Steadfast / Pathao / Generic)', () => {
  it('neutralizes spreadsheet formula injection prefixes (=, +, -, @)', () => {
    expect(escapeCsvCell('=CMD()')).toBe("'=CMD()");
    expect(escapeCsvCell('+8801712345678')).toBe("'+8801712345678");
    expect(escapeCsvCell('-100')).toBe("'-100");
    expect(escapeCsvCell('@SUM(A1:A2)')).toBe("'@SUM(A1:A2)");
    expect(escapeCsvCell('House 5, Road 2')).toBe('"House 5, Road 2"');
  });

  it('subtracts advance_amount from COD due ONLY when payment_status is verified', () => {
    expect(computeCodDue({ total_amount: 1500, advance_amount: 100, payment_status: 'verified' })).toBe(1400);
    expect(computeCodDue({ total_amount: 1500, advance_amount: 100, payment_status: 'pending_verification' })).toBe(1500);
    expect(computeCodDue({ total_amount: 1500, advance_amount: 100, payment_status: 'rejected' })).toBe(1500);
    expect(computeCodDue({ total_amount: 1500, advance_amount: 2000, payment_status: 'verified' })).toBe(0);
  });

  it('emits UTF-8 BOM and correct headers for Steadfast and Pathao presets', () => {
    const sample = [{
      order_number: 'ORD-2026-0001',
      status: 'approved',
      payment_status: 'verified',
      customer_name: 'Karim',
      customer_phone: '01712345678',
      customer_address: 'Dhanmondi, Dhaka',
      total_amount: 1060,
      advance_amount: 60,
      items: [{ product_name: 'Cotton Panjabi', quantity: 2 }],
      customer_note: 'Call before delivery',
    }];

    const sf = buildCourierCsv(sample, 'steadfast');
    expect(sf.startsWith('\uFEFFInvoice,Name,Address,Phone,Amount,Note')).toBe(true);
    expect(sf).toContain('ORD-2026-0001,Karim,"Dhanmondi, Dhaka",01712345678,1000');

    const pathao = buildCourierCsv(sample, 'pathao');
    expect(pathao.startsWith('\uFEFFMerchantOrderId,RecipientName,RecipientPhone')).toBe(true);
    expect(pathao).toContain('Cotton Panjabi x2');
  });
});

describe('WhatsApp integration', () => {
  it('normalizes local BD phone numbers to international wa.me links', () => {
    expect(resolveWhatsAppBase('01712-345678')).toBe('https://wa.me/8801712345678');
    expect(resolveWhatsAppBase('https://wa.me/8801712345678?text=hi')).toBe('https://wa.me/8801712345678');
    expect(resolveWhatsAppBase('javascript:alert(1)')).toBeNull();
  });

  it('builds prefilled product order URL', () => {
    const url = buildWhatsAppOrderUrl({
      phoneOrUrl: '01712345678',
      productName: 'Blue Panjabi',
      priceFormatted: '৳1,200',
      qty: 2,
      productUrl: 'https://store.example/product/blue-panjabi',
    });
    expect(url).toContain('https://wa.me/8801712345678?text=');
    expect(decodeURIComponent(url)).toContain('Blue Panjabi');
    expect(decodeURIComponent(url)).toContain('Qty: 2');
  });
});

describe('Bangla / English storefront localization', () => {
  beforeEach(() => {
    localStorage.clear();
    setDefaultStorefrontLang('en');
  });

  it('switches cleanly between EN and BN dictionaries', () => {
    expect(getLang()).toBe('en');
    expect(t('placeOrder')).toBe('Place order');

    setLang('bn');
    expect(getLang()).toBe('bn');
    expect(t('placeOrder')).toBe('অর্ডার কনফার্ম করুন');
    expect(t('orderOnWhatsApp')).toContain('হোয়াটসঅ্যাপ');
  });
});

describe('Local datetime input round-trip', () => {
  it('preserves instant across toLocalDatetimeInput and fromLocalDatetimeInput', () => {
    const original = new Date(2026, 5, 15, 14, 30, 0, 0);
    const localStr = toLocalDatetimeInput(original.toISOString());
    expect(localStr).toBe('2026-06-15T14:30');
    const roundTripped = fromLocalDatetimeInput(localStr);
    expect(new Date(roundTripped).getTime()).toBe(original.getTime());
    expect(fromLocalDatetimeInput('')).toBeNull();
  });
});

describe('Migration 034 static security & schema assertions', () => {
  const sql = fs.readFileSync(
    path.resolve('supabase/migrations/20260601000034_merchant_mvp_features.sql'),
    'utf8'
  );

  it('adds slug, is_featured, is_published and enforces is_published in public RLS', () => {
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS slug text');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS is_featured boolean');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS is_published boolean');
    expect(sql).toContain('CREATE UNIQUE INDEX IF NOT EXISTS idx_products_slug');
    expect(sql).toContain('USING (is_published = true OR public.is_admin())');
  });

  it('locks down private helper functions with search_path and REVOKE ALL', () => {
    expect(sql).toContain('REVOKE ALL ON FUNCTION private.slugify(text) FROM PUBLIC, anon, authenticated');
    expect(sql).toContain('REVOKE ALL ON FUNCTION private.ensure_product_slug() FROM PUBLIC, anon, authenticated');
  });

  it('adds storefront_lang, fb_pixel_id, and manual_payment_config to settings', () => {
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS storefront_lang');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS fb_pixel_id');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS manual_payment_config');
  });
});

describe('Vercel /api/og serverless responder', () => {
  const origEnv = { ...process.env };
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    process.env.SUPABASE_URL = 'https://demo.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'anon-test-key';
    process.env.SITE_URL = 'https://shop.example.com';
  });

  afterEach(() => {
    process.env = { ...origEnv };
    globalThis.fetch = origFetch;
  });

  function mockRes() {
    const out = { statusCode: 200, headers: {}, body: '' };
    return {
      out,
      status(code) { out.statusCode = code; return this; },
      setHeader(k, v) { out.headers[k.toLowerCase()] = v; return this; },
      send(body) { out.body = body; return this; },
    };
  }

  it('rejects invalid slugs with 400', async () => {
    const res = mockRes();
    await ogHandler({ query: { slug: '../etc/passwd' }, headers: {} }, res);
    expect(res.out.statusCode).toBe(400);
  });

  it('returns 404 for missing or unpublished products', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [],
    });
    const res = mockRes();
    await ogHandler({ query: { slug: 'secret-draft' }, headers: {} }, res);
    expect(res.out.statusCode).toBe(404);
  });

  it('returns escaped OpenGraph HTML for published products', async () => {
    globalThis.fetch = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [{
          id: '11111111-1111-1111-1111-111111111111',
          slug: 'blue-panjabi',
          name: 'Blue <script>Panjabi</script>',
          description: '<p>Soft <b>cotton</b> panjabi</p>',
          price: 1500,
          discount_price: 1200,
          image_url: 'https://cdn.example.com/panjabi.jpg',
          stock: 10,
          reserved_quantity: 2,
          is_published: true,
        }],
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [{ site_name: 'Dhaka Loom', logo_url: null }],
      });

    const res = mockRes();
    await ogHandler({ query: { slug: 'blue-panjabi' }, headers: {} }, res);
    expect(res.out.statusCode).toBe(200);
    expect(res.out.body).toContain('property="og:type" content="product"');
    expect(res.out.body).toContain('property="product:price:amount" content="1200"');
    expect(res.out.body).toContain('property="product:price:currency" content="BDT"');
    expect(res.out.body).toContain('https://shop.example.com/product/blue-panjabi');
    expect(res.out.body).not.toContain('<script>');
    expect(res.out.body).toContain('&lt;script&gt;');
  });
});
