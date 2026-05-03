import { formatPrice } from '../services/products.js';
import { addToCart } from '../services/cart.js';
import { track } from '../services/analytics.js';
import { getFlag, getProductCardLayout, getCartButtonIcon } from '../services/branding.js';
import { isWishlisted, toggleWishlist, onWishlistChange } from '../services/wishlist.js';
import { showToast } from './toast.js';
import { escapeHtml } from '../lib/dom.js';

// Public API. Pages call ProductCard(p, { stats }) — the variant is
// resolved from admin settings unless explicitly overridden via opts.layout
// (handy for previews on the admin branding page).
export function ProductCard(p, opts = {}) {
  const layout = opts.layout || getProductCardLayout();
  const ctx = buildContext(p, opts);
  const card =
    layout === 'compact'   ? renderCompact(ctx)   :
    layout === 'spotlight' ? renderSpotlight(ctx) :
    layout === 'minimal'   ? renderMinimal(ctx)   :
                             renderStandard(ctx);
  card.dataset.layout = layout;
  wireCardInteractions(card, ctx);
  return card;
}

/* ======================================================================
   Shared context — defensive defaults so partial / dirty product rows
   never crash any variant.
   ====================================================================== */

function buildContext(p, opts) {
  const galleryArr = Array.isArray(p.gallery_urls) ? p.gallery_urls.filter(Boolean) : [];
  const stockNum = Number.parseInt(p.stock, 10);
  const regular = Number.isFinite(Number(p.price)) ? Number(p.price) : 0;
  const rawDiscount = p.discount_price;
  const discount = rawDiscount != null && Number.isFinite(Number(rawDiscount))
    ? Number(rawDiscount) : null;
  // Discount only applies if it's strictly less than the regular price.
  const hasDiscount = discount !== null && discount < regular && regular > 0;
  const discountPct = hasDiscount
    ? Math.ceil(((regular - discount) / regular) * 100)
    : 0;
  return {
    p,
    name: p.name || 'Untitled',
    nameSafe: escapeHtml(p.name || 'Untitled'),
    href: `#/product/${p.id}`,
    primaryImage: p.image_url || null,
    hoverImage:   galleryArr[0] || null,
    imageCount:   1 + galleryArr.length,
    price:  regular,
    discount,
    hasDiscount,
    discountPct,
    salePrice: hasDiscount ? discount : regular, // what the customer pays
    stock:  Number.isFinite(stockNum) ? stockNum : null,
    sold:   Math.max(0, Number.parseInt(p.sold_count, 10) || 0),
    stats:  opts.stats,
    showSold:  !!getFlag('show_sold'),
    showStock: !!getFlag('show_stock'),
    iconChoice: getCartButtonIcon(), // 'plus' | 'cart'
  };
}

/* ======================================================================
   Variant: COMPACT — dense, inline icon buttons, smaller corners.
   Best for crowded catalogs.
   ====================================================================== */

function renderCompact(ctx) {
  const card = baseCard('group');
  card.innerHTML = `
    ${linkOpen(ctx, 'block')}
      ${imageBlock(ctx, {
        radius: 'rounded-md',
        wishlistStyle: 'subtle',
        countBadgePos:  'br-pill',
        stockBadgePos:  'tl',
      })}
      <div class="px-3.5 pt-3">
        <h3 class="font-medium text-[14px] leading-snug line-clamp-1">${ctx.nameSafe}</h3>
        ${ratingSoldRow(ctx, { compact: true })}
      </div>
    </a>
    <div class="px-3.5 pt-1 pb-3 mt-1 flex items-center justify-between gap-2">
      ${priceBlock(ctx, 'sm')}
      ${addToCartButton(ctx, 'inline-icon', ctx.iconChoice)}
    </div>
  `;
  return card;
}

/* ======================================================================
   Variant: STANDARD — balanced default. Floating add-to-cart on image,
   reveals on hover (desktop) or always-visible (mobile via CSS).
   ====================================================================== */

