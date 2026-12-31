import { getBranding } from '../services/branding.js';
import { getCatalog, readCachedCatalogFallback } from '../services/products.js';
import { getBannerSlides } from '../services/banners.js';
import { ProductCard } from '../components/product-card.js';
import { BannerCarousel } from '../components/banner-carousel.js';
import { mountNotices } from '../components/notice.js';
import { t, getLang } from '../services/i18n.js';
import { userFriendlyError } from '../lib/error-service.js';
import { buildWhatsAppSupportUrl } from '../integrations/whatsapp.js';
import { escapeHtml } from '../lib/dom.js';

export async function HomePage() {
  const b = getBranding();
  const root = document.createElement('div');
  const cleanups = [];

  const noticeSlot = document.createElement('div');
  root.appendChild(noticeSlot);
  mountNotices(noticeSlot, 'home_below_nav').then((ids) => {
    if (ids.length) noticeSlot.className = 'container-x mt-6 space-y-3';
  });

  mountNotices(document.body, 'home_modal');

  let slides = [];
  try { slides = await getBannerSlides(); } catch {}

  const carousel = BannerCarousel(slides);
  if (carousel) {
    root.appendChild(carousel);
    if (typeof carousel._unmount === 'function') cleanups.push(carousel._unmount);
  } else {
    root.appendChild(Hero(b));
  }

  root.appendChild(await Featured(b));
  root.appendChild(TrustHighlights(b));

  root._unmount = () => cleanups.forEach((fn) => { try { fn(); } catch {} });
  return root;
}

function Hero(b) {
  const el = document.createElement('section');
  el.className = 'container-x section';
  const lang = getLang();
  const subtitle = lang === 'bn'
    ? 'মানসম্মত পণ্য, দ্রুত হোম ডেলিভারি এবং ঝামেলামুক্ত ক্যাশ অন ডেলিভারি অর্ডার।'
    : 'Quality products delivered to your doorstep with fast Cash on Delivery across Bangladesh.';

  el.innerHTML = `
    <div class="max-w-2xl">
      <h1 class="text-4xl sm:text-5xl font-bold tracking-tight leading-[1.1]">
        ${escapeHtml(b.site_name)}
      </h1>
      <p class="mt-4 text-lg muted max-w-xl leading-relaxed">${escapeHtml(subtitle)}</p>
      <div class="mt-7 flex flex-wrap gap-3">
        <a href="/products" class="btn btn-primary">
          ${escapeHtml(t('browseAll'))} <span aria-hidden="true">→</span>
        </a>
        <a href="/track-order" class="btn btn-ghost">${escapeHtml(t('trackOrder'))}</a>
      </div>
    </div>
  `;
  return el;
}

