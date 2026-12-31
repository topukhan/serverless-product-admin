import { createClient } from '@supabase/supabase-js';

const url = (import.meta.env.VITE_SUPABASE_URL || '').trim();
const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();

const looksPlaceholder =
  !url ||
  !anonKey ||
  url.includes('your-project.supabase.co') ||
  anonKey === 'your-anon-key';

export const isSupabaseConfigured = !looksPlaceholder;
export const supabaseConfigError = looksPlaceholder
  ? 'Supabase environment variables (VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY) are missing or still set to placeholder values.'
  : null;

// Never throw at module evaluation time so the app can render a clean
// setup/troubleshooting screen instead of a blank white page.
export const supabase = isSupabaseConfigured
  ? createClient(url, anonKey)
  : new Proxy(
      {},
      {
        get() {
          throw new Error(supabaseConfigError);
        },
      }
    );