function renderStandard(ctx) {
  const card = baseCard('group');
  card.innerHTML = `
    ${linkOpen(ctx, 'block')}
      ${imageBlock(ctx, {
        radius: 'rounded-xl',
        wishlistStyle: 'glass',
        countBadgePos:  'none',
        stockBadgePos:  'br',
        showFloatingAdd: true,
        floatingAddIcon: ctx.iconChoice,
      })}
      <div class="px-4 pt-4">
        <h3 class="font-medium leading-snug line-clamp-1 group-hover:underline decoration-1 underline-offset-2">${ctx.nameSafe}</h3>
        ${ratingSoldRow(ctx)}
      </div>
    </a>
    <div class="px-4 pt-1 pb-4 mt-1">
      ${priceBlock(ctx)}
    </div>
  `;
  return card;
}

/* ======================================================================
   Variant: SPOTLIGHT — editorial. Tall image, bigger heart, full-width
   primary CTA below content. Premium feel, fewer per row.
   ====================================================================== */

function renderSpotlight(ctx) {
  // Spotlight uses a larger card radius so the image rounding (top only)
  // can match seamlessly. flex-col + mt-auto keeps the CTA aligned at the
  // bottom of every card regardless of how long the title is.
  const card = baseCard('group flex flex-col');
  card.style.borderRadius = 'var(--radius-2xl)';
  card.innerHTML = `
    ${linkOpen(ctx, 'block')}
      ${imageBlock(ctx, {
        radius: 'rounded-none',
        aspect: 'aspect-[4/5]',
        wishlistStyle: 'prominent',
        countBadgePos:  'br-icon',
        stockBadgePos:  'tl',
        soldBadgeOnImage: true,
      })}
      <div class="px-5 pt-5">
        <h3 class="font-semibold text-[17px] leading-snug line-clamp-2 min-h-[2.6em]">${ctx.nameSafe}</h3>
        ${ratingSoldRow(ctx, { hideSoldIfOnImage: true })}
      </div>
    </a>
    <div class="px-5 pt-3 pb-5 space-y-3 mt-auto">
      ${priceBlock(ctx, 'lg')}
      ${addToCartButton(ctx, 'pill', ctx.iconChoice)}
    </div>
  `;
  return card;
}

/* ======================================================================
   Variant: MINIMAL — flat, square card. Pure surface bg with no border-
   radius, just title + accent-colored price. Tapping (or hovering on
   desktop) reveals three action icons centred over the image: wishlist,
   add-to-cart, and view-details. Inspired by classic e-comm catalogs.
   ====================================================================== */

function renderMinimal(ctx) {
  const card = document.createElement('article');
  card.className = 'group relative transition';
  card.style.background = 'var(--color-surface)';
  card.style.border = 'none';
  card.style.borderRadius = '0';
  card.dataset.minimal = '1';

  card.innerHTML = `
    <a href="${ctx.href}" class="block focus:outline-none">
      <div data-img-wrap class="relative aspect-square overflow-hidden"
           style="background:var(--color-bg)">
        ${ctx.primaryImage
          ? `<img src="${ctx.primaryImage}" alt="${ctx.nameSafe}" loading="lazy"
                  class="w-full h-full object-contain transition duration-500 group-hover:scale-[1.03]" />`
          : `<div class="w-full h-full flex items-center justify-center muted text-sm">No image</div>`}
        ${stockBadge(ctx, ctx.hasDiscount ? 'tr' : 'tl')}
        ${discountBadge(ctx, 'tl')}
        ${minimalActionsOverlay(ctx)}
      </div>
      <div class="px-1 pt-3 pb-1 text-center">
        <h3 class="font-medium text-[14px] leading-snug line-clamp-2 min-h-[2.6em]"
            style="color:var(--color-text)">${ctx.nameSafe}</h3>
        <div class="mt-1.5 flex items-baseline justify-center gap-2 flex-wrap">
          <span class="text-[15px] font-semibold tracking-tight"
                style="color:var(--color-accent)">
            ${ctx.salePrice > 0 ? formatPrice(ctx.salePrice) : '—'}
          </span>
          ${ctx.hasDiscount
            ? `<span class="text-xs muted line-through">${formatPrice(ctx.price)}</span>`
            : ''}
        </div>
      </div>
    </a>
  `;
  return card;
}

