// Courier CSV exporter for Bangladesh fulfillment workflows:
//   - Steadfast Courier bulk upload format
//   - Pathao Courier bulk upload format
//   - Generic merchant spreadsheet format
//
// Security: prefixes cells starting with =, +, -, @, \t, \r with a single quote
// to neutralize Excel/Google Sheets CSV formula injection.

export function escapeCsvCell(value) {
  let str = value == null ? '' : String(value);
  str = str.replace(/\r?\n/g, ' ').trim();
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Calculate COD amount due strictly from stored order snapshot.
 * Only subtracts advance_amount when payment_status === 'verified'.
 */
export function computeCodDue(order) {
  const total = Math.max(0, Number(order?.total_amount) || 0);
  const verifiedAdvance = order?.payment_status === 'verified'
    ? Math.max(0, Number(order?.advance_amount) || 0)
    : 0;
  return Math.max(0, Math.round((total - verifiedAdvance) * 100) / 100);
}

function summarizeItems(order) {
  const items = Array.isArray(order?.items) ? order.items : [];
  if (!items.length) return 'Order items';
  return items.map((it) => `${it.product_name} x${it.quantity}`).join('; ');
}

export const COURIER_PRESETS = {
  steadfast: {
    label: 'Steadfast Courier',
    headers: ['Invoice', 'Name', 'Address', 'Phone', 'Amount', 'Note'],
    mapRow: (o) => [
      o.order_number,
      o.customer_name,
      o.customer_address,
      o.customer_phone,
      computeCodDue(o),
      [summarizeItems(o), o.customer_note].filter(Boolean).join(' | '),
    ],
  },
  pathao: {
    label: 'Pathao Courier',
    headers: ['MerchantOrderId', 'RecipientName', 'RecipientPhone', 'RecipientAddress', 'AmountToCollect', 'ItemDescription', 'SpecialInstruction'],
    mapRow: (o) => [
      o.order_number,
      o.customer_name,
      o.customer_phone,
      o.customer_address,
      computeCodDue(o),
      summarizeItems(o),
      o.customer_note || '',
    ],
  },
  generic: {
    label: 'Generic CSV',
    headers: ['OrderNumber', 'Status', 'PaymentStatus', 'CustomerName', 'Phone', 'Address', 'Zone', 'Items', 'Total', 'VerifiedAdvance', 'CodDue', 'Note', 'PlacedAt'],
    mapRow: (o) => [
      o.order_number,
      o.status,
      o.payment_status || 'unpaid',
      o.customer_name,
      o.customer_phone,
      o.customer_address,
      o.delivery_zone || '',
      summarizeItems(o),
      Number(o.total_amount) || 0,
      o.payment_status === 'verified' ? Number(o.advance_amount) || 0 : 0,
      computeCodDue(o),
      o.customer_note || '',
      o.placed_at || '',
    ],
  },
};

export function buildCourierCsv(orders, presetKey = 'steadfast') {
  const preset = COURIER_PRESETS[presetKey] || COURIER_PRESETS.generic;
  const lines = [preset.headers.map(escapeCsvCell).join(',')];
  for (const order of orders || []) {
    lines.push(preset.mapRow(order).map(escapeCsvCell).join(','));
  }
  return '\uFEFF' + lines.join('\r\n'); // UTF-8 BOM for clean Bangla text in Excel
}

export function downloadCourierCsv(orders, presetKey = 'steadfast') {
  const csv = buildCourierCsv(orders, presetKey);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const stamp = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `orders-${presetKey}-${stamp}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
