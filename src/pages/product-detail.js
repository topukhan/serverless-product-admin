import { getProduct, formatPrice, effectivePrice, availableStock, productHref } from '../services/products.js';
import { getProductVariants, availableVariantStock, effectiveVariantPrice } from '../services/variants.js';
import { fireServerPurchaseCapi } from '../services/integrations.js';
import { getReviews, reviewStats } from '../services/reviews.js';
import { getQuestions } from '../services/questions.js';
import { addToCart } from '../services/cart.js';
import { placeOrder } from '../services/orders.js';
import { isWishlisted, toggleWishlist } from '../services/wishlist.js';
import { getFlag, getBranding } from '../services/branding.js';
import { getSiteContent } from '../services/site-content.js';
import { track, flushAnalytics } from '../services/analytics.js';
import { trackPixel } from '../integrations/pixel.js';
import { buildWhatsAppOrderUrl } from '../integrations/whatsapp.js';
import { t, getLang } from '../services/i18n.js';
import { navigate } from '../services/router.js';
import { StarsDisplay } from '../components/stars.js';
import { Gallery } from '../components/gallery.js';
import { ReviewForm, ReviewItem } from '../components/review-form.js';
import { QuestionForm, QuestionItem } from '../components/question-form.js';
import { mountNotices } from '../components/notice.js';
import { showToast } from '../components/toast.js';
import { sanitizeHtml } from '../lib/sanitize.js';
import { escapeHtml } from '../lib/dom.js';
import { isValidBdPhone, normaliseBdPhone } from '../lib/bd-phone.js';
import { pushRecentOrder } from '../lib/recent-orders.js';
import { userFriendlyError } from '../lib/error-service.js';

export async function ProductDetailPage({ id }) {
  const root = document.createElement('div');
  root.className = 'container-x py-10';
  const brand = getBranding();

  let product;
  try {
    product = await getProduct(id);
  } catch (e) {
    root.innerHTML = errorState(userFriendlyError(e, { context: 'pdp', lang: getLang() }));
    return root;
  }

  document.title = `${product.name} | ${brand.site_name || 'Store'}`;
  const salePrice = effectivePrice(product);
  trackPixel('ViewContent', {
    content_ids: [product.id],
    content_name: product.name,
    value: salePrice,
    currency: 'BDT',
  });

  const [reviews, questions, siteContent, variants] = await Promise.all([
    getReviews(product.id).catch(() => []),
    getQuestions(product.id).catch(() => []),
    getSiteContent().catch(() => ({})),
    getProductVariants(product.id).catch(() => []),
  ]);

  const noticeSlot = document.createElement('div');
  root.appendChild(noticeSlot);
  mountNotices(noticeSlot, 'product_detail').then((ids) => {
    if (ids.length) noticeSlot.className = 'mb-6 space-y-3';
  });

  const waSource = brand.top_bar_button_url || brand.top_bar_phone || siteContent?.contact_external_url || siteContent?.contact_phone || '';
  root.appendChild(Hero(product, reviews, brand, waSource, variants));
  if (product.description) root.appendChild(DescriptionSection(product));
  root.appendChild(ReviewsSection(product, reviews));
  root.appendChild(QASection(product, questions));
  return root;
}

