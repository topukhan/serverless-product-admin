import {
  getAdminOrder,
  updateOrderStatus,
  verifyOrderPayment,
  updateOrderCharges,
  updateOrderTrackingId,
  updateAdminNote,
  markOrderViewed,
} from '../../services/admin-orders.js';
import { STATUS_META, ZONE_LABELS } from '../../services/orders.js';
import { getBranding } from '../../services/branding.js';
import { formatPrice } from '../../services/products.js';
import { statusBadge, paymentStatusBadge } from '../../components/status-badge.js';
import { confirmDialog } from '../../components/dialog.js';
import { showToast } from '../../components/toast.js';
import { notifyPendingChanged } from '../../components/admin-layout.js';
import { OrderChat } from '../../components/order-chat.js';
import { escapeHtml } from '../../lib/dom.js';
import { safeTelHref, safeImageSrc } from '../../lib/safe-url.js';
import { computeCodDue } from '../../integrations/courier-csv.js';
import {
  getCustomerRiskSummary,
  bookCourierParcel,
  checkCourierStatus,
  requestAiAssistant,
} from '../../services/integrations.js';
import { normaliseBdPhone } from '../../lib/bd-phone.js';

const NEXT = {
  pending:   ['approved', 'cancelled'],
  approved:  ['shipped',  'cancelled'],
  shipped:   ['delivered', 'returned'],
  delivered: ['returned'],
  cancelled: [],
  returned:  [],
  expired:   [],
};

