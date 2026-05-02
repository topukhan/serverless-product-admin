import { supabase } from './supabase.js';

export const STYLES     = ['strip', 'card', 'modal'];
export const TONES      = ['primary', 'info', 'warning', 'success', 'neutral'];
export const PLACEMENTS = ['top_global', 'home_below_nav', 'home_modal', 'product_detail'];
export const CTA_KINDS  = ['none', 'product', 'category', 'url'];

// Public — notices for a given placement, already filtered by active +
// time window server-side. Returns [] gracefully on error.
export async function getActiveNotices(placement) {
  const { data, error } = await supabase.rpc('get_active_notices', { p_placement: placement });
  if (error) return [];
  return Array.isArray(data) ? data : [];
}

// Admin CRUD — direct table access via RLS.
export async function listNotices() {
  const { data, error } = await supabase
    .from('notices')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data || [];
}

export async function createNotice(payload) {
  const { data, error } = await supabase
    .from('notices')
    .insert(normalize(payload))
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function updateNotice(id, payload) {
  const { data, error } = await supabase
    .from('notices')
    .update({ ...normalize(payload), updated_at: new Date().toISOString() })
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function setNoticeActive(id, active) {
  const { error } = await supabase
    .from('notices')
    .update({ active, updated_at: new Date().toISOString() })
    .eq('id', id);
  if (error) throw error;
}

export async function deleteNotice(id) {
  const { error } = await supabase.from('notices').delete().eq('id', id);
  if (error) throw error;
}

function normalize(p) {
  return {
    title:       p.title?.trim() || null,
    body:        p.body?.trim(),
    style:       p.style,
    marquee:     p.style === 'strip' && !!p.marquee,
    placements:  Array.isArray(p.placements) ? p.placements : [],
    tone:        p.tone || 'primary',
    starts_at:   p.startsAt || null,
    ends_at:     p.endsAt || null,
    cta_kind:    p.ctaKind || 'none',
    cta_label:   p.ctaKind && p.ctaKind !== 'none' ? (p.ctaLabel?.trim() || null) : null,
    cta_target:  p.ctaKind && p.ctaKind !== 'none' ? (p.ctaTarget?.trim() || null) : null,
    closeable:   p.closeable !== false,
    active:      p.active !== false,
  };
}