function Hero(p, reviews, brand, waSource, variants = []) {
  const stats = reviewStats(reviews);
  const hasVariants = Array.isArray(variants) && variants.length > 0;
  let selectedVariant = hasVariants
    ? (variants.find((v) => availableVariantStock(v) > 0) || variants[0])
    : null;

  const getCurAvail = () => (selectedVariant ? availableVariantStock(selectedVariant) : availableStock(p));
  const getCurPrice = () => (selectedVariant ? effectiveVariantPrice(p, selectedVariant) : effectivePrice(p));
  const getCurReg   = () => (selectedVariant && selectedVariant.price != null ? Number(selectedVariant.price) : Number(p.price) || 0);

  const avail = getCurAvail();
  const salePrice = getCurPrice();
  const reg = getCurReg();
  const hasDisc = salePrice < reg && reg > 0;
  const pct = hasDisc ? Math.ceil(((reg - salePrice) / reg) * 100) : 0;

  const sec = document.createElement('section');
  sec.className = 'grid lg:grid-cols-2 gap-8 lg:gap-14 items-start';
  const gallerySlot = document.createElement('div');
  gallerySlot.appendChild(Gallery(p));
  sec.appendChild(gallerySlot);

  const right = document.createElement('div');
  right.className = 'lg:pt-2';

  const showStock = getFlag('show_stock');
  function buildStockMarkup(av) {
    if (av <= 0) {
      return `<span class="inline-flex items-center gap-1.5 text-sm font-medium" style="color:#ef4444"><span class="w-2 h-2 rounded-full" style="background:#ef4444"></span> ${escapeHtml(t('outOfStock'))}</span>`;
    }
    if (showStock && av < 5) {
      return `<span class="inline-flex items-center gap-1.5 text-sm font-medium" style="color:#f59e0b"><span class="w-2 h-2 rounded-full" style="background:#f59e0b"></span> Only ${av} left</span>`;
    }
    return `<span class="inline-flex items-center gap-1.5 text-sm font-medium" style="color:#22c55e"><span class="w-2 h-2 rounded-full" style="background:#22c55e"></span> ${showStock ? `${av} ${escapeHtml(t('inStock'))}` : escapeHtml(t('inStock'))}</span>`;
  }
  const stockLabel = buildStockMarkup(avail);

  const showSold = getFlag('show_sold');
  const soldLine = (showSold && Number(p.sold_count) > 0)
    ? `<span class="inline-flex items-center gap-1.5 text-sm muted"><span class="w-2 h-2 rounded-full" style="background: var(--color-muted); opacity: 0.6"></span>${new Intl.NumberFormat('en-US').format(p.sold_count)} ${escapeHtml(t('sold'))}</span>`
    : '';

  const productUrl = `${location.origin}${productHref(p)}`;
  const waUrl = buildWhatsAppOrderUrl({
    phoneOrUrl: waSource,
    productName: p.name,
    priceFormatted: formatPrice(salePrice),
    qty: 1,
    productUrl,
  });

  const insideFee = Number(brand.delivery_charge_inside_dhaka || 60);
  const outsideFee = Number(brand.delivery_charge_outside_dhaka || 130);
  const insideLabel = brand.delivery_label_inside_dhaka || t('insideDhaka');
  const outsideLabel = brand.delivery_label_outside_dhaka || t('outsideDhaka');

  right.innerHTML = `
    <div class="flex items-center justify-between gap-2">
      <a href="/products" class="text-sm muted hover:text-[color:var(--color-text)] inline-flex items-center gap-1">
        <span aria-hidden="true">←</span> ${escapeHtml(t('allProducts'))}
      </a>
      <div class="flex items-center gap-1">
        <button type="button" data-pdp-wishlist aria-label="Save to wishlist" class="btn-icon" title="${escapeHtml(t('wishlist'))}">
          <svg data-heart width="18" height="18" viewBox="0 0 24 24" fill="${isWishlisted(p.id) ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>
          </svg>
        </button>
        <button type="button" data-share class="btn-icon" title="${escapeHtml(t('shareProduct'))}" aria-label="${escapeHtml(t('shareProduct'))}">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/>
            <line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/>
          </svg>
        </button>
      </div>
    </div>

    <h1 class="mt-3 text-3xl sm:text-4xl font-bold tracking-tight">${escapeHtml(p.name)}</h1>

    <div class="mt-3 flex items-center gap-3 flex-wrap">
      <div data-stars></div>
      <span class="text-sm muted">
        ${stats.count > 0 ? `${stats.average} · ${stats.count} review${stats.count === 1 ? '' : 's'}` : 'No reviews yet'}
      </span>
    </div>

    <div data-price-row class="mt-5 flex flex-wrap items-baseline gap-3">
      <span class="text-3xl font-semibold tracking-tight" style="color:var(--color-primary)">
        ${formatPrice(salePrice)}
      </span>
      ${hasDisc ? `
        <span class="text-lg muted line-through">${formatPrice(reg)}</span>
        <span class="text-[12px] font-semibold px-2.5 py-0.5 rounded-full"
              style="background:var(--color-primary); color:var(--color-primary-fg, #fff)">-${pct}%</span>
      ` : ''}
    </div>

    <div class="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
      <span data-stock-slot>${stockLabel}</span>${soldLine}
    </div>

    ${hasVariants ? `
      <div class="mt-5">
        <div class="text-xs font-semibold uppercase tracking-wider muted mb-2">
          Select option: <span data-var-selected class="normal-case font-medium" style="color:var(--color-text)">${escapeHtml(selectedVariant?.label || '')}</span>
        </div>
        <div data-variants class="flex flex-wrap gap-2">
          ${variants.map((v) => {
            const vAvail = availableVariantStock(v);
            const active = selectedVariant && v.id === selectedVariant.id;
            return `
              <button type="button" data-variant-id="${escapeHtml(v.id)}"
                      class="px-3.5 py-1.5 rounded-md text-sm font-medium transition ${vAvail <= 0 ? 'opacity-50 line-through' : ''}"
                      style="border:1.5px solid ${active ? 'var(--color-primary)' : 'var(--color-border)'};
                             background:${active ? 'var(--color-primary-soft)' : 'var(--color-surface)'};
                             color:${active ? 'var(--color-primary)' : 'var(--color-text)'}">
                ${escapeHtml(v.label)}
              </button>`;
          }).join('')}
        </div>
      </div>
    ` : ''}

    <!-- Quantity + Primary Conversion Actions -->
    <div class="mt-6 space-y-3">
      <div class="flex flex-wrap items-center gap-3">
        <div class="inline-flex items-center rounded-md overflow-hidden" style="border:1px solid var(--color-border);background:var(--color-surface)">
          <button type="button" data-qty-dec class="w-10 h-10 text-base font-medium hover:bg-[color:var(--color-primary-soft)]">−</button>
          <span data-qty-val class="w-10 text-center text-sm font-semibold">1</span>
          <button type="button" data-qty-inc class="w-10 h-10 text-base font-medium hover:bg-[color:var(--color-primary-soft)]">+</button>
        </div>
        <button data-order-now type="button" class="btn btn-primary flex-1 min-w-[160px]" ${avail <= 0 ? 'disabled' : ''}>
          ${escapeHtml(avail <= 0 ? t('outOfStock') : t('orderNow'))}
        </button>
        <button data-add type="button" class="btn btn-ghost" ${avail <= 0 ? 'disabled' : ''}>
          ${escapeHtml(t('addToCart'))}
        </button>
      </div>
      ${waUrl ? `
        <a data-wa-link href="${escapeHtml(waUrl)}" target="_blank" rel="noopener noreferrer"
           class="btn w-full font-semibold" style="background:#16a34a;color:#fff">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8z"/>
          </svg>
          <span>${escapeHtml(t('orderOnWhatsApp'))}</span>
        </a>
      ` : ''}
    </div>

    <!-- Single-Product Quick Order Funnel (same place_order RPC!) -->
    <div data-quick-funnel class="hidden mt-6 card p-5 space-y-4">
      <div class="flex items-center justify-between">
        <h2 class="font-semibold text-base">${escapeHtml(t('quickOrderTitle'))}</h2>
        <button type="button" data-close-funnel class="text-xs muted hover:underline">Close</button>
      </div>
      <form data-funnel-form class="space-y-3" novalidate>
        <div>
          <label class="label" for="qf-name">Name *</label>
          <input id="qf-name" name="name" class="input" required maxlength="80" placeholder="Your full name" />
        </div>
        <div>
          <label class="label" for="qf-phone">${escapeHtml(t('phoneLabel'))} *</label>
          <input id="qf-phone" name="phone" class="input" required maxlength="15" inputmode="numeric" placeholder="01XXXXXXXXX" />
        </div>
        <div>
          <label class="label" for="qf-addr">Full Address *</label>
          <textarea id="qf-addr" name="address" class="input" rows="2" required maxlength="400" placeholder="House, road, area, district"></textarea>
        </div>
        <div class="grid grid-cols-2 gap-2">
          <label class="p-2.5 rounded-md text-xs flex items-center gap-2 cursor-pointer" style="border:1px solid var(--color-border)">
            <input type="radio" name="zone" value="inside_dhaka" checked />
            <span><strong>${escapeHtml(insideLabel)}</strong> (${formatPrice(insideFee)})</span>
          </label>
          <label class="p-2.5 rounded-md text-xs flex items-center gap-2 cursor-pointer" style="border:1px solid var(--color-border)">
            <input type="radio" name="zone" value="outside_dhaka" />
            <span><strong>${escapeHtml(outsideLabel)}</strong> (${formatPrice(outsideFee)})</span>
          </label>
        </div>
        <div class="pt-2 border-t flex items-center justify-between text-sm" style="border-color:var(--color-border)">
          <span class="muted">${escapeHtml(t('total'))}</span>
          <strong data-funnel-total class="text-lg" style="color:var(--color-primary)">${formatPrice(salePrice + insideFee)}</strong>
        </div>
        <p data-funnel-err class="text-xs hidden" style="color:#b91c1c"></p>
        <button data-funnel-submit type="submit" class="btn btn-primary w-full">${escapeHtml(t('placeOrder'))}</button>
      </form>
    </div>
  `;

  right.querySelector('[data-stars]').appendChild(StarsDisplay(stats.average));

  let qty = 1;
  const qtyVal = right.querySelector('[data-qty-val]');
  const funnelEl = right.querySelector('[data-quick-funnel]');
  const funnelForm = right.querySelector('[data-funnel-form]');
  const funnelTotal = right.querySelector('[data-funnel-total]');
  const funnelErr = right.querySelector('[data-funnel-err]');
  const funnelSubmit = right.querySelector('[data-funnel-submit]');
  const waLink = right.querySelector('[data-wa-link]');
  const orderNowBtn = right.querySelector('[data-order-now]');
  const addCartBtn = right.querySelector('[data-add]');
  const priceRowEl = right.querySelector('[data-price-row]');
  const stockSlotEl = right.querySelector('[data-stock-slot]');
  const varSelectedEl = right.querySelector('[data-var-selected]');

  let funnelIdemKey = crypto?.randomUUID?.() || `qf-${Date.now()}`;

  function syncVariantUI() {
    const curAvail = getCurAvail();
    const curPrice = getCurPrice();
    const curReg = getCurReg();
    const curHasDisc = curPrice < curReg && curReg > 0;
    const curPct = curHasDisc ? Math.ceil(((curReg - curPrice) / curReg) * 100) : 0;

    priceRowEl.innerHTML = `
      <span class="text-3xl font-semibold tracking-tight" style="color:var(--color-primary)">${formatPrice(curPrice)}</span>
      ${curHasDisc ? `
        <span class="text-lg muted line-through">${formatPrice(curReg)}</span>
        <span class="text-[12px] font-semibold px-2.5 py-0.5 rounded-full"
              style="background:var(--color-primary); color:var(--color-primary-fg, #fff)">-${curPct}%</span>
      ` : ''}
    `;
    stockSlotEl.innerHTML = buildStockMarkup(curAvail);
    if (orderNowBtn) {
      orderNowBtn.disabled = curAvail <= 0;
      orderNowBtn.textContent = curAvail <= 0 ? t('outOfStock') : t('orderNow');
    }
    if (addCartBtn) addCartBtn.disabled = curAvail <= 0;
    if (varSelectedEl && selectedVariant) varSelectedEl.textContent = selectedVariant.label;

    right.querySelectorAll('[data-variant-id]').forEach((b) => {
      const active = selectedVariant && b.dataset.variantId === selectedVariant.id;
      b.style.borderColor = active ? 'var(--color-primary)' : 'var(--color-border)';
      b.style.background = active ? 'var(--color-primary-soft)' : 'var(--color-surface)';
      b.style.color = active ? 'var(--color-primary)' : 'var(--color-text)';
    });

    if (selectedVariant?.image_url) {
      gallerySlot.replaceChildren(Gallery({ ...p, image_url: selectedVariant.image_url }));
    }
    updateQty(qty);
  }

  right.querySelector('[data-variants]')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-variant-id]');
    if (!btn) return;
    const found = variants.find((v) => v.id === btn.dataset.variantId);
    if (!found) return;
    selectedVariant = found;
    syncVariantUI();
  });

  function updateQty(next) {
    const maxQty = Math.max(1, getCurAvail() || 1);
    qty = Math.max(1, Math.min(maxQty, next));
    qtyVal.textContent = String(qty);
    funnelIdemKey = crypto?.randomUUID?.() || `qf-${Date.now()}`;
    paintFunnelTotal();
    if (waLink && waSource) {
      const labelSuffix = selectedVariant ? ` (${selectedVariant.label})` : '';
      const updated = buildWhatsAppOrderUrl({
        phoneOrUrl: waSource,
        productName: `${p.name}${labelSuffix}`,
        priceFormatted: formatPrice(getCurPrice() * qty),
        qty,
        productUrl,
      });
      if (updated) waLink.href = updated;
    }
  }

  function paintFunnelTotal() {
    const z = funnelForm?.querySelector('input[name="zone"]:checked')?.value || 'inside_dhaka';
    const fee = z === 'outside_dhaka' ? outsideFee : insideFee;
    funnelTotal.textContent = formatPrice(getCurPrice() * qty + fee);
  }

  right.querySelector('[data-qty-dec]').addEventListener('click', () => updateQty(qty - 1));
  right.querySelector('[data-qty-inc]').addEventListener('click', () => updateQty(qty + 1));

  addCartBtn?.addEventListener('click', () => {
    if (getCurAvail() <= 0) return;
    addToCart(p.id, qty, {
      variantId: selectedVariant?.id || null,
      variantLabel: selectedVariant?.label || null,
    });
    track('cart_add', { target: 'pdp', meta: { product_id: p.id, variant_id: selectedVariant?.id || null, qty } });
    trackPixel('AddToCart', { content_ids: [p.id], content_name: p.name, value: getCurPrice() * qty, currency: 'BDT' });
    showToast('Added to cart ✓', { variant: 'success' });
  });

  orderNowBtn?.addEventListener('click', () => {
    if (getCurAvail() <= 0) return;
    funnelEl.classList.remove('hidden');
    paintFunnelTotal();
    funnelEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    funnelForm.querySelector('#qf-name')?.focus();
    trackPixel('InitiateCheckout', { content_ids: [p.id], value: getCurPrice() * qty, currency: 'BDT' });
  });

  right.querySelector('[data-close-funnel]')?.addEventListener('click', () => {
    funnelEl.classList.add('hidden');
  });

  funnelForm?.querySelectorAll('input[name="zone"]').forEach((r) => {
    r.addEventListener('change', paintFunnelTotal);
  });

  funnelForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    funnelErr.classList.add('hidden');
    const fd = new FormData(funnelForm);
    const name = String(fd.get('name') || '').trim();
    const phone = normaliseBdPhone(fd.get('phone'));
    const address = String(fd.get('address') || '').trim();
    const deliveryZone = String(fd.get('zone') || 'inside_dhaka');

    if (name.length < 2) { funnelErr.textContent = 'Please enter your full name.'; funnelErr.classList.remove('hidden'); return; }
    if (!isValidBdPhone(phone, { strictBd: false })) { funnelErr.textContent = 'Please enter a valid 11-digit mobile number (e.g. 017XXXXXXXX).'; funnelErr.classList.remove('hidden'); return; }
    if (address.length < 5) { funnelErr.textContent = 'Please enter your full delivery address.'; funnelErr.classList.remove('hidden'); return; }

    funnelSubmit.disabled = true;
    funnelSubmit.textContent = t('placingOrder');
    try {
      const res = await placeOrder(
        { name, phone, address, deliveryZone, paymentMethod: 'cod' },
        [{ productId: p.id, variantId: selectedVariant?.id || null, qty }],
        { idempotencyKey: funnelIdemKey }
      );
      pushRecentOrder({
        orderNumber: res.order_number,
        trackingToken: res.tracking_token,
        totalAmount: res.total_amount,
      });
      const eventId = `ord-${res.order_number}`;
      track('order_placed', { target: 'pdp-funnel', meta: { order_number: res.order_number, total: res.total_amount, items: 1 } });
      trackPixel('Purchase', { value: res.total_amount, currency: 'BDT', content_ids: [p.id] }, { eventID: eventId });
      fireServerPurchaseCapi({ orderNumber: res.order_number, trackingToken: res.tracking_token, eventId });
      flushAnalytics();
      const q = res.tracking_token ? `?t=${encodeURIComponent(res.tracking_token)}&fresh=1` : '?fresh=1';
      navigate(`/order/${encodeURIComponent(res.order_number)}${q}`);
    } catch (err) {
      funnelErr.textContent = err.message || 'Could not place order. Please try again.';
      funnelErr.classList.remove('hidden');
      funnelSubmit.disabled = false;
      funnelSubmit.textContent = t('placeOrder');
    }
  });

  // Wishlist & Share on PDP
  const wlBtn = right.querySelector('[data-pdp-wishlist]');
  wlBtn?.addEventListener('click', async () => {
    try {
      const added = await toggleWishlist(p.id);
      const svg = wlBtn.querySelector('[data-heart]');
      if (svg) svg.setAttribute('fill', added ? 'currentColor' : 'none');
      wlBtn.style.color = added ? 'var(--color-primary)' : '';
      showToast(added ? 'Added to wishlist' : 'Removed from wishlist', { variant: added ? 'success' : 'info' });
    } catch (err) {
      showToast(userFriendlyError(err, { context: 'pdp-wishlist' }), { variant: 'error' });
    }
  });

  right.querySelector('[data-share]')?.addEventListener('click', async () => {
    try {
      if (navigator.share) {
        await navigator.share({ title: p.name, url: productUrl });
      } else {
        await navigator.clipboard.writeText(productUrl);
        showToast(t('linkCopied'), { variant: 'success' });
      }
    } catch {}
  });

  sec.appendChild(right);
  return sec;
}