export async function AdminOrderDetailPage(params) {
  const root = document.createElement('section');
  root.className = 'p-6 sm:p-8 max-w-4xl';

  let order;
  let customerRisk = null;
  try {
    order = await getAdminOrder(params.id);
    if (order?.customer_phone) {
      const rmap = await getCustomerRiskSummary([order.customer_phone]).catch(() => ({}));
      customerRisk = rmap[normaliseBdPhone(order.customer_phone)] || null;
    }
  } catch (err) {
    root.innerHTML = errorBox(err.message);
    return root;
  }

  if (order.status === 'pending' && !order.viewed_at) {
    setTimeout(async () => {
      await markOrderViewed(order.id);
      notifyPendingChanged();
    }, 0);
  }

  function rerender() {
    root.innerHTML = '';
    root.appendChild(renderOrder());
  }

  function renderOrder() {
    const wrap = document.createElement('div');
    const placed = new Date(order.placed_at).toLocaleString();
    const meta = STATUS_META[order.status] || STATUS_META.pending;
    const nexts = NEXT[order.status] || [];

    wrap.innerHTML = `
      <header class="mb-6 flex items-end justify-between flex-wrap gap-3 no-print">
        <div>
          <a href="/admin/orders" class="text-sm muted hover:underline">← All orders</a>
          <h1 class="mt-1 text-2xl sm:text-3xl font-bold tracking-tight font-mono">
            ${escapeHtml(order.order_number)}
          </h1>
          <p class="muted text-sm mt-1">Placed ${escapeHtml(placed)}</p>
        </div>
        <div class="flex items-center gap-2 flex-wrap">
          <button type="button" data-print-slip class="btn btn-ghost text-xs">Print packing slip</button>
          ${order.source === 'admin'
            ? `<span class="text-xs font-medium px-2 py-1 rounded-full"
                     style="background:#ede9fe;color:#5b21b6">Admin order</span>`
            : `<span class="text-xs font-medium px-2 py-1 rounded-full"
                     style="background:#e0f2fe;color:#075985">Customer order</span>`}
          ${statusBadge(order.status)}
        </div>
      </header>

      <div class="grid lg:grid-cols-[1fr_320px] gap-6 items-start no-print">
        <div class="space-y-6">
          ${customerCard(order, customerRisk)}
          ${paymentCard(order)}
          ${courierCard(order)}
          ${aiReplyCard(order)}
          ${adminNoteCard(order)}
          ${itemsCard(order)}
          ${chargesCard(order)}
          ${eventsCard(order)}
          <div data-chat-slot></div>
        </div>
        <aside class="space-y-3">
          ${actionsCard(order, nexts, meta)}
        </aside>
      </div>

      ${packingSlipMarkup(order)}
    `;

    wrap.querySelector('[data-print-slip]')?.addEventListener('click', () => window.print());

    /* Wire Direct Courier API buttons (Steadfast / Pathao) */
    wrap.querySelectorAll('[data-book-courier]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const provider = btn.dataset.bookCourier;
        const ok = await confirmDialog({
          title: `Send parcel to ${provider === 'steadfast' ? 'Steadfast' : 'Pathao'}?`,
          message: `Creates a parcel consignment for ${order.order_number} (COD due: ${formatPrice(computeCodDue(order))}) and saves the tracking code automatically.`,
          confirmText: `Book via ${provider === 'steadfast' ? 'Steadfast' : 'Pathao'}`,
        });
        if (!ok) return;
        btn.disabled = true;
        const prev = btn.textContent;
        btn.textContent = 'Booking…';
        try {
          const itemDesc = (order.items || []).map((it) => `${it.product_name}${it.variant_label ? ` (${it.variant_label})` : ''} x${it.quantity}`).join(', ');
          const itemQty = (order.items || []).reduce((s, it) => s + (Number(it.quantity) || 1), 0);
          await bookCourierParcel({
            provider,
            orderId: order.id,
            parcel: {
              order_number: order.order_number,
              recipient_name: order.customer_name,
              recipient_phone: order.customer_phone,
              recipient_address: order.customer_address,
              cod_amount: computeCodDue(order),
              item_quantity: itemQty,
              item_description: itemDesc,
              note: order.customer_note || '',
            },
            markShipped: order.status === 'approved',
          });
          showToast(`Booked via ${provider}! Tracking saved.`, { variant: 'success' });
          order = await getAdminOrder(order.id);
          notifyPendingChanged();
          rerender();
        } catch (err) {
          showToast(err.message || 'Courier booking failed', { variant: 'error' });
          btn.disabled = false;
          btn.textContent = prev;
        }
      });
    });

    wrap.querySelector('[data-refresh-courier]')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true; btn.textContent = 'Checking…';
      try {
        const res = await checkCourierStatus({
          provider: order.courier_provider,
          orderId: order.id,
          consignmentId: order.courier_consignment_id,
        });
        showToast(`Courier status: ${res.courier_status}`, { variant: 'success' });
        order = await getAdminOrder(order.id);
        rerender();
      } catch (err) {
        showToast(err.message || 'Status check failed', { variant: 'error' });
        btn.disabled = false; btn.textContent = 'Refresh status';
      }
    });

    /* Wire AI Customer Reply Draft */
    const aiReplyBtn = wrap.querySelector('[data-ai-reply-btn]');
    if (aiReplyBtn) {
      const aiScenario = wrap.querySelector('[data-ai-scenario]');
      const aiLang = wrap.querySelector('[data-ai-reply-lang]');
      const aiOutWrap = wrap.querySelector('[data-ai-reply-wrap]');
      const aiOut = wrap.querySelector('[data-ai-reply-text]');
      aiReplyBtn.addEventListener('click', async () => {
        aiReplyBtn.disabled = true; aiReplyBtn.textContent = '✨ Drafting…';
        try {
          const res = await requestAiAssistant('customer_reply', {
            order_number: order.order_number,
            customer_name: (order.customer_name || '').split(/\s+/)[0],
            status: order.status,
            payment_status: order.payment_status,
            tracking_id: order.tracking_id || '',
            scenario: aiScenario.value.trim(),
            lang: aiLang.value,
          });
          aiOut.value = res.text;
          aiOutWrap.classList.remove('hidden');
        } catch (err) {
          showToast(err.message || 'AI reply failed. Check Admin → Integrations.', { variant: 'error' });
        } finally {
          aiReplyBtn.disabled = false; aiReplyBtn.textContent = '✨ Draft reply';
        }
      });
      wrap.querySelector('[data-copy-reply]')?.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(aiOut.value);
          showToast('Reply copied for WhatsApp / Messenger!', { variant: 'success' });
        } catch {}
      });
    }

    /* Wire status transition buttons. */
    wrap.querySelectorAll('[data-action]').forEach((btn) => {
      btn.addEventListener('click', () => handleAction(btn.dataset.action));
    });

    /* Wire payment verification buttons. */
    wrap.querySelectorAll('[data-pay-action]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const nextStatus = btn.dataset.payAction;
        const ok = await confirmDialog({
          title: `Mark payment as ${nextStatus}?`,
          message: nextStatus === 'verified'
            ? 'Confirm that you have checked your bKash/Nagad/Rocket statement and received this payment.'
            : `Payment status will be updated to "${nextStatus}".`,
          confirmText: `Mark ${nextStatus}`,
          variant: nextStatus === 'rejected' ? 'danger' : 'default',
        });
        if (!ok) return;
        btn.disabled = true;
        try {
          await verifyOrderPayment({ orderId: order.id, newStatus: nextStatus });
          showToast(`Payment → ${nextStatus}`, { variant: 'success' });
          order = await getAdminOrder(order.id);
          rerender();
        } catch (err) {
          showToast(err.message || 'Payment update failed', { variant: 'error' });
          btn.disabled = false;
        }
      });
    });

    /* Wire "Edit" tracking ID button. */
    const editTrackingBtn = wrap.querySelector('[data-edit-tracking]');
    if (editTrackingBtn) {
      editTrackingBtn.addEventListener('click', async () => {
        const next = await promptTrackingId({
          title: 'Update tracking ID',
          message: 'Replace the current tracking ID. Customers will see the new value immediately.',
          initialValue: order.tracking_id || '',
          confirmText: 'Save',
        });
        if (!next || next === order.tracking_id) return;
        try {
          await updateOrderTrackingId({ orderId: order.id, trackingId: next });
          showToast('Tracking ID updated', { variant: 'success' });
          order = await getAdminOrder(order.id);
          rerender();
        } catch (err) {
          showToast(err.message || 'Update failed', { variant: 'error' });
        }
      });
    }

    /* Wire admin note form. */
    const noteForm = wrap.querySelector('[data-admin-note-form]');
    if (noteForm) {
      noteForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const ta = noteForm.querySelector('[data-admin-note]');
        const btn = noteForm.querySelector('button[type="submit"]');
        btn.disabled = true; btn.textContent = 'Saving…';
        try {
          await updateAdminNote({ orderId: order.id, note: ta.value });
          showToast('Admin note saved', { variant: 'success' });
          order = await getAdminOrder(order.id);
          rerender();
        } catch (err) {
          showToast(err.message || 'Save failed', { variant: 'error' });
          btn.disabled = false; btn.textContent = 'Save note';
        }
      });
    }

    /* Wire charges form. */
    const chargesForm = wrap.querySelector('[data-charges-form]');
    if (chargesForm) {
      chargesForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const discount = Number(chargesForm.querySelector('[data-discount]').value || 0);
        const charge = Number(chargesForm.querySelector('[data-charge]').value || 0);
        const btn = chargesForm.querySelector('button[type="submit"]');
        btn.disabled = true; btn.textContent = 'Saving…';
        try {
          await updateOrderCharges({ orderId: order.id, discount, charge });
          showToast('Charges updated', { variant: 'success' });
          order = await getAdminOrder(order.id);
          rerender();
        } catch (err) {
          showToast(err.message || 'Save failed', { variant: 'error' });
          btn.disabled = false; btn.textContent = 'Save charges';
        }
      });
    }

    const chatSlot = wrap.querySelector('[data-chat-slot]');
    if (chatSlot) {
      chatSlot.appendChild(OrderChat({
        side: 'admin',
        orderId: order.id,
        onUnreadChange: () => notifyPendingChanged(),
      }));
    }

    return wrap;
  }

  async function handleAction(action) {
    if (action === 'shipped') {
      const trackingId = await promptTrackingId();
      if (!trackingId) return;
      await applyTransition('shipped', { trackingId });
    } else if (action === 'cancelled') {
      const ok = await confirmDialog({
        title: 'Cancel this order?',
        message: 'Reserved or deducted stock will be restored to inventory. This cannot be undone.',
        confirmText: 'Cancel order',
        cancelText: 'Keep',
        variant: 'danger',
      });
      if (!ok) return;
      await applyTransition('cancelled');
    } else if (action === 'returned') {
      const restockChoice = await promptReturnRestock(order.status === 'delivered');
      if (restockChoice === null) return;
      await applyTransition('returned', { restock: restockChoice });
    } else {
      const map = {
        approved:  { title: 'Approve this order?',  message: 'Stock reservation will be converted to a confirmed sale.', confirm: 'Approve' },
        delivered: { title: 'Mark as delivered?',   message: 'Marks this order as completed.', confirm: 'Mark delivered' },
      };
      const cfg = map[action];
      const ok = await confirmDialog({
        title: cfg.title, message: cfg.message,
        confirmText: cfg.confirm, cancelText: 'Cancel',
      });
      if (!ok) return;
      await applyTransition(action);
    }
  }

  async function applyTransition(newStatus, { trackingId, restock = true } = {}) {
    try {
      await updateOrderStatus({ orderId: order.id, newStatus, trackingId, restock });
      showToast(`Status → ${newStatus}`, { variant: 'success' });
      order = await getAdminOrder(order.id);
      notifyPendingChanged();
      rerender();
    } catch (err) {
      const msg = (err.message || '').toLowerCase();
      if (msg.includes('insufficient_stock')) {
        showToast('Cannot approve — one of the items has insufficient stock.', { variant: 'error' });
      } else if (msg.includes('illegal_transition')) {
        showToast('That status change isn\'t allowed.', { variant: 'error' });
      } else {
        showToast(err.message || 'Update failed', { variant: 'error' });
      }
    }
  }

  rerender();
  return root;
}

