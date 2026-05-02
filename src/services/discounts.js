import { supabase } from './supabase.js';
import { getCustomerToken } from './customer-auth.js';

// Live preview for the checkout/admin UI. Returns:
//   { valid: true,  codeId, discountAmount }
//   { valid: false, message }                — generic, anti-enumeration
export async function validateCode({ code, subtotal }) {
  const trimmed = (code || '').trim();
  if (!trimmed) return { valid: false, message: 'Enter a promo code.' };

  const { data, error } = await supabase.rpc('validate_discount_code', {
    p_code: trimmed,
    p_subtotal: subtotal,
    p_customer_token: getCustomerToken(),
  });
  if (error) return { valid: false, message: 'Invalid or expired promo code.' };
  if (!data?.valid) {
    return { valid: false, message: mapReason(data?.reason) };
  }
  return {
    valid: true,
    codeId: data.code_id,
    discountAmount: Number(data.discount_amount) || 0,
  };
}

// Public — codes the admin has marked as `featured`. Used by the sitewide
// announcement bar and the cart banner. Returns [] gracefully on error.
export async function getFeaturedCodes() {
  const { data, error } = await supabase.rpc('get_featured_codes');
  if (error) return [];
  return Array.isArray(data) ? data : [];
}

// Admin CRUD — direct table access via RLS (admin-only policy in migration 20).
export async function listCodes() {
  const { data, error } = await supabase
    .from('discount_codes')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data || [];
}

export async function createCode(payload) {
  const { data, error } = await supabase
    .from('discount_codes')
    .insert(normalizeCode(payload))
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function updateCode(id, payload) {
  const { data, error } = await supabase
    .from('discount_codes')
    .update({ ...normalizeCode(payload), updated_at: new Date().toISOString() })
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function setActive(id, active) {
  const { error } = await supabase
    .from('discount_codes')
    .update({ active, updated_at: new Date().toISOString() })
    .eq('id', id);
  if (error) throw error;
}

function normalizeCode(p) {
  return {
    code: p.code?.trim(),
    type: p.type,
    value: Number(p.value),
    min_subtotal: Number(p.minSubtotal) || 0,
    usage_limit: p.usageLimit ? Number(p.usageLimit) : null,
    per_customer_limit: p.perCustomerLimit ? Number(p.perCustomerLimit) : null,
    valid_from: p.validFrom || null,
    valid_until: p.validUntil || null,
    active: p.active !== false,
    featured: p.featured === true,
    description: p.description?.trim() || null,
  };
}

function mapReason(reason) {
  const r = (reason || '').toLowerCase();
  if (r.includes('discount_min_subtotal')) {
    const min = reason.split(':')[1] || '';
    return `Minimum order of ${min} required for this code.`;
  }
  if (r.includes('discount_exhausted'))      return 'This promo code has reached its usage limit.';
  if (r.includes('discount_customer_limit')) return 'You have already used this promo code.';
  return 'Invalid or expired promo code.';
}