function DescriptionSection(p) {
  const sec = document.createElement('section');
  sec.className = 'mt-12 pt-10 border-t';
  sec.style.borderColor = 'var(--color-border)';
  const looksLikeHtml = /<[a-z][\s\S]*>/i.test(p.description);
  const body = looksLikeHtml
    ? `<div class="prose-content max-w-2xl">${sanitizeHtml(p.description)}</div>`
    : `<div class="leading-relaxed whitespace-pre-line max-w-2xl">${escapeHtml(p.description)}</div>`;
  sec.innerHTML = `<h2 class="text-xl font-bold tracking-tight mb-4">Description</h2>${body}`;
  return sec;
}

function ReviewsSection(product, initialReviews) {
  const sec = document.createElement('section');
  sec.className = 'mt-16';
  const reviews = [...initialReviews];

  sec.innerHTML = `
    <div class="flex items-end justify-between mb-6">
      <div>
        <h2 class="text-2xl font-bold tracking-tight">Reviews</h2>
        <p class="text-sm muted mt-1" data-summary></p>
      </div>
    </div>
    <div class="grid lg:grid-cols-[1fr_380px] gap-8 items-start">
      <div data-list></div>
      <div data-form></div>
    </div>
  `;

  const list = sec.querySelector('[data-list]');
  const summary = sec.querySelector('[data-summary]');
  const formSlot = sec.querySelector('[data-form]');

  function renderList() {
    const stats = reviewStats(reviews);
    summary.textContent = stats.count
      ? `${stats.average} average · ${stats.count} review${stats.count === 1 ? '' : 's'}`
      : 'Be the first to review.';
    if (reviews.length === 0) {
      list.innerHTML = `<div class="text-center py-12 rounded-lg muted" style="border:1px dashed var(--color-border); background: var(--color-surface)">No reviews yet.</div>`;
    } else {
      list.replaceChildren(...reviews.map(ReviewItem));
    }
  }

  function mountForm() {
    formSlot.replaceChildren(ReviewForm({
      productId: product.id,
      onSubmitted: () => { mountForm(); },
    }));
  }
  mountForm();
  renderList();
  return sec;
}