/* ---------- Cards ---------- */

function customerCard(order, risk = null) {
  const phoneDigits = (order.customer_phone || '').replace(/\D/g, '');
  const waLink = phoneDigits ? `https://wa.me/${toBdInternational(phoneDigits)}` : null;
  const telLink = safeTelHref(order.customer_phone);

  let riskBanner = '';
  if (risk && risk.total > 0) {
    const tone = risk.risk_level === 'high'
      ? { bg: '#fef2f2', fg: '#991b1b', label: '⚠ High Repeat-Cancel Risk' }
      : risk.risk_level === 'caution'
        ? { bg: '#fffbeb', fg: '#92400e', label: 'Caution — Past Cancelled/Returned Order' }
        : risk.risk_level === 'trusted'
          ? { bg: '#f0fdf4', fg: '#166534', label: '✓ Trusted Repeat Customer' }
          : { bg: 'var(--color-bg)', fg: 'var(--color-muted)', label: 'Order History' };
    riskBanner = `
      <div class="mt-3 p-3 rounded-lg text-xs flex items-center justify-between gap-2 flex-wrap"
           style="background:${tone.bg}; color:${tone.fg}">
        <span class="font-semibold">${tone.label}</span>
        <span>${risk.total} total · ${risk.delivered} delivered · ${risk.cancelled} cancelled · ${risk.returned} returned</span>
      </div>`;
  }

  return `
    <div class="card p-5 sm:p-6">
      <h2 class="font-semibold mb-3">Customer</h2>
      <dl class="text-sm space-y-2">
        <div class="flex gap-3"><dt class="muted w-20 shrink-0">Name</dt><dd>${escapeHtml(order.customer_name)}</dd></div>
        <div class="flex gap-3">
          <dt class="muted w-20 shrink-0">Phone</dt>
          <dd class="flex-1">
            ${escapeHtml(order.customer_phone)}
            ${telLink ? `<a href="${escapeHtml(telLink)}" class="ml-3 text-xs hover:underline" style="color:var(--color-primary)">Call</a>` : ''}
            ${waLink  ? `<a href="${escapeHtml(waLink)}" target="_blank" rel="noopener noreferrer" class="ml-2 text-xs hover:underline" style="color:var(--color-primary)">WhatsApp</a>` : ''}
          </dd>
        </div>
        <div class="flex gap-3"><dt class="muted w-20 shrink-0">Address</dt><dd class="whitespace-pre-line">${escapeHtml(order.customer_address)}</dd></div>
        ${order.delivery_zone
          ? `<div class="flex gap-3"><dt class="muted w-20 shrink-0">Zone</dt><dd>${escapeHtml(zoneLabelOf(order.delivery_zone))}</dd></div>`
          : ''}
        ${order.customer_note
          ? `<div class="flex gap-3"><dt class="muted w-20 shrink-0">Note</dt><dd>${escapeHtml(order.customer_note)}</dd></div>`
          : ''}
      </dl>
      ${riskBanner}
    </div>
  `;
}

