import { getCart, clearCart } from '../services/cart.js';
import { getProductsByIds, formatPrice, effectivePrice } from '../services/products.js';
import { getVariantsByIds, effectiveVariantPrice } from '../services/variants.js';
import { fireServerPurchaseCapi } from '../services/integrations.js';
import { placeOrder } from '../services/orders.js';
import { validateCode } from '../services/discounts.js';
import { isCustomerLoggedIn, fetchCustomerProfile } from '../services/customer-auth.js';
import { getBranding } from '../services/branding.js';
import { t, getLang } from '../services/i18n.js';
import { showToast } from '../components/toast.js';
import { confirmDialog } from '../components/dialog.js';
import { escapeHtml } from '../lib/dom.js';
import { isValidBdPhone, normaliseBdPhone } from '../lib/bd-phone.js';
import { pushRecentOrder } from '../lib/recent-orders.js';
import { userFriendlyError } from '../lib/error-service.js';
import { navigate } from '../services/router.js';
import { track, flushAnalytics } from '../services/analytics.js';
import { trackPixel } from '../integrations/pixel.js';

const CUSTOMER_KEY = 'checkout_customer_v1';

function loadSavedCustomer() {
  try {
    const raw = localStorage.getItem(CUSTOMER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.name || !parsed?.phone || !parsed?.address) return null;
    return parsed;
  } catch { return null; }
}
function saveCustomer({ name, phone, address }) {
  try { localStorage.setItem(CUSTOMER_KEY, JSON.stringify({ name, phone, address })); } catch {}
}
function clearSavedCustomer() {
  try { localStorage.removeItem(CUSTOMER_KEY); } catch {}
}