function minimalActionsOverlay(ctx) {
  const disabled = ctx.stock !== null && ctx.stock <= 0;
  return `
    <div data-actions
         class="absolute inset-x-0 bottom-0 flex items-center justify-center gap-2 py-3
                opacity-0 translate-y-2 pointer-events-none transition-all duration-200
                group-hover:opacity-100 group-hover:translate-y-0 group-hover:pointer-events-auto
                group-[.is-tapped]:opacity-100 group-[.is-tapped]:translate-y-0
                group-[.is-tapped]:pointer-events-auto"
         style="background:linear-gradient(to top, rgb(0 0 0 / 0.05), transparent)">
      <button data-wishlist type="button" aria-label="Save to wishlist"
              class="inline-flex items-center justify-center w-10 h-10 rounded-full transition hover:scale-110"
              style="background:var(--color-surface); color:var(--color-text); box-shadow:0 2px 8px rgb(0 0 0 / 0.12)">
        <svg data-heart width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
             stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>
        </svg>
      </button>
      <button data-add type="button" ${disabled ? 'disabled' : ''}
              aria-label="Add ${ctx.nameSafe} to cart"
              class="inline-flex items-center justify-center w-10 h-10 rounded-full transition hover:scale-110
                     disabled:opacity-50 disabled:cursor-not-allowed"
              style="background:var(--color-surface); color:var(--color-text); box-shadow:0 2px 8px rgb(0 0 0 / 0.12)">
        ${cartIconAdd(ctx.iconChoice)}
      </button>
      <a href="${ctx.href}" aria-label="View details"
         class="inline-flex items-center justify-center w-10 h-10 rounded-full transition hover:scale-110"
         style="background:var(--color-surface); color:var(--color-text); box-shadow:0 2px 8px rgb(0 0 0 / 0.12)">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
             stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
        </svg>
      </a>
    </div>`;
}

/* ======================================================================
   Shared building blocks — every variant composes from these so visual
   tweaks happen in one place.
   ====================================================================== */

function baseCard(extra = '') {
  const el = document.createElement('article');
  el.className = `card overflow-hidden transition hover:shadow-md ${extra}`;
  return el;
}

function linkOpen(ctx, classes = '') {
  // Open tag only; caller closes with </a> after the image+title block so
  // image, title, and (optional) ratings are all part of the same link.
  return `<a href="${ctx.href}" class="${classes} focus:outline-none">`;
}

function imageBlock(ctx, opts) {
  const aspect = opts.aspect || 'aspect-square';
  const wrap = `<div class="relative ${aspect} overflow-hidden ${opts.radius || 'rounded-xl'}"
                     style="background: var(--color-bg)">`;

  const img = ctx.primaryImage
    ? `<img data-base src="${ctx.primaryImage}" alt="${ctx.nameSafe}"
            loading="lazy"
            class="w-full h-full object-cover transition duration-500 group-hover:scale-[1.04]" />`
    : `<div class="w-full h-full flex items-center justify-center muted text-sm">No image</div>`;

  const hover = ctx.hoverImage
    ? `<img src="${ctx.hoverImage}" alt="" loading="lazy" aria-hidden="true"
            class="absolute inset-0 w-full h-full object-cover opacity-0
                   transition-opacity duration-500 group-hover:opacity-100" />`
    : '';

  return `
    ${wrap}
      ${img}
      ${hover}
      ${stockBadge(ctx, ctx.hasDiscount && opts.stockBadgePos === 'tl' ? 'tr' : opts.stockBadgePos)}
      ${discountBadge(ctx, 'tl')}
      ${imageCountBadge(ctx, opts.countBadgePos)}
      ${opts.soldBadgeOnImage ? soldBadgeOnImage(ctx) : ''}
      ${wishlistHeart(ctx, opts.wishlistStyle)}
      ${opts.showFloatingAdd ? floatingAddButton(ctx, opts.floatingAddIcon || ctx.iconChoice) : ''}
    </div>`;
}

function stockBadge(ctx, position = 'tl') {
  if (ctx.stock === null) return '';
  if (ctx.stock <= 0) {
    return badgeAt(position,
      `<span class="text-[11px] font-medium px-2 py-1 rounded-full"
             style="background:#fee2e2;color:#991b1b">Sold out</span>`);
  }
  if (ctx.stock < 5) {
    const text = ctx.showStock ? `Only ${ctx.stock} left` : 'Low stock';
    return badgeAt(position,
      `<span class="text-[11px] font-medium px-2 py-1 rounded-full"
             style="background:#fef3c7;color:#92400e">${text}</span>`);
  }
  return '';
}

