import { supabase } from '../../services/supabase.js';
import { getFlags, refreshBranding, _setCachedFlags } from '../../services/branding.js';
import { showToast } from '../../components/toast.js';
import { escapeHtml } from '../../lib/dom.js';

const FLAG_SCHEMA = [
  {
    key: 'show_stock',
    title: 'Show exact stock quantity on the public site',
    description:
      'When ON, customers see numbers like "30 in stock" and "Only 3 left". ' +
      'When OFF, they only see "In stock" / "Low stock" without the count.',
  },
  {
    key: 'show_sold',
    title: 'Show "sold" counter on the public site',
    description:
      'When ON, the sold count appears on product cards and detail pages. ' +
      'Products with a sold count of 0 never display this regardless.',
  },
  {
    key: 'show_route_loader',
    title: 'Show top progress bar during page transitions',
    description:
      'When ON, a thin animated bar appears at the top of the page while the next page loads.',
  },
  {
    key: 'enable_customer_accounts',
    title: 'Enable customer accounts & sign-in (optional)',
    description:
      'OFF by default for fast guest-first Facebook commerce checkout. Turn ON only if you want ' +
      'customers to register accounts and sign in to view order history.',
  },
];

export async function AdminSiteSettings() {
  const root = document.createElement('section');
  root.className = 'p-6 sm:p-8 max-w-2xl';

  // Fetch fresh settings from DB so edits made in another tab are never stale.
  const { brand, flags } = await refreshBranding();
  const mp = brand.manual_payment_config || { enabled: false, bkash: '', nagad: '', rocket: '', instruction: '' };

  root.innerHTML = `
    <header class="mb-6">
      <h1 class="text-2xl sm:text-3xl font-bold tracking-tight">Site settings</h1>
      <p class="muted text-sm mt-1">
        Storefront flags, language, Facebook Pixel, manual advance payments, and order policies.
      </p>
    </header>

    <div data-list class="space-y-3"></div>

    <!-- Storefront language & Facebook Pixel -->
    <div class="mt-8 card p-5 sm:p-6">
      <h2 class="font-semibold text-lg">Localization &amp; Marketing</h2>
      <p class="muted text-sm mt-1">Default storefront language and optional Meta / Facebook Pixel tracking.</p>
      <form data-marketing-form class="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label class="label" for="sf-lang">Default storefront language</label>
          <select id="sf-lang" data-sf-lang class="input">
            <option value="en" ${(brand.storefront_lang || 'en') === 'en' ? 'selected' : ''}>English (EN)</option>
            <option value="bn" ${brand.storefront_lang === 'bn' ? 'selected' : ''}>বাংলা (Bangla)</option>
          </select>
          <p class="text-xs muted mt-1">Visitors can still toggle বাং / EN in the header.</p>
        </div>
        <div>
          <label class="label" for="fb-pixel">Facebook Pixel ID</label>
          <input id="fb-pixel" data-fb-pixel class="input font-mono text-sm" maxlength="32"
                 placeholder="e.g. 123456789012345"
                 value="${escapeHtml(brand.fb_pixel_id || '')}" />
          <p class="text-xs muted mt-1">Tracks PageView, ViewContent, AddToCart, InitiateCheckout, and Purchase.</p>
        </div>
        <div class="sm:col-span-2 flex justify-end">
          <button type="submit" class="btn btn-primary">Save localization &amp; pixel</button>
        </div>
      </form>
    </div>

    <!-- Manual Advance Payment (bKash / Nagad / Rocket) -->
    <div class="mt-8 card p-5 sm:p-6">
      <h2 class="font-semibold text-lg">Manual Advance Payment (bKash / Nagad / Rocket)</h2>
      <p class="muted text-sm mt-1">
        Allow customers to send advance payment (or delivery charge) and submit their TrxID at checkout.
        Payments always stay <strong>Pending Verification</strong> until you confirm them in Orders.
      </p>
      <form data-payment-form class="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
        <label class="sm:col-span-2 inline-flex items-center gap-3 cursor-pointer">
          <input data-mp-enabled type="checkbox" class="peer sr-only" ${mp.enabled ? 'checked' : ''} />
          <span class="block w-11 h-6 rounded-full transition relative" style="background:var(--color-border)">
            <span class="absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow-sm transition" data-mp-dot></span>
          </span>
          <span class="text-sm font-medium">Enable manual advance payment option at checkout</span>
        </label>
        <div>
          <label class="label" for="mp-bkash">bKash number</label>
          <input id="mp-bkash" data-mp-bkash class="input font-mono text-sm" maxlength="32"
                 placeholder="01XXXXXXXXX (Personal / Merchant)"
                 value="${escapeHtml(mp.bkash || '')}" />
        </div>
        <div>
          <label class="label" for="mp-nagad">Nagad number</label>
          <input id="mp-nagad" data-mp-nagad class="input font-mono text-sm" maxlength="32"
                 placeholder="01XXXXXXXXX"
                 value="${escapeHtml(mp.nagad || '')}" />
        </div>
        <div>
          <label class="label" for="mp-rocket">Rocket number</label>
          <input id="mp-rocket" data-mp-rocket class="input font-mono text-sm" maxlength="32"
                 placeholder="01XXXXXXXXX"
                 value="${escapeHtml(mp.rocket || '')}" />
        </div>
        <div class="sm:col-span-2">
          <label class="label" for="mp-instr">Checkout instruction for customers</label>
          <textarea id="mp-instr" data-mp-instr class="input text-sm" rows="2" maxlength="300"
                    placeholder="Send delivery charge or full amount via Send Money and enter your TrxID below.">${escapeHtml(mp.instruction || '')}</textarea>
        </div>
        <div class="sm:col-span-2 flex justify-end">
          <button type="submit" class="btn btn-primary">Save payment settings</button>
        </div>
      </form>
    </div>

    <!-- Top contact bar -->
    <div class="mt-8 card p-5 sm:p-6">
      <h2 class="font-semibold text-lg">Top contact bar</h2>
      <p class="muted text-sm mt-1">
        Strip rendered above the header. Show a phone number and a WhatsApp / chat CTA button.
      </p>
      <form data-topbar-form class="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
        <label class="sm:col-span-2 inline-flex items-center gap-3 cursor-pointer">
          <input data-tb-enabled type="checkbox" class="peer sr-only"
                 ${brand.top_bar_enabled ? 'checked' : ''} />
          <span class="block w-11 h-6 rounded-full transition relative"
                style="background:var(--color-border)">
            <span class="absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow-sm transition"
                  data-tb-dot></span>
          </span>
          <span class="text-sm font-medium">Show top bar</span>
        </label>
        <div>
          <label class="label" for="tb-phone">Phone / WhatsApp number</label>
          <input id="tb-phone" data-tb-phone class="input" maxlength="32"
                 placeholder="01XXXXXXXXX"
                 value="${escapeHtml(brand.top_bar_phone || '')}" />
        </div>
        <div>
          <label class="label" for="tb-label">Button label</label>
          <input id="tb-label" data-tb-label class="input" maxlength="40"
                 placeholder="CLICK FOR WHATSAPP"
                 value="${escapeHtml(brand.top_bar_button_label || '')}" />
        </div>
        <div class="sm:col-span-2">
          <label class="label" for="tb-url">Button URL</label>
          <input id="tb-url" data-tb-url type="url" class="input" maxlength="500"
                 placeholder="https://wa.me/8801XXXXXXXXX"
                 value="${escapeHtml(brand.top_bar_button_url || '')}" />
          <p class="text-xs muted mt-1">Opens in a new tab. Leave button label/URL blank to hide the button.</p>
        </div>
        <div class="sm:col-span-2 flex justify-end">
          <button type="submit" class="btn btn-primary">Save top bar</button>
        </div>
      </form>
    </div>

    <!-- Catalog -->
    <div class="mt-8 card p-5 sm:p-6">
      <h2 class="font-semibold text-lg">Catalog</h2>
      <p class="muted text-sm mt-1">Pagination on the public products page.</p>
      <form data-catalog-form class="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label class="label" for="ppp">Products per page</label>
          <input id="ppp" data-ppp type="number" min="4" max="200"
                 class="input"
                 value="${escapeHtml(String(brand.products_per_page ?? 12))}" />
          <p class="text-xs muted mt-1">Between 4 and 200.</p>
        </div>
        <div class="sm:col-span-2 flex justify-end">
          <button type="submit" class="btn btn-primary">Save catalog</button>
        </div>
      </form>
    </div>

    <!-- Order policy -->
    <div class="mt-8 card p-5 sm:p-6">
      <h2 class="font-semibold text-lg">Order policy</h2>
      <p class="muted text-sm mt-1">
        Stock reservation window, rate limits, and delivery charges applied at checkout.
      </p>
      <form data-orders-form class="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label class="label" for="res-hours">COD stock reservation (hours)</label>
          <input id="res-hours" data-res-hours type="number" min="1" max="168"
                 class="input"
                 value="${escapeHtml(String(brand.order_reservation_hours ?? 24))}" />
          <p class="text-xs muted mt-1">Unconfirmed pending orders release stock automatically after this window (default 24h).</p>
        </div>
        <div>
          <label class="label" for="msg-limit">Order chat message limit</label>
          <input id="msg-limit" data-msg-limit type="number" min="0" max="100"
                 class="input"
                 value="${escapeHtml(String(brand.order_message_limit ?? 10))}" />
          <p class="text-xs muted mt-1">Set to 0 to disable order chat entirely.</p>
        </div>
        <div>
          <label class="label" for="rl-count">Max orders per phone</label>
          <input id="rl-count" data-rate-count type="number" min="1" max="100"
                 class="input"
                 value="${escapeHtml(String(brand.order_rate_limit_count ?? 5))}" />
        </div>
        <div>
          <label class="label" for="rl-mins">Within (minutes)</label>
          <input id="rl-mins" data-rate-mins type="number" min="1" max="1440"
                 class="input"
                 value="${escapeHtml(String(brand.order_rate_limit_minutes ?? 15))}" />
        </div>

        <div class="sm:col-span-2 pt-2 border-t" style="border-color:var(--color-border)">
          <div class="text-sm font-medium mb-1">Inside-Dhaka zone</div>
        </div>
        <div>
          <label class="label" for="lbl-in">Label</label>
          <input id="lbl-in" data-label-inside type="text" maxlength="60"
                 class="input"
                 value="${escapeHtml(brand.delivery_label_inside_dhaka || 'Inside Dhaka')}" />
        </div>
        <div>
          <label class="label" for="dc-in">Charge (৳)</label>
          <input id="dc-in" data-inside type="number" min="0" step="0.01"
                 class="input"
                 value="${escapeHtml(String(brand.delivery_charge_inside_dhaka ?? 60))}" />
        </div>

        <div class="sm:col-span-2 pt-2 border-t" style="border-color:var(--color-border)">
          <div class="text-sm font-medium mb-1">Outside-Dhaka zone</div>
        </div>
        <div>
          <label class="label" for="lbl-out">Label</label>
          <input id="lbl-out" data-label-outside type="text" maxlength="60"
                 class="input"
                 value="${escapeHtml(brand.delivery_label_outside_dhaka || 'Outside Dhaka')}" />
        </div>
        <div>
          <label class="label" for="dc-out">Charge (৳)</label>
          <input id="dc-out" data-outside type="number" min="0" step="0.01"
                 class="input"
                 value="${escapeHtml(String(brand.delivery_charge_outside_dhaka ?? 130))}" />
        </div>

        <div class="sm:col-span-2 pt-2 border-t" style="border-color:var(--color-border)">
          <label class="label" for="reset-url">Forgot-password contact link</label>
          <input id="reset-url" data-reset-url type="url" maxlength="500"
                 class="input"
                 placeholder="https://wa.me/8801XXXXXXXXX?text=I%20forgot%20my%20password"
                 value="${escapeHtml(brand.password_reset_url || '')}" />
        </div>

        <div class="sm:col-span-2 flex justify-end">
          <button type="submit" class="btn btn-primary">Save order policy</button>
        </div>
      </form>
    </div>
  `;

  const list = root.querySelector('[data-list]');
  for (const flag of FLAG_SCHEMA) {
    list.appendChild(toggleRow(flag, !!flags[flag.key]));
  }

  /* Localization & Marketing form */
  const mktForm = root.querySelector('[data-marketing-form]');
  mktForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const storefront_lang = mktForm.querySelector('[data-sf-lang]').value === 'bn' ? 'bn' : 'en';
    const fb_pixel_id = mktForm.querySelector('[data-fb-pixel]').value.trim().replace(/\D/g, '');
    const btn = mktForm.querySelector('button[type="submit"]');
    btn.disabled = true; btn.textContent = 'Saving…';
    try {
      const { error } = await supabase
        .from('settings')
        .update({ storefront_lang, fb_pixel_id })
        .eq('id', 1);
      if (error) throw error;
      await refreshBranding();
      showToast('Localization & Pixel saved', { variant: 'success' });
    } catch (err) {
      showToast(err.message || 'Save failed', { variant: 'error' });
    } finally {
      btn.disabled = false; btn.textContent = 'Save localization & pixel';
    }
  });

  /* Manual payment form */
  const payForm = root.querySelector('[data-payment-form]');
  const mpCb    = payForm.querySelector('[data-mp-enabled]');
  const mpDot   = payForm.querySelector('[data-mp-dot]');
  const mpTrack = mpDot.parentElement;
  function paintMp() {
    mpTrack.style.background = mpCb.checked ? 'var(--color-primary)' : 'var(--color-border)';
    mpDot.style.transform = mpCb.checked ? 'translateX(20px)' : 'translateX(0)';
  }
  paintMp();
  mpCb.addEventListener('change', paintMp);
  payForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const manual_payment_config = {
      enabled:     mpCb.checked,
      bkash:       payForm.querySelector('[data-mp-bkash]').value.trim(),
      nagad:       payForm.querySelector('[data-mp-nagad]').value.trim(),
      rocket:      payForm.querySelector('[data-mp-rocket]').value.trim(),
      instruction: payForm.querySelector('[data-mp-instr]').value.trim(),
    };
    const btn = payForm.querySelector('button[type="submit"]');
    btn.disabled = true; btn.textContent = 'Saving…';
    try {
      const { error } = await supabase
        .from('settings')
        .update({ manual_payment_config })
        .eq('id', 1);
      if (error) throw error;
      await refreshBranding();
      showToast('Manual payment settings saved', { variant: 'success' });
    } catch (err) {
      showToast(err.message || 'Save failed', { variant: 'error' });
    } finally {
      btn.disabled = false; btn.textContent = 'Save payment settings';
    }
  });

  /* Top bar form */
  const tbForm = root.querySelector('[data-topbar-form]');
  const tbCb   = tbForm.querySelector('[data-tb-enabled]');
  const tbDot  = tbForm.querySelector('[data-tb-dot]');
  const tbTrack = tbDot.parentElement;
  function paintTb() {
    tbTrack.style.background = tbCb.checked ? 'var(--color-primary)' : 'var(--color-border)';
    tbDot.style.transform = tbCb.checked ? 'translateX(20px)' : 'translateX(0)';
  }
  paintTb();
  tbCb.addEventListener('change', paintTb);
  tbForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = tbForm.querySelector('button[type="submit"]');
    btn.disabled = true; btn.textContent = 'Saving…';
    try {
      const { error } = await supabase
        .from('settings')
        .update({
          top_bar_enabled:      tbCb.checked,
          top_bar_phone:        tbForm.querySelector('[data-tb-phone]').value.trim() || null,
          top_bar_button_label: tbForm.querySelector('[data-tb-label]').value.trim() || null,
          top_bar_button_url:   tbForm.querySelector('[data-tb-url]').value.trim() || null,
        })
        .eq('id', 1);
      if (error) throw error;
      await refreshBranding();
      showToast('Top bar saved', { variant: 'success' });
    } catch (err) {
      showToast(err.message || 'Save failed', { variant: 'error' });
    } finally {
      btn.disabled = false; btn.textContent = 'Save top bar';
    }
  });

  /* Catalog form */
  const catForm = root.querySelector('[data-catalog-form]');
  catForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const ppp = Math.max(4, Math.min(200, Number(catForm.querySelector('[data-ppp]').value) || 12));
    const btn = catForm.querySelector('button[type="submit"]');
    btn.disabled = true; btn.textContent = 'Saving…';
    try {
      const { error } = await supabase.from('settings').update({ products_per_page: ppp }).eq('id', 1);
      if (error) throw error;
      await refreshBranding();
      showToast('Catalog settings saved', { variant: 'success' });
    } catch (err) {
      showToast(err.message || 'Save failed', { variant: 'error' });
    } finally {
      btn.disabled = false; btn.textContent = 'Save catalog';
    }
  });

  /* Order policy form */
  const ordersForm = root.querySelector('[data-orders-form]');
  ordersForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const resHours    = Math.max(1, Math.min(168, Number(ordersForm.querySelector('[data-res-hours]').value) || 24));
    const count       = Number(ordersForm.querySelector('[data-rate-count]').value);
    const mins        = Number(ordersForm.querySelector('[data-rate-mins]').value);
    const inside      = Number(ordersForm.querySelector('[data-inside]').value);
    const outside     = Number(ordersForm.querySelector('[data-outside]').value);
    const insideLabel = ordersForm.querySelector('[data-label-inside]').value.trim();
    const outsideLabel= ordersForm.querySelector('[data-label-outside]').value.trim();
    const msgLimit    = Math.max(0, Math.min(100, Number(ordersForm.querySelector('[data-msg-limit]').value) || 0));
    const resetUrl    = (ordersForm.querySelector('[data-reset-url]').value || '').trim();
    if (count < 1 || mins < 1 || inside < 0 || outside < 0 || !insideLabel || !outsideLabel) {
      showToast('Please fill in all fields with valid values.', { variant: 'error' });
      return;
    }
    const btn = ordersForm.querySelector('button[type="submit"]');
    btn.disabled = true; btn.textContent = 'Saving…';
    try {
      const { error } = await supabase
        .from('settings')
        .update({
          order_reservation_hours:       resHours,
          order_rate_limit_count:        count,
          order_rate_limit_minutes:      mins,
          delivery_charge_inside_dhaka:  inside,
          delivery_charge_outside_dhaka: outside,
          delivery_label_inside_dhaka:   insideLabel,
          delivery_label_outside_dhaka:  outsideLabel,
          order_message_limit:           msgLimit,
          password_reset_url:            resetUrl || null,
        })
        .eq('id', 1);
      if (error) throw error;
      await refreshBranding();
      showToast('Order policy saved', { variant: 'success' });
    } catch (err) {
      showToast(err.message || 'Save failed', { variant: 'error' });
    } finally {
      btn.disabled = false; btn.textContent = 'Save order policy';
    }
  });

  return root;
}

