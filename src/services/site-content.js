import { supabase } from './supabase.js';

let cache = null;

// Public read — used by every customer page that renders About/Contact
// info or the Footer. Cached for the lifetime of the SPA so repeated
// route changes don't re-hit the network. Call invalidate() after admin
// saves to refresh.
export async function getSiteContent() {
  if (cache) return cache;
  const { data, error } = await supabase.rpc('get_site_content');
  if (error || !data) return defaults();
  cache = { ...defaults(), ...data };
  return cache;
}

export function invalidateSiteContent() { cache = null; }

// Admin write — direct table update via RLS.
export async function updateSiteContent(patch) {
  const payload = { ...patch, updated_at: new Date().toISOString() };
  if (patch.about_html !== undefined) payload.about_updated_at = new Date().toISOString();
  const { data, error } = await supabase
    .from('site_content')
    .update(payload)
    .eq('id', 1)
    .select()
    .single();
  if (error) throw error;
  invalidateSiteContent();
  return data;
}

function defaults() {
  return {
    id: 1,
    about_html: null,
    contact_phone: null,
    contact_email: null,
    contact_address: null,
    contact_hours: null,
    contact_map_url: null,
    contact_external_url: null,
    contact_external_label: null,
    footer_tagline: null,
    footer_copyright: null,
    social_links: [],
    footer_links: [],
  };
}