function courierCard(order) {
  const canBook = (order.status === 'approved' || order.status === 'pending') && !order.courier_consignment_id;
  return `
    <div class="card p-5 sm:p-6">
      <div class="flex items-center justify-between gap-2 mb-3 flex-wrap">
        <h2 class="font-semibold">Direct Courier Dispatch</h2>
        ${order.courier_provider
          ? `<span class="text-xs font-medium px-2 py-0.5 rounded-full uppercase" style="background:var(--color-primary-soft);color:var(--color-primary)">${escapeHtml(order.courier_provider)}</span>`
          : `<span class="text-xs muted">Not booked via API</span>`}
      </div>
      ${order.courier_consignment_id ? `
        <dl class="text-sm space-y-1.5 mb-3">
          <div class="flex justify-between gap-3"><dt class="muted">Consignment ID</dt><dd class="font-mono font-medium">${escapeHtml(order.courier_consignment_id)}</dd></div>
          <div class="flex justify-between gap-3"><dt class="muted">Courier status</dt><dd class="font-medium">${escapeHtml(order.courier_status || 'pending')}</dd></div>
        </dl>
        <button type="button" data-refresh-courier class="btn btn-ghost text-xs">Refresh status</button>
      ` : canBook ? `
        <p class="text-xs muted mb-3">Book parcel directly (configure API keys in <a href="/admin/integrations" class="underline">Integrations</a>). Approved orders automatically transition to Shipped.</p>
        <div class="flex flex-wrap gap-2">
          <button type="button" data-book-courier="steadfast" class="btn btn-primary text-xs">Send to Steadfast</button>
          <button type="button" data-book-courier="pathao" class="btn btn-ghost text-xs">Send to Pathao</button>
        </div>
      ` : `<p class="text-xs muted">Courier booking is available for pending or approved orders.</p>`}
    </div>
  `;
}

function aiReplyCard() {
  return `
    <div class="card p-5 sm:p-6 space-y-3">
      <div class="flex items-center justify-between gap-2 flex-wrap">
        <div>
          <h2 class="font-semibold">✨ AI Customer Reply Draft</h2>
          <p class="text-xs muted mt-0.5">Generate a polite WhatsApp/Messenger reply (draft only — never auto-sent).</p>
        </div>
        <select data-ai-reply-lang class="input text-xs py-1" style="width:auto">
          <option value="bn">বাংলা</option>
          <option value="en">English</option>
        </select>
      </div>
      <div class="flex gap-2 flex-wrap sm:flex-nowrap">
        <input data-ai-scenario class="input text-xs flex-1" maxlength="300"
               placeholder="Optional context (e.g. 'Customer asked when parcel will arrive' or 'Requesting 100tk delivery advance')" />
        <button type="button" data-ai-reply-btn class="btn btn-ghost text-xs shrink-0">✨ Draft reply</button>
      </div>
      <div data-ai-reply-wrap class="hidden space-y-2">
        <textarea data-ai-reply-text class="input text-sm" rows="3"></textarea>
        <div class="flex justify-end">
          <button type="button" data-copy-reply class="btn btn-primary text-xs">Copy reply</button>
        </div>
      </div>
    </div>
  `;
}

