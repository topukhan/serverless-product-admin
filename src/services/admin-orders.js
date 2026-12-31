import { supabase } from './supabase.js';

// Strip characters that carry syntactic meaning inside PostgREST `.or()` filter strings.
export function sanitizePostgrestSearch(input) {
  return String(input || '')
    .trim()
    .replace(/[,()*%\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

// List orders with filters. Returns { rows, total }.
export async function listOrders({
  status = null,
  source = null,
  q = null,
  from = null,
  to = null,
  limit = 30,
  offset = 0,
} = {}) {
  let query = supabase
    .from('orders')
    .select(
      'id, order_number, status, source, customer_name, customer_phone, customer_address, delivery_zone, subtotal, discount_amount, charge_amount, total_amount, payment_method, payment_status, advance_amount, payment_trx_id, tracking_id, placed_at, viewed_at',
      { count: 'exact' }
    )
    .order('placed_at', { ascending: false })
    .range(offset, offset + limit - 1);

  if (status) query = query.eq('status', status);
  if (source) query = query.eq('source', source);
  if (from)   query = query.gte('placed_at', from);
  if (to)     query = query.lte('placed_at', to);
  if (q && q.trim()) {
    const term = sanitizePostgrestSearch(q);
    if (term) {
      query = query.or(
        `order_number.ilike.%${term}%,customer_phone.ilike.%${term}%,customer_name.ilike.%${term}%,tracking_id.ilike.%${term}%`
      );
    }
  }

  const { data, error, count } = await query;
  if (error) throw error;
  return { rows: data || [], total: count ?? 0 };
}

export async function getAdminOrder(id) {
  const { data: order, error } = await supabase
    .from('orders')
    .select('*, discount_code_info:discount_codes(code)')
    .eq('id', id)
    .single();
  if (error) throw error;

  const [{ data: items }, { data: events }] = await Promise.all([
    supabase.from('order_items').select('*').eq('order_id', id).order('product_name'),
    supabase.from('order_events').select('*').eq('order_id', id).order('created_at'),
  ]);

  const ids = (items || []).map((it) => it.product_id).filter(Boolean);
  let imgMap = new Map();
  if (ids.length > 0) {
    const { data: imgs } = await supabase
      .from('products').select('id, image_url').in('id', ids);
    imgMap = new Map((imgs || []).map((p) => [p.id, p.image_url]));
  }
  const itemsWithImg = (items || []).map((it) => ({
    ...it, image_url: imgMap.get(it.product_id) || null,
  }));

  return { ...order, items: itemsWithImg, events: events || [] };
}

export async function updateOrderStatus({
  orderId,
  newStatus,
  trackingId = null,
  note = null,
  restock = true,
}) {
  const { data, error } = await supabase.rpc('update_order_status', {
    p_order_id: orderId,
    p_new_status: newStatus,
    p_tracking_id: trackingId,
    p_note: note,
    p_restock: restock,
  });
  if (error) throw error;
  return data;
}

export async function verifyOrderPayment({ orderId, newStatus, note = null }) {
  const { data, error } = await supabase.rpc('verify_order_payment', {
    p_order_id: orderId,
    p_new_status: newStatus,
    p_note: note,
  });
  if (error) throw error;
  return data;
}

export async function updateOrderTrackingId({ orderId, trackingId }) {
  const { data, error } = await supabase.rpc('update_order_tracking_id', {
    p_order_id: orderId,
    p_tracking_id: trackingId,
  });
  if (error) throw error;
  return data;
}

export async function updateOrderCharges({ orderId, discount, charge }) {
  const { data, error } = await supabase.rpc('update_order_charges', {
    p_order_id: orderId,
    p_discount: discount,
    p_charge: charge,
  });
  if (error) throw error;
  return data;
}

export async function getDashboardStats({ from = null, to = null } = {}) {
  const { data, error } = await supabase.rpc('get_dashboard_stats', {
    p_from: from,
    p_to: to,
  });
  if (error) throw error;
  return data || { by_status: {}, pending_total: 0, active_order_count: 0, net_revenue: 0, avg_order_value: 0 };
}

export async function getPendingOrderCount() {
  const { data, error } = await supabase.rpc('get_pending_order_count');
  if (error) throw error;
  return data ?? 0;
}

export async function createAdminOrder(payload) {
  const { data, error } = await supabase.rpc('create_admin_order', { payload });
  if (error) throw error;
  return data;
}

export async function updateOrderPending({ orderId, payload }) {
  const { data, error } = await supabase.rpc('update_order_pending', {
    p_order_id: orderId,
    payload,
  });
  if (error) throw error;
  return data;
}

export async function searchProductsForOrder(term, limit = 10) {
  let q = supabase
    .from('products')
    .select('id, name, price, discount_price, stock, reserved_quantity, image_url')
    .order('name')
    .limit(limit);
  if (term && term.trim()) {
    const clean = sanitizePostgrestSearch(term);
    if (clean) q = q.ilike('name', `%${clean}%`);
  }
  const { data, error } = await q;
  if (error) throw error;
  return data || [];
}

export async function updateAdminNote({ orderId, note }) {
  const { data, error } = await supabase.rpc('update_admin_note', {
    p_order_id: orderId,
    p_note: note,
  });
  if (error) throw error;
  return data;
}

export async function markOrderViewed(orderId) {
  await supabase
    .from('orders')
    .update({ viewed_at: new Date().toISOString() })
    .eq('id', orderId)
    .is('viewed_at', null)
    .then(() => null, () => null);
}

// Fetch full orders with items for CSV courier export (capped at 200 per export).
export async function fetchOrdersForExport({ status = 'approved', limit = 200 } = {}) {
  let query = supabase
    .from('orders')
    .select('*, items:order_items(product_name, quantity)')
    .order('placed_at', { ascending: false })
    .limit(limit);
  if (status) query = query.eq('status', status);
  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}
