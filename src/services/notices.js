import { supabase } from './supabase.js';

export const STYLES     = ['strip', 'card', 'modal'];
export const TONES      = ['primary', 'info', 'warning', 'success', 'neutral'];
export const PLACEMENTS = ['top_global', 'home_below_nav', 'home_modal', 'product_detail'];
export const CTA_KINDS  = ['none', 'product', 'category', 'url'];

const CACHE_TTL_MS = 60_000;
const cache = new Map();     // placement -> { data, ts }
const inFlight = new Map();  // placement -> Promise

export function invalidateNoticesCache() {
  cache.clear();
  inFlight.clear();
}

// Public — deduplicated + 60s cached so Layout + AnnouncementBar never fire duplicate RPCs.
export async function getActiveNotices(placement) {
  const hit = cache.get(placement);
  if (hit && Date.now() - hit.ts < CACHE_TTL_MS) return hit.data;

  if (inFlight.has(placement)) return inFlight.get(placement);

  const p = supabase
    .rpc('get_active_notices', { p_placement: placement })
    .then(({ data, error }) => {
      const rows = !error && Array.isArray(data) ? data : [];
      if (!error) cache.set(placement, { data: rows, ts: Date.now() });
      return rows;
    })
    .catch(() => [])
    .finally(() => { inFlight.delete(placement); });

  inFlight.set(placement, p);
  return p;
}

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
  invalidateNoticesCache();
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
  invalidateNoticesCache();
  return data;
}

export async function setNoticeActive(id, active) {
  const { error } = await supabase
    .from('notices')
    .update({ active, updated_at: new Date().toISOString() })
    .eq('id', id);
  if (error) throw error;
  invalidateNoticesCache();
}

export async function deleteNotice(id) {
  const { error } = await supabase.from('notices').delete().eq('id', id);
  if (error) throw error;
  invalidateNoticesCache();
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