export async function CheckoutPage() {
  const root = document.createElement('section');
  root.className = 'container-x py-10';

  const cart = getCart();
  if (cart.length === 0) {
    root.innerHTML = emptyCartHtml();
    return root;
  }

  let products, variants;
  try {
    [products, variants] = await Promise.all([
      getProductsByIds(cart.map((c) => c.productId)),
      getVariantsByIds(cart.map((c) => c.variantId).filter(Boolean)),
    ]);
  } catch (error) {
    root.innerHTML = `
      <div class="card p-8 text-center max-w-md mx-auto">
        <p class="font-semibold">Unable to load checkout</p>
        <p class="text-sm muted mt-1">${escapeHtml(userFriendlyError(error, { context: 'checkout', lang: getLang() }))}</p>
        <button type="button" data-retry class="btn btn-primary mt-5">${escapeHtml(t('tryAgain'))}</button>
      </div>`;
    root.querySelector('[data-retry]').addEventListener('click', () => location.reload());
    return root;
  }

  const byId = new Map(products.map((p) => [p.id, p]));
  const varById = new Map((variants || []).map((v) => [v.id, v]));
  const items = cart.filter((c) => byId.has(c.productId));
  if (items.length === 0) {
    clearCart();
    root.innerHTML = emptyCartHtml();
    return root;
  }

  const subtotal = items.reduce((s, it) => {
    const p = byId.get(it.productId);
    const v = it.variantId ? varById.get(it.variantId) : null;
    return s + effectiveVariantPrice(p, v) * it.qty;
  }, 0);
  trackPixel('InitiateCheckout', {
    content_ids: items.map((i) => i.productId),
    value: subtotal,
    currency: 'BDT',
  });

  const brand = getBranding();
  const zoneFee = {
    inside_dhaka:  Number(brand.delivery_charge_inside_dhaka  || 0),
    outside_dhaka: Number(brand.delivery_charge_outside_dhaka || 0),
  };
  const zoneLabel = {
    inside_dhaka:  brand.delivery_label_inside_dhaka  || t('insideDhaka'),
    outside_dhaka: brand.delivery_label_outside_dhaka || t('outsideDhaka'),
  };
  const manualPay = brand.manual_payment_config || {};
  const hasManualPay = Boolean(manualPay.enabled && (manualPay.bkash || manualPay.nagad || manualPay.rocket));

  let zone = 'inside_dhaka';
  let paymentMethod = 'cod';
  let idempotencyKey = crypto?.randomUUID?.() || `chk-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  root.innerHTML = `
    <header class="mb-8">
      <h1 class="text-3xl sm:text-4xl font-bold tracking-tight">${escapeHtml(t('checkout'))}</h1>
      <p class="muted mt-1 text-sm">${escapeHtml(t('codSubtext'))}</p>
    </header>

    <div class="grid lg:grid-cols-[1fr_360px] gap-8 items-start">
      <form data-form class="card p-5 sm:p-6 space-y-5" novalidate>
        <h2 class="font-semibold text-lg">Delivery details</h2>

        <div>
          <label class="label" for="c-name">Name <span style="color:#b91c1c">*</span></label>
          <input id="c-name" data-name class="input" maxlength="80" required autocomplete="name" />
          <p data-err-name class="text-xs mt-1 hidden" style="color:#b91c1c"></p>
        </div>
        <div>
          <label class="label" for="c-phone">${escapeHtml(t('phoneLabel'))} <span style="color:#b91c1c">*</span></label>
          <input id="c-phone" data-phone class="input" maxlength="16" required
                 inputmode="tel" autocomplete="tel" placeholder="01XXXXXXXXX" />
          <p data-err-phone class="text-xs mt-1 hidden" style="color:#b91c1c"></p>
        </div>
        <div>
          <label class="label" for="c-address">Address <span style="color:#b91c1c">*</span></label>
          <textarea id="c-address" data-address class="input" rows="3" required
                    autocomplete="street-address" placeholder="House, road, area, district"></textarea>
          <p data-err-address class="text-xs mt-1 hidden" style="color:#b91c1c"></p>
        </div>

        <div>
          <span class="label">Delivery zone <span style="color:#b91c1c">*</span></span>
          <div class="grid grid-cols-2 gap-2" data-zones>
            ${zoneOption('inside_dhaka',  zoneLabel.inside_dhaka,  zoneFee.inside_dhaka,  true)}
            ${zoneOption('outside_dhaka', zoneLabel.outside_dhaka, zoneFee.outside_dhaka, false)}
          </div>
        </div>

        ${hasManualPay ? `
          <div class="pt-2 border-t space-y-3" style="border-color:var(--color-border)">
            <span class="label">${escapeHtml(t('paymentMethod'))}</span>
            <div class="space-y-2 text-sm" data-pay-methods>
              <label class="flex items-center gap-2.5 p-3 rounded-md cursor-pointer" style="border:1px solid var(--color-border)">
                <input type="radio" name="pay_method" value="cod" checked />
                <span>${escapeHtml(t('codOption'))}</span>
              </label>
              ${manualPay.bkash ? `<label class="flex items-center gap-2.5 p-3 rounded-md cursor-pointer" style="border:1px solid var(--color-border)"><input type="radio" name="pay_method" value="bkash_manual" /><span>bKash — <strong class="font-mono">${escapeHtml(manualPay.bkash)}</strong></span></label>` : ''}
              ${manualPay.nagad ? `<label class="flex items-center gap-2.5 p-3 rounded-md cursor-pointer" style="border:1px solid var(--color-border)"><input type="radio" name="pay_method" value="nagad_manual" /><span>Nagad — <strong class="font-mono">${escapeHtml(manualPay.nagad)}</strong></span></label>` : ''}
              ${manualPay.rocket ? `<label class="flex items-center gap-2.5 p-3 rounded-md cursor-pointer" style="border:1px solid var(--color-border)"><input type="radio" name="pay_method" value="rocket_manual" /><span>Rocket — <strong class="font-mono">${escapeHtml(manualPay.rocket)}</strong></span></label>` : ''}
            </div>
            <div data-manual-fields class="hidden p-4 rounded-lg space-y-3" style="background:var(--color-bg);border:1px solid var(--color-border)">
              ${manualPay.instruction ? `<p class="text-xs muted">${escapeHtml(manualPay.instruction)}</p>` : ''}
              <div class="grid sm:grid-cols-2 gap-3">
                <div>
                  <label class="label" for="c-pay-sender">${escapeHtml(t('senderPhone'))} *</label>
                  <input id="c-pay-sender" data-pay-sender class="input" maxlength="16" placeholder="01XXXXXXXXX" />
                </div>
                <div>
                  <label class="label" for="c-pay-amt">${escapeHtml(t('advanceAmount'))} *</label>
                  <input id="c-pay-amt" data-pay-amt type="number" min="1" step="1" class="input" placeholder="e.g. 100" />
                </div>
              </div>
              <div>
                <label class="label" for="c-pay-trx">${escapeHtml(t('trxId'))} *</label>
                <input id="c-pay-trx" data-pay-trx class="input font-mono uppercase" maxlength="64" placeholder="e.g. BKH9X2A1LP" />
              </div>
              <p class="text-xs muted">${escapeHtml(t('verifyPendingNote'))}</p>
              <p data-err-payment class="text-xs hidden" style="color:#b91c1c"></p>
            </div>
          </div>
        ` : ''}

        <div>
          <label class="label" for="c-note">Note (optional)</label>
          <textarea id="c-note" data-note class="input" rows="2" maxlength="500"
                    placeholder="Anything we should know about your order"></textarea>
        </div>

        <div class="pt-2 flex justify-end">
          <button data-submit type="submit" class="btn btn-primary">${escapeHtml(t('placeOrder'))}</button>
        </div>
      </form>

      <aside class="card p-5 sm:p-6 lg:sticky lg:top-20">
        <div class="text-sm font-semibold">Order summary</div>
        <ul class="mt-4 space-y-2 text-sm">
          ${items.map((it) => {
            const p = byId.get(it.productId);
            const v = it.variantId ? varById.get(it.variantId) : null;
            const lbl = v?.label || it.variantLabel || '';
            return `<li class="flex justify-between gap-3">
              <span class="line-clamp-1">${escapeHtml(p.name)}${lbl ? ` (${escapeHtml(lbl)})` : ''} × ${it.qty}</span>
              <span class="font-medium shrink-0">${formatPrice(effectiveVariantPrice(p, v) * it.qty)}</span>
            </li>`;
          }).join('')}
        </ul>
        <div class="mt-4 pt-4 border-t" style="border-color:var(--color-border)">
          <label class="label" for="c-promo">${escapeHtml(t('promoCode'))}</label>
          <div class="flex gap-2">
            <input id="c-promo" data-promo class="input" maxlength="40" placeholder="Enter code" autocomplete="off" />
            <button type="button" data-promo-apply class="btn btn-ghost shrink-0">${escapeHtml(t('apply'))}</button>
          </div>
          <p data-promo-msg class="text-xs mt-1 hidden"></p>
        </div>
        <dl class="mt-4 pt-4 border-t space-y-2 text-sm" style="border-color:var(--color-border)">
          <div class="flex justify-between"><dt class="muted">${escapeHtml(t('subtotal'))}</dt><dd>${formatPrice(subtotal)}</dd></div>
          <div class="flex justify-between hidden" data-discount-row>
            <dt class="muted">${escapeHtml(t('discount'))}<span data-discount-code></span>
              <button type="button" data-promo-remove class="ml-1 text-xs underline" style="color:var(--color-primary)">remove</button>
            </dt>
            <dd>− <span data-discount-amt>0</span></dd>
          </div>
          <div class="flex justify-between"><dt class="muted">${escapeHtml(t('delivery'))} (<span data-zone-label>${escapeHtml(zoneLabel.inside_dhaka)}</span>)</dt>
            <dd data-charge-amt>${formatPrice(zoneFee.inside_dhaka)}</dd></div>
        </dl>
        <div class="mt-4 pt-4 border-t flex justify-between items-baseline divider" style="border-color:var(--color-border)">
          <span class="font-semibold">${escapeHtml(t('total'))}</span>
          <span class="text-xl font-semibold" style="color:var(--color-primary)" data-total>
            ${formatPrice(subtotal + zoneFee.inside_dhaka)}
          </span>
        </div>
        <a href="/cart" class="block text-center text-xs muted hover:underline mt-4">← Back to cart</a>
      </aside>
    </div>
  `;

  const form    = root.querySelector('[data-form]');
  const nameEl  = root.querySelector('[data-name]');
  const phoneEl = root.querySelector('[data-phone]');
  const addrEl  = root.querySelector('[data-address]');
  const noteEl  = root.querySelector('[data-note]');
  const submitBtn = root.querySelector('[data-submit]');

  const zonesEl       = root.querySelector('[data-zones]');
  const zoneLabelEl   = root.querySelector('[data-zone-label]');
  const chargeAmtEl   = root.querySelector('[data-charge-amt]');
  const totalEl       = root.querySelector('[data-total]');
  const promoInput    = root.querySelector('[data-promo]');
  const promoApplyBtn = root.querySelector('[data-promo-apply]');
  const promoRemoveBtn = root.querySelector('[data-promo-remove]');
  const promoMsgEl    = root.querySelector('[data-promo-msg]');
  const discountRow   = root.querySelector('[data-discount-row]');
  const discountAmt   = root.querySelector('[data-discount-amt]');
  const discountCode  = root.querySelector('[data-discount-code]');
  const manualFields  = root.querySelector('[data-manual-fields]');
  const paySenderEl   = root.querySelector('[data-pay-sender]');
  const payAmtEl      = root.querySelector('[data-pay-amt]');
  const payTrxEl      = root.querySelector('[data-pay-trx]');

  let promo = null;

  function paintTotals() {
    zonesEl.querySelectorAll('[data-zone]').forEach((el) => {
      const active = el.dataset.zone === zone;
      el.style.borderColor = active ? 'var(--color-primary)' : 'var(--color-border)';
      el.style.background = active ? 'var(--color-primary-soft)' : 'var(--color-surface)';
      el.querySelector('[data-radio]').style.background = active ? 'var(--color-primary)' : 'transparent';
      el.querySelector('[data-radio]').style.borderColor = active ? 'var(--color-primary)' : 'var(--color-border)';
    });
    zoneLabelEl.textContent = zoneLabel[zone];
    chargeAmtEl.textContent = formatPrice(zoneFee[zone]);
    const discount = promo?.discount || 0;
    if (discount > 0) {
      discountRow.classList.remove('hidden');
      discountAmt.textContent = formatPrice(discount);
      discountCode.textContent = promo?.code ? ` (${promo.code})` : '';
    } else {
      discountRow.classList.add('hidden');
    }
    totalEl.textContent = formatPrice(Math.max(0, subtotal + zoneFee[zone] - discount));
  }

  zonesEl.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-zone]');
    if (!btn) return;
    zone = btn.dataset.zone;
    paintTotals();
  });

  root.querySelectorAll('input[name="pay_method"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      paymentMethod = radio.value;
      if (manualFields) {
        manualFields.classList.toggle('hidden', paymentMethod === 'cod');
      }
    });
  });

  paintTotals();

  // Fix: was calling undefined `paintZones()` — now calls `paintTotals()` cleanly!
  let prefilledFromProfile = false;
  if (isCustomerLoggedIn()) {
    try {
      const prof = await fetchCustomerProfile();
      if (prof) {
        if (prof.full_name) nameEl.value = prof.full_name;
        if (prof.phone)     phoneEl.value = normaliseBdPhone(prof.phone);
        if (prof.address)   addrEl.value = prof.address;
        if (prof.delivery_zone === 'inside_dhaka' || prof.delivery_zone === 'outside_dhaka') {
          zone = prof.delivery_zone;
          paintTotals();
        }
        prefilledFromProfile = true;
      }
    } catch {}
  }

  if (!prefilledFromProfile) {
    const saved = loadSavedCustomer();
    if (saved) {
      setTimeout(async () => {
        if (!root.isConnected) return;
        const ok = await confirmDialog({
          title: 'Use saved details?',
          message: `We found delivery info from a previous order — ${saved.name}, ${saved.phone}. Fill it in?`,
          confirmText: 'Yes, use these',
          cancelText: 'No, I’ll type',
        });
        if (ok) {
          nameEl.value = saved.name;
          phoneEl.value = normaliseBdPhone(saved.phone);
          addrEl.value = saved.address;
        } else {
          clearSavedCustomer();
        }
      }, 60);
    }
  }

  function setPromoMsg(text, ok) {
    if (!text) {
      promoMsgEl.classList.add('hidden');
      promoMsgEl.textContent = '';
      return;
    }
    promoMsgEl.textContent = text;
    promoMsgEl.style.color = ok ? '#166534' : '#b91c1c';
    promoMsgEl.classList.remove('hidden');
  }

  promoApplyBtn.addEventListener('click', async () => {
    const code = promoInput.value.trim();
    if (!code) return;
    promoApplyBtn.disabled = true;
    promoApplyBtn.textContent = 'Checking…';
    try {
      const result = await validateCode({ code, subtotal });
      if (result.valid) {
        promo = { code, discount: result.discountAmount };
        setPromoMsg(`Applied — you save ${formatPrice(result.discountAmount)}.`, true);
        promoInput.disabled = true;
      } else {
        promo = null;
        setPromoMsg(result.message, false);
      }
    } finally {
      promoApplyBtn.disabled = false;
      promoApplyBtn.textContent = t('apply');
      paintTotals();
    }
  });

  promoRemoveBtn.addEventListener('click', () => {
    promo = null;
    promoInput.disabled = false;
    promoInput.value = '';
    setPromoMsg(null);
    paintTotals();
  });

  function showError(field, msg) {
    const el = root.querySelector(`[data-err-${field}]`);
    if (!el) return;
    if (msg) {
      el.textContent = msg;
      el.classList.remove('hidden');
    } else {
      el.textContent = '';
      el.classList.add('hidden');
    }
  }

  function validate() {
    let ok = true;
    ['name', 'phone', 'address', 'payment'].forEach((f) => showError(f, null));

    if (nameEl.value.trim().length < 2) {
      showError('name', 'Please enter your full name.');
      ok = false;
    }
    const normPhone = normaliseBdPhone(phoneEl.value);
    if (!isValidBdPhone(normPhone, { strictBd: false })) {
      showError('phone', 'Please enter a valid 11-digit mobile number (e.g. 017XXXXXXXX).');
      ok = false;
    } else {
      phoneEl.value = normPhone;
    }
    if (addrEl.value.trim().length < 5) {
      showError('address', 'Please enter your full delivery address.');
      ok = false;
    }
    if (paymentMethod !== 'cod') {
      const sender = normaliseBdPhone(paySenderEl?.value || '');
      const trx = (payTrxEl?.value || '').trim();
      const amt = Number(payAmtEl?.value || 0);
      if (!isValidBdPhone(sender, { strictBd: false })) {
        showError('payment', 'Please enter the sender mobile number (11 digits).');
        ok = false;
      } else if (trx.length < 4) {
        showError('payment', 'Please enter the Transaction ID (TrxID).');
        ok = false;
      } else if (!(amt > 0)) {
        showError('payment', 'Please enter the amount sent.');
        ok = false;
      }
    }
    return ok;
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!validate()) return;

    submitBtn.disabled = true;
    submitBtn.textContent = t('placingOrder');
    try {
      const result = await placeOrder(
        {
          name: nameEl.value,
          phone: phoneEl.value,
          address: addrEl.value,
          note: noteEl.value,
          deliveryZone: zone,
          discountCode: promo?.code || null,
          paymentMethod,
          paymentSender: paymentMethod !== 'cod' ? normaliseBdPhone(paySenderEl?.value) : null,
          paymentTrxId:  paymentMethod !== 'cod' ? (payTrxEl?.value || '').trim().toUpperCase() : null,
          advanceAmount: paymentMethod !== 'cod' ? Number(payAmtEl?.value || 0) : 0,
        },
        items.map((it) => ({ productId: it.productId, variantId: it.variantId || null, qty: it.qty })),
        { idempotencyKey }
      );
      saveCustomer({
        name: nameEl.value.trim(),
        phone: normaliseBdPhone(phoneEl.value),
        address: addrEl.value.trim(),
      });
      pushRecentOrder({
        orderNumber: result.order_number,
        trackingToken: result.tracking_token,
        totalAmount: result.total_amount,
      });
      const eventId = `ord-${result.order_number}`;
      track('order_placed', {
        meta: { order_number: result.order_number, total: result.total_amount ?? null, items: items.length },
      });
      trackPixel('Purchase', {
        value: result.total_amount ?? subtotal,
        currency: 'BDT',
        content_ids: items.map((i) => i.productId),
      }, { eventID: eventId });
      fireServerPurchaseCapi({
        orderNumber: result.order_number,
        trackingToken: result.tracking_token,
        eventId,
      });
      flushAnalytics();
      clearCart();
      const qs = result.tracking_token
        ? `?t=${encodeURIComponent(result.tracking_token)}&fresh=1`
        : '?fresh=1';
      navigate(`/order/${encodeURIComponent(result.order_number)}${qs}`);
    } catch (err) {
      showToast(err.message || 'Could not place order', { variant: 'error' });
      if (err.code === 'phone') showError('phone', err.message);
      if (err.code === 'name') showError('name', err.message);
      if (err.code === 'address') showError('address', err.message);
      if (err.code === 'payment') showError('payment', err.message);
      if (err.code === 'discount') {
        promo = null;
        promoInput.disabled = false;
        setPromoMsg(err.message, false);
        paintTotals();
      }
      // Keep the SAME idempotencyKey on network errors so retry is safe; refresh on validation errors.
      if (err.code !== 'network') {
        idempotencyKey = crypto?.randomUUID?.() || `chk-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      }
      submitBtn.disabled = false;
      submitBtn.textContent = t('placeOrder');
    }
  });

  return root;
}