function imageCountBadge(ctx, position = 'br-pill') {
  if (position === 'none') return '';
  if (ctx.imageCount <= 1) return '';
  const n = ctx.imageCount;
  // When the discount badge already occupies top-left, shift the count
  // pill one row down so the two don't collapse onto each other.
  if (position === 'tl-soft') {
    const offsetCls = ctx.hasDiscount ? 'top-12 left-3' : 'top-3 left-3';
    return `<span class="absolute ${offsetCls}">
      <span class="text-[11px] font-medium px-2 py-0.5 rounded-full backdrop-blur-sm"
            style="background:rgb(255 255 255 / 0.85); color:#1f2937">${n}</span>
    </span>`;
  }
  if (position === 'br-icon') {
    return badgeAt('br',
      `<span class="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded-full backdrop-blur-sm"
             style="background:rgb(15 17 13 / 0.6); color:#fff">
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor"
             stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <rect x="2" y="6" width="20" height="14" rx="2"/><circle cx="12" cy="13" r="3.5"/>
        </svg>
        <span>${n}</span>
      </span>`);
  }
  // default br-pill
  return badgeAt('br',
    `<span class="text-[10px] font-medium px-1.5 py-0.5 rounded backdrop-blur-sm"
           style="background:rgb(15 17 13 / 0.65); color:#fff">+${n - 1}</span>`);
}

function soldBadgeOnImage(ctx) {
  if (!ctx.showSold || ctx.sold <= 0) return '';
  return badgeAt('bl',
    `<span class="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-1 rounded-full"
           style="background:var(--color-primary); color:#fff">
      <span aria-hidden="true">🔥</span><span>${formatSold(ctx.sold)} sold</span>
    </span>`);
}

function badgeAt(pos, html) {
  const map = {
    tl: 'top-3 left-3',
    tr: 'top-3 right-3',
    bl: 'bottom-3 left-3',
    br: 'bottom-3 right-3',
  };
  return `<span class="absolute ${map[pos] || map.tl}">${html}</span>`;
}

function wishlistHeart(ctx, style = 'subtle') {
  // The heart is wired today as a UI-only no-op. When wishlist
  // persistence ships, only this helper's click handler changes — every
  // variant inherits the new behavior automatically.
  const sizeClass = style === 'prominent' ? 'w-9 h-9' : 'w-8 h-8';
  const bg = style === 'glass'
      ? 'background:rgb(255 255 255 / 0.85); backdrop-filter:blur(6px)'
    : style === 'prominent'
      ? 'background:#fff; box-shadow:0 4px 12px rgb(0 0 0 / 0.12)'
      : 'background:rgb(255 255 255 / 0.78); backdrop-filter:blur(6px)';
  return `
    <button data-wishlist type="button" aria-label="Save to wishlist"
            class="absolute top-3 right-3 inline-flex items-center justify-center rounded-full transition
                   hover:scale-110 ${sizeClass}"
            style="${bg}; color:#1f2937">
      <svg data-heart width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
           stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
        <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>
      </svg>
    </button>`;
}

function priceBlock(ctx, size = 'md') {
  const sizeClass = size === 'sm' ? 'text-base' : size === 'lg' ? 'text-xl' : 'text-lg';
  const oldClass  = size === 'sm' ? 'text-xs'  : size === 'lg' ? 'text-sm' : 'text-[13px]';
  if (ctx.hasDiscount) {
    return `
      <div class="flex items-baseline gap-2 flex-wrap">
        <span class="${sizeClass} font-semibold tracking-tight" style="color:var(--color-primary)">
          ${formatPrice(ctx.salePrice)}
        </span>
        <span class="${oldClass} muted line-through">${formatPrice(ctx.price)}</span>
      </div>`;
  }
  return `
    <div class="${sizeClass} font-semibold tracking-tight" style="color:var(--color-primary)">
      ${ctx.price > 0 ? formatPrice(ctx.price) : '—'}
    </div>`;
}

function discountBadge(ctx, position = 'tl') {
  if (!ctx.hasDiscount) return '';
  return badgeAt(position,
    `<span class="inline-flex items-center text-[11px] font-semibold px-2 py-1 rounded-full"
           style="background:var(--color-primary); color:#fff">
      -${ctx.discountPct}%
    </span>`);
}

