// Centralized two-tier error normalization:
//   - Customers ALWAYS receive calm, friendly, non-technical copy (never raw
//     "TypeError: Failed to fetch", PostgREST internals, or SQL stack traces).
//   - Admins & Diagnostics get structured error logs with actionable hints
//     (e.g. Supabase Free Tier auto-pause, missing .env, network drop).

const DIAG_KEY = 'store_diagnostics_v1';
const MAX_DIAG = 25;

export function isNetworkError(err) {
  if (!err) return false;
  const msg = String(err.message || err).toLowerCase();
  return (
    err.name === 'TypeError' && msg.includes('fetch') ||
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('load failed') ||
    msg.includes('err_name_not_resolved') ||
    msg.includes('abort') ||
    msg.includes('timeout')
  );
}

export function normalizeError(err, { context = 'general', lang = 'en' } = {}) {
  const rawMessage = String(err?.message || err || 'Unknown error');
  const code = err?.code || '';
  const lower = rawMessage.toLowerCase();

  let kind = 'unknown';
  let userMessage = lang === 'bn'
    ? 'এই মুহূর্তে অনুরোধটি সম্পন্ন করা যাচ্ছে না। অনুগ্রহ করে একটু পরে আবার চেষ্টা করুন।'
    : 'Something went wrong. Please try again in a moment.';
  let adminHint = rawMessage;

  if (isNetworkError(err)) {
    kind = 'network';
    userMessage = lang === 'bn'
      ? 'সার্ভারের সাথে সংযোগ করতে সমস্যা হচ্ছে। আপনার ইন্টারনেট সংযোগ পরীক্ষা করুন অথবা একটু পরে আবার চেষ্টা করুন।'
      : 'We’re having trouble connecting to the store right now. Please check your connection and try again.';
    adminHint = 'Unable to reach Supabase (network error, wrong VITE_SUPABASE_URL, or Supabase Free Tier project auto-paused after 7 days of inactivity).';
  } else if (lower.includes('rate_limit') || code === 'rate_limit') {
    kind = 'rate_limit';
    userMessage = lang === 'bn'
      ? 'অনেকগুলো অনুরোধ পাঠানো হয়েছে। অনুগ্রহ করে কয়েক মিনিট অপেক্ষা করে আবার চেষ্টা করুন।'
      : 'Too many attempts. Please wait a few minutes and try again.';
  } else if (lower.includes('jwt') || lower.includes('unauthenticated') || code === '42501') {
    kind = 'auth';
    userMessage = lang === 'bn'
      ? 'আপনার সেশনের মেয়াদ শেষ হয়ে গেছে। অনুগ্রহ করে আবার সাইন ইন করুন।'
      : 'Your session expired. Please sign in again.';
  } else if (err?.userSafe) {
    kind = 'validation';
    userMessage = rawMessage;
  }

  recordClientDiagnostic({ kind, context, rawMessage, adminHint });
  return { kind, userMessage, adminHint, rawMessage };
}

export function userFriendlyError(err, opts = {}) {
  return normalizeError(err, opts).userMessage;
}

export function recordClientDiagnostic({ kind, context, rawMessage, adminHint }) {
  try {
    const raw = sessionStorage.getItem(DIAG_KEY);
    const list = raw ? JSON.parse(raw) : [];
    list.unshift({
      at: new Date().toISOString(),
      kind,
      context,
      message: String(rawMessage || '').slice(0, 240),
      hint: String(adminHint || '').slice(0, 240),
    });
    sessionStorage.setItem(DIAG_KEY, JSON.stringify(list.slice(0, MAX_DIAG)));
  } catch {}
}

export function getClientDiagnostics() {
  try {
    const raw = sessionStorage.getItem(DIAG_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function clearClientDiagnostics() {
  try { sessionStorage.removeItem(DIAG_KEY); } catch {}
}