const PAYMENT_METHOD_LABELS = {
  cod: 'Cash on Delivery (COD)',
  bkash_manual: 'bKash (Manual Advance)',
  nagad_manual: 'Nagad (Manual Advance)',
  rocket_manual: 'Rocket (Manual Advance)',
};

function paymentCard(order) {
  const method = order.payment_method || 'cod';
  const isManual = method !== 'cod';
  const status = order.payment_status || 'unpaid';
  const codDue = computeCodDue(order);
  const canVerify = status === 'pending_verification' || status === 'unpaid';
  const canReject = status === 'pending_verification';
  const canRefund = status === 'verified';

  return `
    <div class="card p-5 sm:p-6">
      <div class="flex items-center justify-between gap-2 mb-3 flex-wrap">
        <h2 class="font-semibold">Payment</h2>
        ${paymentStatusBadge(status)}
      </div>
      <dl class="text-sm space-y-2">
        <div class="flex justify-between gap-3">
          <dt class="muted">Method</dt>
          <dd class="font-medium">${escapeHtml(PAYMENT_METHOD_LABELS[method] || method)}</dd>
        </div>
        ${Number(order.advance_amount) > 0 ? `
          <div class="flex justify-between gap-3">
            <dt class="muted">Submitted advance</dt>
            <dd class="font-medium">${formatPrice(order.advance_amount)}</dd>
          </div>` : ''}
        ${order.payment_sender ? `
          <div class="flex justify-between gap-3">
            <dt class="muted">Sender number</dt>
            <dd class="font-mono">${escapeHtml(order.payment_sender)}</dd>
          </div>` : ''}
        ${order.payment_trx_id ? `
          <div class="flex justify-between gap-3">
            <dt class="muted">Transaction ID (TrxID)</dt>
            <dd class="font-mono font-semibold">${escapeHtml(order.payment_trx_id)}</dd>
          </div>` : ''}
        <div class="flex justify-between gap-3 pt-2 border-t" style="border-color:var(--color-border)">
          <dt class="muted font-medium">COD due on delivery</dt>
          <dd class="font-semibold" style="color:var(--color-primary)">${formatPrice(codDue)}</dd>
        </div>
      </dl>

      ${isManual ? `
        <div class="mt-4 pt-3 border-t flex flex-wrap gap-2" style="border-color:var(--color-border)">
          ${canVerify ? `<button type="button" data-pay-action="verified" class="btn btn-primary text-xs">Verify payment</button>` : ''}
          ${canReject ? `<button type="button" data-pay-action="rejected" class="btn btn-ghost text-xs" style="color:#b91c1c">Reject TrxID</button>` : ''}
          ${canRefund ? `<button type="button" data-pay-action="refunded" class="btn btn-ghost text-xs">Mark refunded</button>` : ''}
        </div>
      ` : ''}
    </div>
  `;
}

function adminNoteCard(order) {
  const val = order.admin_note || '';
  return `
    <form data-admin-note-form class="card p-5 sm:p-6">
      <div class="flex items-center justify-between mb-2">
        <h2 class="font-semibold">Admin note</h2>
        <span class="text-[11px] muted">Internal — not shown to the customer</span>
      </div>
      <textarea data-admin-note class="input" rows="2" maxlength="500"
                placeholder="Add an internal note (visible to admins only)">${escapeHtml(val)}</textarea>
      <div class="mt-3 flex justify-end">
        <button type="submit" class="btn btn-ghost text-sm">Save note</button>
      </div>
    </form>
  `;
}

