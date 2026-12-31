import { supabase } from './supabase.js';
import { getCustomerToken } from './customer-auth.js';
import { isNetworkError, userFriendlyError } from '../lib/error-service.js';

function makeIdempotencyKey() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return `ord-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

// Place an order atomically. Supports COD and manual advance payment (bKash/Nagad/Rocket).
// Includes idempotencyKey so network retries never duplicate orders or stock reservations.
export async function placeOrder(customer, cart, { idempotencyKey = null } = {}) {
  const items = cart.map((c) => ({
    product_id: c.productId,
    variant_id: c.variantId || null,
    qty: Number(c.qty) || 1,
  }));

  const payload = {
    idempotency_key:  idempotencyKey || makeIdempotencyKey(),
    customer_token:   getCustomerToken(),
    customer_name:    customer.name?.trim(),
    customer_phone:   customer.phone?.trim(),
    customer_address: customer.address?.trim(),
    customer_note:    customer.note?.trim() || null,
    delivery_zone:    customer.deliveryZone, // 'inside_dhaka' | 'outside_dhaka'
    discount_code:    customer.discountCode?.trim() || null,
    payment_method:   customer.paymentMethod || 'cod',
    payment_sender:   customer.paymentSender?.trim() || null,
    payment_trx_id:   customer.paymentTrxId?.trim() || null,
    advance_amount:   Number(customer.advanceAmount) || 0,
    items,
  };

  const { data, error } = await supabase.rpc('place_order', { payload });
  if (error) throw mapOrderError(error);
  return data;
}

// High-entropy token lookup — returns minimal public tracking projection (no full address / UUID).
export async function trackOrderByToken(token) {
  if (!token) return null;
  const { data, error } = await supabase.rpc('track_order_by_token', { p_token: token });
  if (error) throw mapOrderError(error);
  return data;
}

// Phone-verified order status lookup (order_number or courier tracking_id + customer phone).
export async function lookupOrderStatus(query, phone) {
  const { data, error } = await supabase.rpc('lookup_order_status', {
    p_query: (query || '').trim(),
    p_phone: (phone || '').trim(),
  });
  if (error) throw mapOrderError(error);
  return data;
}

function safeErr(message, code) {
  return Object.assign(new Error(message), { code, userSafe: true });
}

function mapOrderError(err) {
  if (isNetworkError(err)) {
    return safeErr(userFriendlyError(err, { context: 'order' }), 'network');
  }
  const m = (err?.message || '').toLowerCase();
  if (m.includes('rate_limit')) {
    return safeErr('You have made too many attempts recently. Please wait a few minutes and try again.', 'rate_limit');
  }
  if (m.includes('insufficient_stock')) {
    const name = (err.message || '').split(':')[1] || 'an item';
    return safeErr(`Not enough stock for "${name.trim()}". Please reduce the quantity.`, 'stock');
  }
  if (m.includes('variant_required')) return safeErr('Please select an option (size/color) before ordering.', 'missing');
  if (m.includes('variant_missing')) return safeErr('The selected product option is no longer available.', 'missing');
  if (m.includes('product_missing')) return safeErr('One of the items is no longer available.', 'missing');
  if (m.includes('invalid_name'))    return safeErr('Please enter your full name.', 'name');
  if (m.includes('invalid_phone'))   return safeErr('Please enter a valid 11-digit mobile number (e.g. 017XXXXXXXX).', 'phone');
  if (m.includes('invalid_address')) return safeErr('Please enter your full delivery address.', 'address');
  if (m.includes('empty_cart'))      return safeErr('Your cart is empty.', 'cart');
  if (m.includes('invalid_zone'))    return safeErr('Please choose a delivery zone.', 'zone');
  if (m.includes('invalid_trx_id'))  return safeErr('Please enter a valid Transaction ID (TrxID).', 'payment');
  if (m.includes('duplicate_trx_id'))return safeErr('This Transaction ID has already been used on another order.', 'payment');
  if (m.includes('invalid_payment_sender')) return safeErr('Please enter the mobile number you sent the payment from.', 'payment');
  if (m.includes('invalid_advance_amount')) return safeErr('Please enter a valid advance payment amount.', 'payment');
  if (m.includes('discount_min_subtotal')) {
    const min = (err.message || '').split(':')[1] || '';
    return safeErr(`Minimum order of ৳${min.trim()} required for this promo code.`, 'discount');
  }
  if (m.includes('discount_exhausted'))      return safeErr('This promo code has reached its usage limit.', 'discount');
  if (m.includes('discount_customer_limit')) return safeErr('You have already used this promo code.', 'discount');
  if (m.includes('discount_invalid'))        return safeErr('Invalid or expired promo code.', 'discount');
  return safeErr(userFriendlyError(err, { context: 'order' }), 'unknown');
}

export const ZONE_LABELS = {
  inside_dhaka:  'Inside Dhaka',
  outside_dhaka: 'Outside Dhaka',
};

export const ORDER_STATUSES = [
  'pending', 'approved', 'shipped', 'delivered', 'cancelled', 'returned', 'expired',
];

export const STATUS_META = {
  pending:   { label: 'Pending',   tone: '#92400e', bg: '#fef3c7' },
  approved:  { label: 'Approved',  tone: '#1d4ed8', bg: '#dbeafe' },
  shipped:   { label: 'Shipped',   tone: '#6d28d9', bg: '#ede9fe' },
  delivered: { label: 'Delivered', tone: '#166534', bg: '#dcfce7' },
  cancelled: { label: 'Cancelled', tone: '#b91c1c', bg: '#fee2e2' },
  returned:  { label: 'Returned',  tone: '#475569', bg: '#e2e8f0' },
  expired:   { label: 'Expired',   tone: '#6b7280', bg: '#f3f4f6' },
};

export const PAYMENT_METHOD_LABELS = {
  cod:          'Cash on Delivery',
  bkash_manual: 'bKash (Manual)',
  nagad_manual: 'Nagad (Manual)',
  rocket_manual:'Rocket (Manual)',
};

export const PAYMENT_STATUS_META = {
  unpaid:               { label: 'COD / Unpaid',        tone: '#475569', bg: '#e2e8f0' },
  pending_verification: { label: 'Pending Verification',tone: '#92400e', bg: '#fef3c7' },
  verified:             { label: 'Verified',            tone: '#166534', bg: '#dcfce7' },
  rejected:             { label: 'Rejected',            tone: '#b91c1c', bg: '#fee2e2' },
  refunded:             { label: 'Refunded',            tone: '#6d28d9', bg: '#ede9fe' },
};