function ratingSoldRow(ctx, opts = {}) {
  const ratingFrag = ctx.stats && ctx.stats.count > 0
    ? `<span style="color: var(--color-accent)">${ratingStars(ctx.stats.avg)}</span>
       <span class="muted">${ctx.stats.avg.toFixed(1)} (${ctx.stats.count})</span>`
    : '';
  const wantSold = ctx.showSold && ctx.sold > 0 && !opts.hideSoldIfOnImage;
  const soldFrag = wantSold
    ? `<span class="muted">${formatSold(ctx.sold)} sold</span>`
    : '';
  if (!ratingFrag && !soldFrag) return '';
  const sizeClass = opts.compact ? 'text-[11px]' : 'text-xs';
  return `<div class="mt-1 flex items-center gap-1.5 ${sizeClass} flex-wrap">
    ${ratingFrag}${(ratingFrag && soldFrag) ? `<span class="muted">·</span>` : ''}${soldFrag}
  </div>`;
}

function addToCartButton(ctx, style = 'inline-icon', iconChoice = 'cart') {
  const disabled = ctx.stock !== null && ctx.stock <= 0;
  if (style === 'pill') {
    return `
      <button data-add type="button" ${disabled ? 'disabled' : ''}
              class="w-full inline-flex items-center justify-center gap-2 rounded-full px-4 py-2.5
                     text-sm font-semibold transition disabled:opacity-50 disabled:cursor-not-allowed"
              style="background:var(--color-primary); color:#fff">
        ${cartIconAdd(iconChoice)}<span data-label>${disabled ? 'Sold out' : 'Add to cart'}</span>
      </button>`;
  }
  // inline-icon: small circular icon-only button beside price.
  return `
    <button data-add type="button" ${disabled ? 'disabled' : ''}
            aria-label="Add ${ctx.nameSafe} to cart"
            class="inline-flex items-center justify-center w-9 h-9 rounded-full transition shrink-0
                   disabled:opacity-50 disabled:cursor-not-allowed"
            style="background:var(--color-primary-soft); color:var(--color-primary)">
      ${cartIconAdd(iconChoice)}
    </button>`;
}

function floatingAddButton(ctx, iconChoice = 'cart') {
  const disabled = ctx.stock !== null && ctx.stock <= 0;
  // Always visible on mobile (no hover); fades-in on hover for desktop.
  return `
    <button data-add type="button" ${disabled ? 'disabled' : ''}
            aria-label="Add ${ctx.nameSafe} to cart"
            class="absolute bottom-3 right-3 inline-flex items-center justify-center w-10 h-10 rounded-full transition
                   sm:opacity-0 sm:translate-y-1 sm:group-hover:opacity-100 sm:group-hover:translate-y-0
                   disabled:opacity-30 disabled:cursor-not-allowed"
            style="background:var(--color-primary); color:#fff;
                   box-shadow:0 4px 12px rgb(0 0 0 / 0.18)">
      ${cartIconAdd(iconChoice)}
    </button>`;
}

function cartIconAdd(choice = 'cart') {
  const idle = choice === 'cart' ? cartGlyph() : plusGlyph();
  return `${idle}
  <svg data-icon-ok class="hidden" width="16" height="16" viewBox="0 0 24 24" fill="none"
       stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
    <path d="M20 6 9 17l-5-5"/>
  </svg>`;
}

function plusGlyph() {
  return `<svg data-icon-add width="16" height="16" viewBox="0 0 24 24" fill="none"
               stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M12 5v14M5 12h14"/>
  </svg>`;
}
function cartGlyph() {
  return `<svg data-icon-add width="16" height="16" viewBox="0 0 24 24" fill="none"
               stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
    <circle cx="9"  cy="20" r="1.4"/>
    <circle cx="18" cy="20" r="1.4"/>
    <path d="M3 4h2l2.4 11.4a2 2 0 0 0 2 1.6h7.6a2 2 0 0 0 2-1.6L21 8H6"/>
  </svg>`;
}

/* ======================================================================
   Wiring — runs after a variant has rendered. Add-to-cart, wishlist click.
   ====================================================================== */