function itemsCard(order) {
  return `
    <div class="card p-5 sm:p-6">
      <h2 class="font-semibold mb-3">Items</h2>
      <table class="w-full text-sm">
        <thead class="text-xs uppercase muted tracking-wider">
          <tr class="border-b" style="border-color:var(--color-border)">
            <th class="text-left py-2 font-medium">Product</th>
            <th class="text-right py-2 font-medium">Price</th>
            <th class="text-right py-2 font-medium">Qty</th>
            <th class="text-right py-2 font-medium">Line total</th>
          </tr>
        </thead>
        <tbody>
          ${(order.items || []).map((it) => {
            const thumb = safeImageSrc(it.image_url);
            return `
            <tr class="border-b" style="border-color:var(--color-border)">
              <td class="py-2.5">
                <div class="flex items-center gap-3">
                  ${thumb
                    ? `<img src="${escapeHtml(thumb)}" alt=""
                            class="w-10 h-10 rounded object-cover shrink-0"
                            style="border:1px solid var(--color-border);background:var(--color-surface)" />`
                    : `<div class="w-10 h-10 rounded shrink-0"
                            style="border:1px solid var(--color-border);background:var(--color-surface)"></div>`}
                  <div class="min-w-0">
                    <div class="font-medium line-clamp-2">${escapeHtml(it.product_name)}</div>
                    ${it.variant_label ? `<div class="text-xs muted">${escapeHtml(it.variant_label)}</div>` : ''}
                    ${!it.product_id
                      ? `<div class="text-[11px] muted">(product removed)</div>`
                      : ''}
                  </div>
                </div>
              </td>
              <td class="py-2.5 text-right">${formatPrice(it.product_price)}</td>
              <td class="py-2.5 text-right">${it.quantity}</td>
              <td class="py-2.5 text-right font-medium">${formatPrice(it.line_total)}</td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>
    </div>
  `;
}

function chargesCard(order) {
  const editable = order.status === 'pending' || order.status === 'approved';
  return `
    <div class="card p-5 sm:p-6">
      <h2 class="font-semibold mb-3">Totals</h2>
      <dl class="text-sm space-y-2">
        <div class="flex justify-between"><dt class="muted">Subtotal</dt><dd>${formatPrice(order.subtotal)}</dd></div>
        <div class="flex justify-between"><dt class="muted">Discount${order.discount_code_info?.code ? ` <span class="font-mono">(${escapeHtml(order.discount_code_info.code)})</span>` : ''}</dt><dd>− ${formatPrice(order.discount_amount)}</dd></div>
        <div class="flex justify-between"><dt class="muted">Charge</dt><dd>${formatPrice(order.charge_amount)}</dd></div>
        <div class="flex justify-between pt-2 border-t" style="border-color:var(--color-border)">
          <dt class="font-semibold">Total</dt>
          <dd class="font-semibold" style="color:var(--color-primary)">${formatPrice(order.total_amount)}</dd>
        </div>
      </dl>
      ${editable ? `
        <form data-charges-form class="mt-5 grid grid-cols-2 gap-3">
          <div>
            <label class="label">Discount</label>
            <input data-discount type="number" min="0" step="0.01" class="input"
                   value="${escapeHtml(String(order.discount_amount))}" />
          </div>
          <div>
            <label class="label">Charge</label>
            <input data-charge type="number" min="0" step="0.01" class="input"
                   value="${escapeHtml(String(order.charge_amount))}" />
          </div>
          <div class="col-span-2 flex justify-end">
            <button type="submit" class="btn btn-primary text-sm">Save charges</button>
          </div>
        </form>
      ` : `<p class="text-xs muted mt-3">Charges are locked once an order is shipped.</p>`}
    </div>
  `;
}

function eventsCard(order) {
  const events = order.events || [];
  if (events.length === 0) return '';
  return `
    <div class="card p-5 sm:p-6">
      <h2 class="font-semibold mb-3">Status history</h2>
      <ol class="space-y-2 text-sm">
        ${events.map((ev) => `
          <li class="flex items-start gap-3">
            <span class="mt-1.5 w-2 h-2 rounded-full shrink-0"
                  style="background:var(--color-primary)"></span>
            <div class="flex-1">
              <div>
                ${ev.from_status ? `<span class="muted">${escapeHtml(ev.from_status)} → </span>` : ''}
                <span class="font-medium">${escapeHtml(ev.to_status)}</span>
              </div>
              ${ev.note ? `<div class="text-xs muted">${escapeHtml(ev.note)}</div>` : ''}
              <div class="text-[11px] muted">${new Date(ev.created_at).toLocaleString()}</div>
            </div>
          </li>
        `).join('')}
      </ol>
    </div>
  `;
}

function packingSlipMarkup(order) {
  const brand = getBranding();
  const codDue = computeCodDue(order);
  const placed = new Date(order.placed_at).toLocaleString();
  return `
    <section id="packing-slip" class="hidden print:block p-6 text-black bg-white">
      <div class="flex items-start justify-between border-b border-black pb-4 mb-4">
        <div>
          <h1 class="text-xl font-bold">${escapeHtml(brand.site_name || 'Store')}</h1>
          <p class="text-xs">Packing Slip &amp; Delivery Invoice</p>
        </div>
        <div class="text-right">
          <div class="font-mono text-lg font-bold">${escapeHtml(order.order_number)}</div>
          <div class="text-xs">${escapeHtml(placed)}</div>
        </div>
      </div>

      <div class="grid grid-cols-2 gap-4 mb-5 text-sm">
        <div>
          <div class="text-xs uppercase font-semibold">Deliver To</div>
          <div class="font-bold mt-1">${escapeHtml(order.customer_name)}</div>
          <div class="font-mono">${escapeHtml(order.customer_phone)}</div>
          <div class="whitespace-pre-line mt-1">${escapeHtml(order.customer_address)}</div>
          ${order.delivery_zone ? `<div class="text-xs mt-1">Zone: ${escapeHtml(zoneLabelOf(order.delivery_zone))}</div>` : ''}
        </div>
        <div class="text-right">
          <div class="text-xs uppercase font-semibold">Cash to Collect (COD)</div>
          <div class="text-2xl font-bold mt-1">${formatPrice(codDue)}</div>
          ${order.payment_status === 'verified' && Number(order.advance_amount) > 0
            ? `<div class="text-xs mt-1">Verified advance paid: ${formatPrice(order.advance_amount)}</div>`
            : ''}
          ${order.tracking_id ? `<div class="text-xs font-mono mt-1">Tracking: ${escapeHtml(order.tracking_id)}</div>` : ''}
        </div>
      </div>

      <table class="w-full text-sm border-collapse mb-4">
        <thead>
          <tr class="border-b border-black">
            <th class="text-left py-1.5">Item</th>
            <th class="text-right py-1.5">Qty</th>
            <th class="text-right py-1.5">Price</th>
            <th class="text-right py-1.5">Total</th>
          </tr>
        </thead>
        <tbody>
          ${(order.items || []).map((it) => `
            <tr class="border-b border-gray-300">
              <td class="py-1.5">${escapeHtml(it.product_name)}${it.variant_label ? ` (${escapeHtml(it.variant_label)})` : ''}</td>
              <td class="py-1.5 text-right">${it.quantity}</td>
              <td class="py-1.5 text-right">${formatPrice(it.product_price)}</td>
              <td class="py-1.5 text-right">${formatPrice(it.line_total)}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>

      <div class="ml-auto w-60 text-sm space-y-1">
        <div class="flex justify-between"><span>Subtotal</span><span>${formatPrice(order.subtotal)}</span></div>
        ${Number(order.discount_amount) > 0 ? `<div class="flex justify-between"><span>Discount</span><span>− ${formatPrice(order.discount_amount)}</span></div>` : ''}
        <div class="flex justify-between"><span>Delivery</span><span>${formatPrice(order.charge_amount)}</span></div>
        <div class="flex justify-between font-bold border-t border-black pt-1"><span>Order Total</span><span>${formatPrice(order.total_amount)}</span></div>
      </div>

      ${order.customer_note ? `<div class="mt-4 text-xs border-t pt-2"><strong>Customer Note:</strong> ${escapeHtml(order.customer_note)}</div>` : ''}
    </section>
  `;
}

const ACTION_CONFIG = {
  approved:  { label: 'Approve order',     hint: 'Converts reservation into a confirmed sale.', primary: true,  danger: false },
  shipped:   { label: 'Ship order',        hint: 'You\'ll be asked for a tracking ID.',        primary: true,  danger: false },
  delivered: { label: 'Mark as delivered', hint: 'Marks the order as completed.',              primary: true,  danger: false },
  cancelled: { label: 'Cancel order',      hint: 'Releases reserved or deducted stock.',       primary: false, danger: true  },
  returned:  { label: 'Mark as returned',  hint: 'Optionally restores resalable stock.',       primary: false, danger: true  },
};

function actionsCard(order, nexts) {
  if (nexts.length === 0) {
    return `
      <div class="card p-5 sm:p-6">
        <div class="text-xs uppercase muted tracking-wider">Status</div>
        <div class="mt-2">${statusBadge(order.status)}</div>
        <p class="text-xs muted mt-3">
          This order is finalised. No further actions can be taken.
        </p>
        ${order.tracking_id
          ? `<div class="mt-4 pt-4 border-t text-xs" style="border-color:var(--color-border)">
               <div class="muted">Tracking ID</div>
               <div class="font-mono mt-0.5">${escapeHtml(order.tracking_id)}</div>
             </div>`
          : ''}
      </div>`;
  }
  return `
    <div class="card p-5 sm:p-6">
      <div class="text-xs uppercase muted tracking-wider">Status</div>
      <div class="mt-2 mb-5">${statusBadge(order.status)}</div>

      ${order.status === 'pending'
        ? `<a href="/admin/orders/${encodeURIComponent(order.id)}/edit"
              class="btn btn-ghost w-full justify-center text-sm mb-4">Edit order</a>`
        : ''}

      <h2 class="font-semibold text-sm">What's next?</h2>
      <p class="muted text-xs mt-0.5 mb-4">Pick the next step for this order.</p>

      <div class="space-y-3">
        ${nexts.map((s) => actionButton(s)).join('')}
      </div>

      ${order.tracking_id
        ? `<div class="mt-5 pt-4 border-t text-xs" style="border-color:var(--color-border)">
             <div class="flex items-center justify-between">
               <span class="muted">Tracking ID</span>
               <button data-edit-tracking type="button"
                       class="text-xs hover:underline"
                       style="color:var(--color-primary)">Edit</button>
             </div>
             <div class="font-mono mt-0.5 break-all">${escapeHtml(order.tracking_id)}</div>
           </div>`
        : ''}
    </div>
  `;
}

function actionButton(next) {
  const cfg = ACTION_CONFIG[next] || { label: next, hint: '', primary: false, danger: false };
  const cls = cfg.primary ? 'btn btn-primary' : 'btn btn-ghost';
  const style = cfg.danger ? 'style="color:#b91c1c"' : '';
  return `
    <div>
      <button data-action="${next}" class="${cls} w-full justify-center text-sm" ${style}>
        ${escapeHtml(cfg.label)}
      </button>
      <p class="text-[11px] muted mt-1.5 px-1 leading-snug">${escapeHtml(cfg.hint)}</p>
    </div>
  `;
}

function toBdInternational(digits) {
  if (!digits) return '';
  if (digits.startsWith('880')) return digits;
  if (digits.startsWith('0'))   return '880' + digits.slice(1);
  return '880' + digits;
}

function zoneLabelOf(zone) {
  const b = getBranding();
  if (zone === 'inside_dhaka')  return b.delivery_label_inside_dhaka  || ZONE_LABELS.inside_dhaka;
  if (zone === 'outside_dhaka') return b.delivery_label_outside_dhaka || ZONE_LABELS.outside_dhaka;
  return ZONE_LABELS[zone] || zone;
}

function promptReturnRestock(wasDelivered) {
  return new Promise((resolve) => {
    const backdrop = document.createElement('div');
    backdrop.className = 'fixed inset-0 z-50 flex items-center justify-center p-4';
    backdrop.style.background = 'rgb(15 17 13 / 0.45)';
    backdrop.style.backdropFilter = 'blur(4px)';

    const modal = document.createElement('div');
    modal.className = 'card w-full max-w-sm p-6 shadow-lg';
    modal.innerHTML = `
      <h2 class="text-base font-semibold">Mark order as returned?</h2>
      <p class="muted text-sm mt-1">
        ${wasDelivered
          ? 'Only restore stock if the returned items are undamaged and resalable.'
          : 'The shipment was returned before delivery.'}
      </p>
      <label class="mt-4 flex items-center gap-2.5 text-sm cursor-pointer">
        <input type="checkbox" data-restock ${wasDelivered ? '' : 'checked'}
               class="w-4 h-4" style="accent-color:var(--color-primary)" />
        <span>Restore items to sellable stock</span>
      </label>
      <div class="mt-5 flex justify-end gap-2">
        <button data-cancel class="btn btn-ghost">Cancel</button>
        <button data-ok class="btn btn-primary" style="background:#b91c1c">Mark returned</button>
      </div>
    `;
    backdrop.appendChild(modal);
    document.body.appendChild(backdrop);

    const close = (val) => { backdrop.remove(); resolve(val); };
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(null); });
    modal.querySelector('[data-cancel]').addEventListener('click', () => close(null));
    modal.querySelector('[data-ok]').addEventListener('click', () => {
      close(modal.querySelector('[data-restock]').checked);
    });
  });
}

