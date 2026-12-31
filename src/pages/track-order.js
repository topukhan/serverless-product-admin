import { lookupOrderStatus } from '../services/orders.js';
import { InvoiceCard } from './order-view.js';
import { getRecentOrders } from '../lib/recent-orders.js';
import { normaliseBdPhone } from '../lib/bd-phone.js';
import { escapeHtml } from '../lib/dom.js';
import { t } from '../services/i18n.js';

export async function TrackOrderPage(params) {
  const root = document.createElement('section');
  root.className = 'container-x py-12';

  const initialQ = params?.query?.q || '';
  const recent = getRecentOrders();

  root.innerHTML = `
    <div class="max-w-md mx-auto text-center">
      <div class="mx-auto w-14 h-14 rounded-full inline-flex items-center justify-center"
           style="background:var(--color-primary-soft);color:var(--color-primary)">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="11" cy="11" r="8"/><path d="M21 21l-3.5-3.5"/>
        </svg>
      </div>
      <h1 class="mt-5 text-2xl sm:text-3xl font-bold tracking-tight">${escapeHtml(t('trackOrder'))}</h1>
      <p class="muted mt-2 text-sm">${escapeHtml(t('trackSubtitle'))}</p>

      <form data-form class="mt-6 space-y-3 text-left card p-5">
        <div>
          <label class="label" for="tr-q">${escapeHtml(t('orderNumberLabel'))}</label>
          <input id="tr-q" data-q class="input" required maxlength="60"
                 placeholder="e.g. ORD-001001" value="${escapeHtml(initialQ)}" />
        </div>
        <div>
          <label class="label" for="tr-phone">${escapeHtml(t('phoneLabel'))}</label>
          <input id="tr-phone" data-phone class="input" required maxlength="16"
                 inputmode="tel" placeholder="01XXXXXXXXX" />
        </div>
        <p data-err class="text-xs hidden" style="color:#b91c1c"></p>
        <button data-submit type="submit" class="btn btn-primary w-full">${escapeHtml(t('trackButton'))}</button>
      </form>

      ${recent.length > 0 ? `
        <div class="mt-8 text-left">
          <div class="text-xs uppercase tracking-wider muted mb-2">Your recent orders on this device</div>
          <div class="flex flex-wrap gap-2" data-recent>
            ${recent.map((o) => `
              <a href="/order/${encodeURIComponent(o.orderNumber)}"
                 class="font-mono text-xs px-3 py-1.5 rounded-full transition hover:shadow-sm"
                 style="border:1px solid var(--color-border); background:var(--color-surface)">
                ${escapeHtml(o.orderNumber)}
              </a>
            `).join('')}
          </div>
        </div>
      ` : ''}

      <p class="text-xs muted mt-8">
        Phone verification protects your personal details from unauthorized access.
      </p>
    </div>
    <div data-result class="mt-10"></div>
  `;

  const form      = root.querySelector('[data-form]');
  const qInput    = root.querySelector('[data-q]');
  const phoneEl   = root.querySelector('[data-phone]');
  const errEl     = root.querySelector('[data-err]');
  const submitBtn = root.querySelector('[data-submit]');
  const resultEl  = root.querySelector('[data-result]');

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const q = qInput.value.trim();
    const phone = normaliseBdPhone(phoneEl.value);
    errEl.classList.add('hidden');
    if (!q || phone.length < 7) {
      errEl.textContent = 'Enter both your Order ID and mobile number.';
      errEl.classList.remove('hidden');
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = 'Searching…';
    try {
      const order = await lookupOrderStatus(q, phone);
      if (!order) {
        resultEl.innerHTML = '';
        errEl.textContent = 'No order matched that ID and phone number.';
        errEl.classList.remove('hidden');
      } else {
        resultEl.replaceChildren(InvoiceCard(order));
        resultEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    } catch (err) {
      errEl.textContent = err.message || 'Unable to look up order right now.';
      errEl.classList.remove('hidden');
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = t('trackButton');
    }
  });

  return root;
}
