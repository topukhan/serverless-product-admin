import {
  trackOrderByToken,
  lookupOrderStatus,
  STATUS_META,
  ZONE_LABELS,
  PAYMENT_METHOD_LABELS,
} from '../services/orders.js';
import { getProductsByIds, formatPrice } from '../services/products.js';
import { getBranding } from '../services/branding.js';
import { paymentStatusBadge } from '../components/status-badge.js';
import { getRecentOrderToken, pushRecentOrder } from '../lib/recent-orders.js';
import { escapeHtml } from '../lib/dom.js';
import { safeImageSrc } from '../lib/safe-url.js';
import { normaliseBdPhone } from '../lib/bd-phone.js';
import { userFriendlyError } from '../lib/error-service.js';
import { t, getLang } from '../services/i18n.js';

export async function OrderViewPage(params) {
  const root = document.createElement('section');
  root.className = 'container-x py-10';

  const orderNumber = params.orderNumber;
  const fresh = params.query?.fresh === '1';
  const queryToken = params.query?.t || null;
  const token = queryToken || getRecentOrderToken(orderNumber);

  // Immediately strip sensitive token & ?fresh=1 from browser URL bar!
  if (queryToken) {
    pushRecentOrder({ orderNumber, trackingToken: queryToken });
    history.replaceState(null, '', `/order/${encodeURIComponent(orderNumber)}`);
  } else if (fresh) {
    history.replaceState(null, '', `/order/${encodeURIComponent(orderNumber)}`);
  }

  let order = null;
  if (token) {
    try {
      order = await trackOrderByToken(token);
    } catch (err) {
      root.innerHTML = errorBox(userFriendlyError(err, { context: 'order-view', lang: getLang() }));
      return root;
    }
  }

  // If no valid token on this device, require phone verification (eliminates unauth PII enumeration!).
  if (!order) {
    return PhoneVerifyView(root, orderNumber);
  }

  await hydrateItemImages(order);
  root.appendChild(InvoiceCard(order));

  if (fresh) {
    showThankYouPopup(order);
  }

  return root;
}

function PhoneVerifyView(root, orderNumber) {
  root.innerHTML = `
    <div class="max-w-md mx-auto card p-6 sm:p-8 text-center">
      <h1 class="text-xl font-bold tracking-tight">Verify your phone number</h1>
      <p class="muted text-sm mt-2">
        To protect customer privacy, enter the mobile number used for order
        <span class="font-mono font-semibold">${escapeHtml(orderNumber)}</span>.
      </p>
      <form data-verify class="mt-5 space-y-3 text-left">
        <div>
          <label class="label" for="ov-phone">${escapeHtml(t('phoneLabel'))}</label>
          <input id="ov-phone" data-phone class="input" required inputmode="tel" placeholder="01XXXXXXXXX" />
        </div>
        <p data-err class="text-xs hidden" style="color:#b91c1c"></p>
        <button type="submit" class="btn btn-primary w-full">${escapeHtml(t('trackButton'))}</button>
      </form>
      <a href="/track-order" class="block mt-4 text-xs muted hover:underline">← Track another order</a>
    </div>
  `;

  const form = root.querySelector('[data-verify]');
  const phoneEl = root.querySelector('[data-phone]');
  const errEl = root.querySelector('[data-err]');

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errEl.classList.add('hidden');
    const phone = normaliseBdPhone(phoneEl.value);
    if (phone.length < 7) {
      errEl.textContent = 'Please enter a valid mobile number.';
      errEl.classList.remove('hidden');
      return;
    }
    try {
      const found = await lookupOrderStatus(orderNumber, phone);
      if (!found) {
        errEl.textContent = 'Order not found or phone number did not match.';
        errEl.classList.remove('hidden');
        return;
      }
      await hydrateItemImages(found);
      root.replaceChildren(InvoiceCard(found));
    } catch (err) {
      errEl.textContent = err.message || 'Verification failed.';
      errEl.classList.remove('hidden');
    }
  });

  return root;
}