function promptTrackingId({
  title = 'Enter tracking ID',
  message = 'Required to mark this order as shipped. Customers can check their tracking status anytime.',
  initialValue = '',
  confirmText = 'Ship order',
} = {}) {
  return new Promise((resolve) => {
    const backdrop = document.createElement('div');
    backdrop.className = 'fixed inset-0 z-50 flex items-center justify-center p-4';
    backdrop.style.background = 'rgb(15 17 13 / 0.45)';
    backdrop.style.backdropFilter = 'blur(4px)';

    const modal = document.createElement('div');
    modal.className = 'card w-full max-w-sm p-6 sm:p-7 shadow-lg';
    modal.innerHTML = `
      <h2 class="text-base font-semibold">${escapeHtml(title)}</h2>
      <p class="muted text-sm mt-1">${escapeHtml(message)}</p>
      <input data-tid class="input mt-4" maxlength="300" autofocus
             value="${escapeHtml(initialValue)}"
             placeholder="e.g. SF-1234567890 or courier URL" />
      <p data-err class="text-xs mt-1 hidden" style="color:#b91c1c">Tracking ID is required.</p>
      <div class="mt-5 flex justify-end gap-2">
        <button data-cancel class="btn btn-ghost">Cancel</button>
        <button data-ok class="btn btn-primary">${escapeHtml(confirmText)}</button>
      </div>
    `;
    backdrop.appendChild(modal);
    document.body.appendChild(backdrop);

    const input = modal.querySelector('[data-tid]');
    const errEl = modal.querySelector('[data-err]');
    setTimeout(() => { input.focus(); input.select(); }, 50);

    function close(value) {
      backdrop.remove();
      resolve(value);
    }
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) close(null);
    });
    modal.querySelector('[data-cancel]').addEventListener('click', () => close(null));
    modal.querySelector('[data-ok]').addEventListener('click', () => {
      const v = input.value.trim();
      if (!v) {
        errEl.classList.remove('hidden');
        input.focus();
        return;
      }
      close(v);
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); modal.querySelector('[data-ok]').click(); }
      else if (e.key === 'Escape') { close(null); }
    });
  });
}

function errorBox(msg) {
  return `
    <div class="p-6 rounded-lg" style="background:#fef2f2;color:#991b1b">
      Failed to load order: ${escapeHtml(msg)}
    </div>`;
}