async function Featured(brand) {
  const wrap = document.createElement('section');
  wrap.className = 'container-x pb-4 pt-10';
  wrap.innerHTML = `
    <div class="flex items-end justify-between gap-4 mb-6">
      <div>
        <h2 class="text-2xl font-bold tracking-tight">${escapeHtml(t('featuredProducts'))}</h2>
      </div>
      <a href="/products" class="text-sm font-medium hover:underline" style="color: var(--color-primary)">
        ${escapeHtml(t('viewAll'))} →
      </a>
    </div>
    <div data-notice class="hidden mb-4"></div>
    <div data-grid class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4"></div>
  `;

  const grid = wrap.querySelector('[data-grid]');
  const notice = wrap.querySelector('[data-notice]');

  async function loadProducts() {
    let catalog = null;
    let loadErr = null;
    try {
      catalog = await getCatalog();
    } catch (e) {
      loadErr = e;
      catalog = readCachedCatalogFallback();
    }

    if (catalog && Array.isArray(catalog.products)) {
      if (loadErr) {
        notice.className = 'mb-4 p-3 rounded-lg text-xs flex items-center justify-between gap-3';
        notice.style.cssText = 'background:var(--color-surface);border:1px solid var(--color-border)';
        notice.innerHTML = `
          <span class="muted">Showing saved catalog while reconnecting…</span>
          <button type="button" data-retry class="underline font-medium" style="color:var(--color-primary)">${escapeHtml(t('tryAgain'))}</button>
        `;
        notice.querySelector('[data-retry]').addEventListener('click', loadProducts);
      } else {
        notice.className = 'hidden';
      }

      const { products, reviewStats } = catalog;
      const featured = products.filter((p) => p.is_featured === true);
      const top = (featured.length > 0 ? featured : products).slice(0, 8);
      if (top.length === 0) {
        grid.className = '';
        grid.innerHTML = `
          <div class="text-center py-12 rounded-lg muted"
               style="border:1px dashed var(--color-border); background: var(--color-surface)">
            No products have been added yet.
          </div>`;
        return;
      }
      grid.className = 'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4';
      grid.replaceChildren(...top.map((p) => ProductCard(p, { stats: reviewStats.get(p.id) })));
      return;
    }

    // Friendly customer-facing outage fallback (NEVER raw TypeError/SQL text).
    const friendly = userFriendlyError(loadErr, { context: 'home-featured', lang: getLang() });
    const waUrl = buildWhatsAppSupportUrl(brand.top_bar_button_url || brand.top_bar_phone);
    grid.className = '';
    grid.innerHTML = `
      <div class="card p-8 text-center max-w-lg mx-auto">
        <p class="font-semibold text-base">${escapeHtml(t('loadCatalogError'))}</p>
        <p class="text-sm muted mt-1">${escapeHtml(friendly)}</p>
        <div class="mt-5 flex flex-wrap gap-2 justify-center">
          <button type="button" data-retry class="btn btn-primary">${escapeHtml(t('tryAgain'))}</button>
          ${waUrl ? `<a href="${escapeHtml(waUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-ghost">${escapeHtml(t('contactToOrder'))}</a>` : ''}
        </div>
      </div>`;
    grid.querySelector('[data-retry]').addEventListener('click', loadProducts);
  }

  await loadProducts();
  return wrap;
}

function TrustHighlights(b) {
  const el = document.createElement('section');
  el.className = 'container-x section';
  const lang = getLang();
  const inside = b.delivery_charge_inside_dhaka ?? 60;
  const outside = b.delivery_charge_outside_dhaka ?? 130;

  const cards = lang === 'bn'
    ? [
        ['ক্যাশ অন ডেলিভারি', 'পণ্য হাতে পেয়ে যাচাই করে মূল্য পরিশোধের সুবিধা।'],
        ['সারা দেশে দ্রুত ডেলিভারি', `ঢাকার ভিতরে ৳${inside} এবং ঢাকার বাইরে ৳${outside} ডেলিভারি চার্জ।`],
        ['সহজ কাস্টমার সাপোর্ট', 'যেকোনো প্রশ্ন বা অর্ডার আপডেটের জন্য সরাসরি আমাদের সাথে যোগাযোগ করুন।'],
      ]
    : [
        ['Cash on Delivery', 'Order with confidence and pay only when your parcel arrives at your doorstep.'],
        ['Nationwide Delivery', `Fast delivery across Bangladesh — ৳${inside} inside Dhaka, ৳${outside} outside Dhaka.`],
        ['Direct Support', 'Questions before ordering? Reach our team directly via phone or WhatsApp.'],
      ];

  el.innerHTML = `
    <div class="grid gap-4 sm:grid-cols-3">
      ${cards.map(([title, body]) => `
        <div class="card p-6">
          <div class="w-1.5 h-6 rounded-full" style="background: var(--color-primary)"></div>
          <h3 class="mt-4 font-semibold">${escapeHtml(title)}</h3>
          <p class="mt-1 text-sm muted leading-relaxed">${escapeHtml(body)}</p>
        </div>
      `).join('')}
    </div>
  `;
  return el;
}