export function InvoiceCard(order) {
  const wrap = document.createElement('div');
  wrap.className = 'max-w-3xl mx-auto';

  const brand = getBranding();
  const meta = STATUS_META[order.status] || STATUS_META.pending;
  const placed = new Date(order.placed_at).toLocaleString();
  const payMethodLabel = PAYMENT_METHOD_LABELS[order.payment_method] || 'Cash on Delivery';

  wrap.innerHTML = `
    <div class="flex flex-wrap items-center justify-between gap-3 mb-5 print-hide">
      <a href="/track-order" class="text-sm muted hover:underline">← Track another order</a>
      <button type="button" data-print class="btn btn-ghost text-sm">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="6 9 6 2 18 2 18 9"/>
          <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/>
          <rect x="6" y="14" width="12" height="8"/>
        </svg>
        <span>${escapeHtml(t('downloadInvoice'))}</span>
      </button>
    </div>

    <article id="invoice" class="card p-6 sm:p-10">
      <header class="flex flex-wrap items-start justify-between gap-4 pb-6 border-b" style="border-color:var(--color-border)">
        <div>
          <div class="text-2xl font-bold tracking-tight">${escapeHtml(brand.site_name || 'Invoice')}</div>
          <div class="text-xs muted mt-1">${escapeHtml(payMethodLabel)}</div>
        </div>
        <div class="text-right">
          <div class="text-xs uppercase muted tracking-wider">Order</div>
          <div class="font-mono font-semibold mt-0.5">${escapeHtml(order.order_number)}</div>
          <div class="text-xs muted mt-1">${escapeHtml(placed)}</div>
        </div>
      </header>

      <section class="grid sm:grid-cols-2 gap-4 mt-6 text-sm">
        <div>
          <div class="text-xs uppercase muted tracking-wider mb-1">Customer</div>
          <div class="font-medium">${escapeHtml(order.customer_name)}</div>
          <div class="muted">${escapeHtml(order.masked_phone || order.customer_phone || '')}</div>
          ${order.delivery_zone
            ? `<div class="muted mt-1 text-xs">Delivery: <span class="font-medium">${escapeHtml(zoneLabel(order.delivery_zone))}</span></div>`
            : ''}
        </div>
        <div class="sm:text-right space-y-1.5">
          <div class="text-xs uppercase muted tracking-wider">Status</div>
          <div class="flex sm:justify-end gap-1.5 flex-wrap">
            <span class="inline-block text-xs font-medium px-2.5 py-1 rounded-full"
                  style="background:${meta.bg};color:${meta.tone}">
              ${escapeHtml(meta.label)}
            </span>
            ${order.payment_method && order.payment_method !== 'cod' ? paymentStatusBadge(order.payment_status) : ''}
          </div>
          ${order.tracking_id
            ? `<div class="text-xs"><span class="muted">Tracking:</span> <span class="font-mono">${escapeHtml(order.tracking_id)}</span></div>`
            : ''}
        </div>
      </section>

      <section class="mt-8">
        <table class="w-full text-sm">
          <thead class="text-xs uppercase muted tracking-wider">
            <tr class="border-b" style="border-color:var(--color-border)">
              <th class="text-left py-2 pr-2 font-medium">Item</th>
              <th class="text-right py-2 pl-3 sm:pl-5 font-medium">Price</th>
              <th class="text-right py-2 pl-3 sm:pl-5 font-medium hidden sm:table-cell">Qty</th>
              <th class="text-right py-2 pl-3 sm:pl-5 font-medium">Total</th>
            </tr>
          </thead>
          <tbody>
            ${(order.items || []).map((it) => `
              <tr class="border-b" style="border-color:var(--color-border)">
                <td class="py-3 pr-2 align-top">
                  <div class="flex items-start gap-3">
                    ${itemThumb(it)}
                    <div class="min-w-0 flex-1">
                      <div class="font-medium leading-snug">${escapeHtml(it.product_name)}</div>
                      ${it.variant_label ? `<div class="text-xs muted mt-0.5">${escapeHtml(it.variant_label)}</div>` : ''}
                      <div class="text-[11px] muted mt-1 sm:hidden">Qty ${it.quantity}</div>
                    </div>
                  </div>
                </td>
                <td class="py-3 pl-3 sm:pl-5 text-right whitespace-nowrap align-top">${formatPrice(it.product_price)}</td>
                <td class="py-3 pl-3 sm:pl-5 text-right whitespace-nowrap align-top hidden sm:table-cell">${it.quantity}</td>
                <td class="py-3 pl-3 sm:pl-5 text-right whitespace-nowrap font-medium align-top">${formatPrice(it.line_total)}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </section>

      <section class="mt-6 ml-auto sm:max-w-xs">
        <dl class="space-y-2 text-sm">
          <div class="flex justify-between"><dt class="muted">Subtotal</dt><dd>${formatPrice(order.subtotal)}</dd></div>
          ${Number(order.discount_amount) > 0
            ? `<div class="flex justify-between"><dt class="muted">Discount</dt><dd>− ${formatPrice(order.discount_amount)}</dd></div>`
            : ''}
          <div class="flex justify-between"><dt class="muted">Delivery</dt><dd>${formatPrice(order.charge_amount)}</dd></div>
          ${Number(order.advance_amount) > 0
            ? `<div class="flex justify-between"><dt class="muted">Advance (${escapeHtml(order.payment_status || '')})</dt><dd>${formatPrice(order.advance_amount)}</dd></div>`
            : ''}
        </dl>
        <div class="mt-3 pt-3 border-t flex justify-between items-baseline" style="border-color:var(--color-border)">
          <span class="font-semibold">Total</span>
          <span class="text-xl font-semibold" style="color:var(--color-primary)">${formatPrice(order.total_amount)}</span>
        </div>
        ${order.cod_due_amount != null && Number(order.advance_amount) > 0
          ? `<div class="mt-1 flex justify-between text-xs muted"><span>Due on delivery</span><strong>${formatPrice(order.cod_due_amount)}</strong></div>`
          : ''}
      </section>

      ${(order.events || []).length > 0
        ? `<section class="mt-8 print-hide">
             <div class="text-xs uppercase muted tracking-wider mb-3">Status history</div>
             <ol class="space-y-2 text-sm">
               ${order.events.map((ev) => `
                 <li class="flex items-start gap-3">
                   <span class="mt-1.5 w-2 h-2 rounded-full shrink-0" style="background:var(--color-primary)"></span>
                   <div class="flex-1">
                     <div>
                       ${ev.from_status ? `<span class="muted">${escapeHtml(ev.from_status)} → </span>` : ''}
                       <span class="font-medium">${escapeHtml(ev.to_status)}</span>
                     </div>
                     ${ev.note ? `<div class="text-xs muted">${escapeHtml(ev.note)}</div>` : ''}
                     <div class="text-[11px] muted">${escapeHtml(new Date(ev.created_at).toLocaleString())}</div>
                   </div>
                 </li>
               `).join('')}
             </ol>
           </section>`
        : ''}

      <footer class="mt-10 text-xs muted text-center print-only-block">
        Thank you for shopping with ${escapeHtml(brand.site_name || 'us')}.
      </footer>
    </article>
  `;

  wrap.querySelector('[data-print]')?.addEventListener('click', () => window.print());
  return wrap;
}

function showThankYouPopup(order) {
  const backdrop = document.createElement('div');
  backdrop.className = 'fixed inset-0 z-50 flex items-center justify-center p-4 print-hide';
  backdrop.style.background = 'rgb(15 17 13 / 0.45)';
  backdrop.style.backdropFilter = 'blur(4px)';

  const modal = document.createElement('div');
  modal.className = 'card w-full max-w-sm p-6 sm:p-7 shadow-lg text-center';
  modal.innerHTML = `
    <div class="mx-auto w-12 h-12 rounded-full inline-flex items-center justify-center"
         style="background: var(--color-primary-soft); color: var(--color-primary)">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <polyline points="20 6 9 17 4 12"/>
      </svg>
    </div>
    <h2 class="mt-4 text-xl font-semibold">Thank you for your order!</h2>
    <p class="muted text-sm mt-1">
      Order <span class="font-mono font-medium">${escapeHtml(order.order_number)}</span> placed successfully.
      Save this order number to track or print your invoice anytime.
    </p>
    <div class="mt-6 flex flex-col gap-2">
      <button data-view class="btn btn-primary w-full">View order details</button>
      <button data-print-now class="btn btn-ghost w-full">${escapeHtml(t('downloadInvoice'))}</button>
    </div>
  `;
  backdrop.appendChild(modal);
  document.body.appendChild(backdrop);

  const close = () => backdrop.remove();
  backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });
  modal.querySelector('[data-view]').addEventListener('click', close);
  modal.querySelector('[data-print-now]').addEventListener('click', () => {
    close();
    setTimeout(() => window.print(), 100);
  });
}

async function hydrateItemImages(order) {
  const items = order.items || [];
  const ids = [...new Set(items.map((it) => it.product_id).filter(Boolean))];
  if (ids.length === 0) return;
  try {
    const rows = await getProductsByIds(ids);
    const map = new Map(rows.map((p) => [p.id, safeImageSrc(p.image_url)]));
    items.forEach((it) => { it.image_url = map.get(it.product_id) || null; });
  } catch {}
}

function itemThumb(it) {
  const src = safeImageSrc(it.image_url);
  if (!src) {
    return `<div class="w-11 h-11 rounded-md flex items-center justify-center text-[10px] muted shrink-0 print-hide" style="background:var(--color-bg);border:1px solid var(--color-border)">—</div>`;
  }
  return `<img src="${escapeHtml(src)}" alt="" class="w-11 h-11 rounded-md object-cover shrink-0 print-hide" style="background:var(--color-bg);border:1px solid var(--color-border)" />`;
}

function zoneLabel(zone) {
  const b = getBranding();
  if (zone === 'inside_dhaka')  return b.delivery_label_inside_dhaka  || ZONE_LABELS.inside_dhaka;
  if (zone === 'outside_dhaka') return b.delivery_label_outside_dhaka || ZONE_LABELS.outside_dhaka;
  return ZONE_LABELS[zone] || zone;
}

function errorBox(msg) {
  return `
    <div class="card p-8 max-w-md mx-auto text-center">
      <p class="font-semibold">Unable to load order</p>
      <p class="text-sm muted mt-1">${escapeHtml(msg)}</p>
      <a href="/track-order" class="btn btn-primary mt-5">Back to tracking</a>
    </div>`;
}
