import { STATUS_META, PAYMENT_STATUS_META } from '../services/orders.js';
import { escapeHtml } from '../lib/dom.js';

export function statusBadge(status) {
  const meta = STATUS_META[status] || { label: status || 'Unknown', tone: '#475569', bg: '#e2e8f0' };
  return `
    <span class="inline-block text-[11px] font-medium px-2 py-0.5 rounded-full"
          style="background:${meta.bg};color:${meta.tone}">
      ${escapeHtml(meta.label)}
    </span>
  `;
}

export function paymentStatusBadge(status) {
  const meta = PAYMENT_STATUS_META[status] || { label: status || 'Unpaid', tone: '#475569', bg: '#e2e8f0' };
  return `
    <span class="inline-block text-[11px] font-medium px-2 py-0.5 rounded-full"
          style="background:${meta.bg};color:${meta.tone}">
      ${escapeHtml(meta.label)}
    </span>
  `;
}