function toggleRow(flag, initial) {
  const row = document.createElement('div');
  row.className = 'card p-5 flex items-start gap-4';

  row.innerHTML = `
    <div class="flex-1 min-w-0">
      <div class="font-medium">${escapeHtml(flag.title)}</div>
      <p class="text-sm muted mt-1 leading-relaxed">${escapeHtml(flag.description)}</p>
    </div>
    <label class="relative inline-flex shrink-0 cursor-pointer">
      <input data-toggle type="checkbox" class="sr-only peer" ${initial ? 'checked' : ''}>
      <span class="block w-11 h-6 rounded-full transition"
            style="background: var(--color-border)"></span>
      <span class="absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow-sm transition"></span>
    </label>
  `;

  const cb = row.querySelector('[data-toggle]');
  const track = row.querySelector('label > span:first-of-type');
  const dot = row.querySelector('label > span:last-of-type');
  function paint() {
    track.style.background = cb.checked ? 'var(--color-primary)' : 'var(--color-border)';
    dot.style.transform = cb.checked ? 'translateX(20px)' : 'translateX(0)';
  }
  paint();

  let inFlight = false;
  cb.addEventListener('change', async () => {
    if (inFlight) return;
    inFlight = true;
    paint();
    cb.disabled = true;

    const desired = cb.checked;
    try {
      const { data, error } = await supabase
        .from('settings')
        .update({ flags: { ...getFlags(), [flag.key]: desired } })
        .eq('id', 1)
        .select('flags')
        .single();
      if (error) throw error;
      _setCachedFlags(data.flags || {});
      showToast(desired ? 'Turned on' : 'Turned off', { variant: 'success' });
    } catch (err) {
      cb.checked = !desired;
      paint();
      showToast(err.message || 'Could not save', { variant: 'error' });
    } finally {
      cb.disabled = false;
      inFlight = false;
    }
  });

  return row;
}