function QASection(product, initialQuestions) {
  const sec = document.createElement('section');
  sec.className = 'mt-16';
  const questions = [...initialQuestions];

  sec.innerHTML = `
    <div class="flex items-end justify-between mb-6">
      <div>
        <h2 class="text-2xl font-bold tracking-tight">Questions &amp; answers</h2>
        <p class="text-sm muted mt-1" data-summary></p>
      </div>
    </div>
    <div class="grid lg:grid-cols-[1fr_380px] gap-8 items-start">
      <div data-list></div>
      <div data-form></div>
    </div>
  `;

  const list = sec.querySelector('[data-list]');
  const summary = sec.querySelector('[data-summary]');
  const formSlot = sec.querySelector('[data-form]');

  function renderList() {
    summary.textContent = questions.length === 0
      ? 'No questions yet — ask the first one.'
      : `${questions.length} question${questions.length === 1 ? '' : 's'}`;
    if (questions.length === 0) {
      list.innerHTML = `<div class="text-center py-12 rounded-lg muted" style="border:1px dashed var(--color-border); background: var(--color-surface)">No questions yet.</div>`;
    } else {
      list.replaceChildren(...questions.map(QuestionItem));
    }
  }

  function mountForm() {
    formSlot.replaceChildren(QuestionForm({
      productId: product.id,
      onSubmitted: () => { mountForm(); },
    }));
  }
  mountForm();
  renderList();
  return sec;
}

function errorState(msg) {
  return `
    <div class="card p-8 text-center max-w-md mx-auto">
      <p class="font-semibold">Product unavailable</p>
      <p class="text-sm muted mt-2">${escapeHtml(msg)}</p>
      <a href="/products" class="btn btn-primary mt-5">${escapeHtml(t('allProducts'))}</a>
    </div>
  `;
}
