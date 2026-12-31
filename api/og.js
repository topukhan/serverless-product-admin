// Vercel Serverless Function: Dynamic OpenGraph / Social Crawler Responder
// Serves clean server-rendered OpenGraph metadata for Facebook, WhatsApp, Messenger,
// Telegram, Twitter, and LinkedIn crawlers on /product/:slug without requiring full SSR.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,140}$/i;

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function stripHtml(html) {
  return String(html || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function safeHttpsUrl(url) {
  if (!url) return '';
  const trimmed = String(url).trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return '';
}

function resolveCanonicalOrigin(req) {
  const configured = (process.env.SITE_URL || '').trim().replace(/\/+$/, '');
  if (/^https?:\/\//i.test(configured)) return configured;
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  const proto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim();
  if (!host || !/^[a-z0-9.-]+(:\d+)?$/i.test(host)) return 'https://example.com';
  return `${proto === 'http' ? 'http' : 'https'}://${host}`;
}

function effectivePrice(p) {
  const reg = Number(p?.price) || 0;
  const disc = p?.discount_price != null ? Number(p.discount_price) : null;
  if (disc != null && Number.isFinite(disc) && disc >= 0 && disc < reg) return disc;
  return reg;
}

export default async function handler(req, res) {
  const rawSlug = String(req.query?.slug || '').trim();
  const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').replace(/\/+$/, '');
  const supabaseAnonKey = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();

  if (!rawSlug || (!UUID_RE.test(rawSlug) && !SLUG_RE.test(rawSlug))) {
    res.status(400).setHeader('Content-Type', 'text/html; charset=utf-8').send('<!doctype html><title>Invalid product</title>');
    return;
  }

  const origin = resolveCanonicalOrigin(req);

  if (!supabaseUrl || !supabaseAnonKey) {
    res.status(503).setHeader('Content-Type', 'text/html; charset=utf-8').send('<!doctype html><title>Store unavailable</title>');
    return;
  }

  const headers = {
    apikey: supabaseAnonKey,
    Authorization: `Bearer ${supabaseAnonKey}`,
    Accept: 'application/json',
  };

  try {
    const filterCol = UUID_RE.test(rawSlug) ? 'id' : 'slug';
    const productUrl = `${supabaseUrl}/rest/v1/products?select=id,slug,name,description,price,discount_price,image_url,stock,reserved_quantity,is_published&${filterCol}=eq.${encodeURIComponent(rawSlug)}&is_published=eq.true&limit=1`;
    const settingsUrl = `${supabaseUrl}/rest/v1/settings?select=site_name,logo_url&id=eq.1&limit=1`;

    const [prodRes, setRes] = await Promise.all([
      fetch(productUrl, { headers, signal: AbortSignal.timeout(4000) }),
      fetch(settingsUrl, { headers, signal: AbortSignal.timeout(4000) }),
    ]);

    const products = prodRes.ok ? await prodRes.json() : [];
    const settingsRows = setRes.ok ? await setRes.json() : [];
    const product = Array.isArray(products) ? products[0] : null;
    const siteName = settingsRows?.[0]?.site_name || 'Online Store';

    if (!product || product.is_published === false) {
      res.status(404)
        .setHeader('Content-Type', 'text/html; charset=utf-8')
        .setHeader('Cache-Control', 'public, s-maxage=60')
        .send(`<!doctype html><html><head><meta charset="utf-8"><title>Product not found | ${escapeHtml(siteName)}</title></head><body></body></html>`);
      return;
    }

    const price = effectivePrice(product);
    const available = Math.max(0, (Number(product.stock) || 0) - (Number(product.reserved_quantity) || 0));
    const availability = available > 0 ? 'in stock' : 'out of stock';
    const plainDesc = stripHtml(product.description).slice(0, 160)
      || `Order ${product.name} for ৳${price.toLocaleString('en-US')} from ${siteName}.`;
    const image = safeHttpsUrl(product.image_url) || safeHttpsUrl(settingsRows?.[0]?.logo_url);
    const canonicalSlug = product.slug || product.id;
    const canonicalUrl = `${origin}/product/${encodeURIComponent(canonicalSlug)}`;
    const title = `${product.name} — ৳${price.toLocaleString('en-US')} | ${siteName}`;

    const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(plainDesc)}" />
  <link rel="canonical" href="${escapeHtml(canonicalUrl)}" />
  <meta property="og:type" content="product" />
  <meta property="og:site_name" content="${escapeHtml(siteName)}" />
  <meta property="og:title" content="${escapeHtml(product.name)}" />
  <meta property="og:description" content="${escapeHtml(plainDesc)}" />
  <meta property="og:url" content="${escapeHtml(canonicalUrl)}" />
  ${image ? `<meta property="og:image" content="${escapeHtml(image)}" />` : ''}
  <meta property="product:price:amount" content="${escapeHtml(String(price))}" />
  <meta property="product:price:currency" content="BDT" />
  <meta property="product:availability" content="${escapeHtml(availability)}" />
  <meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}" />
  <meta name="twitter:title" content="${escapeHtml(product.name)}" />
  <meta name="twitter:description" content="${escapeHtml(plainDesc)}" />
  ${image ? `<meta name="twitter:image" content="${escapeHtml(image)}" />` : ''}
</head>
<body>
  <h1>${escapeHtml(product.name)}</h1>
  <p>${escapeHtml(plainDesc)}</p>
  <p>Price: ৳${escapeHtml(price.toLocaleString('en-US'))}</p>
  <a href="${escapeHtml(canonicalUrl)}">View product</a>
</body>
</html>`;

    res
      .status(200)
      .setHeader('Content-Type', 'text/html; charset=utf-8')
      .setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600')
      .send(html);
  } catch {
    res
      .status(502)
      .setHeader('Content-Type', 'text/html; charset=utf-8')
      .setHeader('Cache-Control', 'no-store')
      .send('<!doctype html><title>Temporarily unavailable</title>');
  }
}