function emptyCartHtml() {
  return `
    <div class="text-center py-20">
      <h1 class="text-2xl font-bold tracking-tight">Your cart is empty</h1>
      <p class="muted mt-2">Add something before checking out.</p>
      <a href="/products" class="btn btn-primary mt-6">${escapeHtml(t('browseAll'))}</a>
    </div>`;
}

function zoneOption(value, label, fee, defaultActive) {
  return `
    <button type="button" data-zone="${escapeHtml(value)}"
            class="text-left p-3 rounded-md transition flex items-start gap-3"
            style="border:1px solid ${defaultActive ? 'var(--color-primary)' : 'var(--color-border)'};
                   background:${defaultActive ? 'var(--color-primary-soft)' : 'var(--color-surface)'}">
      <span data-radio class="shrink-0 mt-0.5 inline-block w-4 h-4 rounded-full"
            style="border:2px solid ${defaultActive ? 'var(--color-primary)' : 'var(--color-border)'};
                   background:${defaultActive ? 'var(--color-primary)' : 'transparent'}"></span>
      <span class="flex-1 min-w-0">
        <span class="block text-sm font-medium">${escapeHtml(label)}</span>
        <span class="block text-xs muted mt-0.5">${formatPrice(fee)}</span>
      </span>
    </button>
  `;
}