function wireCardInteractions(card, ctx) {
  card.querySelectorAll('[data-add]').forEach((btn) => {
    if (btn.disabled) return;
    btn.addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation();
      addToCart(ctx.p.id, 1);
      track('cart_add', { target: 'product-card', meta: { product_id: ctx.p.id, qty: 1 } });
      flashAdded(btn);
    });
  });
  const heart = card.querySelector('[data-wishlist]');
  if (heart) {
    const paintHeart = () => {
      const on = isWishlisted(ctx.p.id);
      const svg = heart.querySelector('[data-heart]');
      if (!svg) return;
      if (on) {
        svg.setAttribute('fill', 'currentColor');
        heart.style.color = 'var(--color-primary)';
      } else {
        svg.setAttribute('fill', 'none');
        heart.style.color = '';
      }
    };
    paintHeart();
    const unsub = onWishlistChange(paintHeart);
    // Best-effort: detach when card is removed from DOM.
    new MutationObserver(() => { if (!card.isConnected) unsub(); })
      .observe(document.body, { childList: true, subtree: true });

    heart.addEventListener('click', async (e) => {
      e.preventDefault(); e.stopPropagation();
      flashHeart(heart);
      try {
        const added = await toggleWishlist(ctx.p.id);
        track('wishlist_toggle', { meta: { product_id: ctx.p.id, added } });
        showToast(added ? 'Added to wishlist' : 'Removed from wishlist',
          { variant: added ? 'success' : 'info' });
      } catch (err) {
        showToast(err?.message || 'Wishlist failed', { variant: 'error' });
      }
    });
  }

  // Minimal layout: tap on the image area reveals the action overlay
  // (instead of navigating). Subsequent tap on a revealed icon performs
  // the action; tapping outside collapses it. Desktop hover is handled
  // via group-hover CSS — this only applies to coarse pointers.
  if (card.dataset.minimal === '1') {
    const wrap = card.querySelector('[data-img-wrap]');
    const link = card.querySelector(':scope > a');
    if (wrap && link) {
      wrap.addEventListener('click', (e) => {
        if (!matchMedia('(hover: none)').matches) return;
        if (card.classList.contains('is-tapped')) return; // let nested actions fire
        e.preventDefault(); e.stopPropagation();
        // Collapse any other minimal cards.
        document.querySelectorAll('article.is-tapped[data-minimal="1"]').forEach((c) => {
          if (c !== card) c.classList.remove('is-tapped');
        });
        card.classList.add('is-tapped');
      });
    }
  }
}

// Global outside-tap to collapse any open minimal-card action overlays.
if (typeof window !== 'undefined' && !window.__minimalCardTapWired) {
  window.__minimalCardTapWired = true;
  document.addEventListener('click', (e) => {
    document.querySelectorAll('article.is-tapped[data-minimal="1"]').forEach((c) => {
      if (!c.contains(e.target)) c.classList.remove('is-tapped');
    });
  });
}

function flashAdded(btn) {
  const add = btn.querySelector('[data-icon-add]');
  const ok  = btn.querySelector('[data-icon-ok]');
  const label = btn.querySelector('[data-label]');
  add?.classList.add('hidden');
  ok?.classList.remove('hidden');
  if (label) label.textContent = 'Added!';
  // Solid styling for the icon-only buttons; pill is already solid.
  const wasBg = btn.style.background;
  const wasColor = btn.style.color;
  btn.style.background = 'var(--color-primary)';
  btn.style.color = '#fff';
  clearTimeout(btn._t);
  btn._t = setTimeout(() => {
    add?.classList.remove('hidden');
    ok?.classList.add('hidden');
    if (label) label.textContent = 'Add to cart';
    btn.style.background = wasBg;
    btn.style.color = wasColor;
  }, 1200);
}

function flashHeart(btn) {
  const heart = btn.querySelector('[data-heart]');
  if (!heart) return;
  heart.style.transition = 'transform 200ms cubic-bezier(0.2, 0.9, 0.3, 1.4)';
  heart.style.transform = 'scale(1.25)';
  setTimeout(() => { heart.style.transform = 'scale(1)'; }, 220);
}

/* ======================================================================
   Tiny formatters
   ====================================================================== */

function ratingStars(avg) {
  const r = Math.max(0, Math.min(5, Math.round(avg)));
  return '★'.repeat(r) + `<span style="color: var(--color-border)">${'☆'.repeat(5 - r)}</span>`;
}

function formatSold(n) {
  const v = Math.max(0, parseInt(n, 10) || 0);
  if (v >= 10000) return `${(v / 1000).toFixed(0)}k`;
  if (v >= 1000)  return `${(v / 1000).toFixed(1)}k`;
  return new Intl.NumberFormat('en-US').format(v);
}
