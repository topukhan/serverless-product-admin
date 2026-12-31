import { supabase, isSupabaseConfigured } from './supabase.js';
import { isNetworkError } from '../lib/error-service.js';

let cachedSession = null;
let pendingSession = null;
let cacheReady = false;
let cachedAdminResult = null;
let cachedAdminUid = null;

if (isSupabaseConfigured) {
  supabase.auth.onAuthStateChange((_event, session) => {
    cachedSession = session;
    cacheReady = true;
    if (session?.user?.id !== cachedAdminUid) {
      cachedAdminResult = null;
      cachedAdminUid = session?.user?.id ?? null;
    }
  });
}

export async function signIn(email, password) {
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
  cachedSession = data.session ?? null;
  cacheReady = true;
  cachedAdminResult = null;
  cachedAdminUid = data.session?.user?.id ?? null;
  return data;
}

export async function signUp(email, password) {
  const { data, error } = await supabase.auth.signUp({ email, password });
  if (error) throw error;
  if (data.session) {
    cachedSession = data.session;
    cacheReady = true;
  }
  return data;
}

export async function signOut() {
  if (isSupabaseConfigured) await supabase.auth.signOut();
  cachedSession = null;
  cachedAdminResult = null;
  cachedAdminUid = null;
  cacheReady = true;
}

export async function getSession() {
  if (!isSupabaseConfigured) return null;
  if (cacheReady) return cachedSession;
  if (!pendingSession) {
    pendingSession = supabase.auth.getSession()
      .then(({ data: { session } }) => {
        cachedSession = session;
        cacheReady = true;
        return session;
      })
      .finally(() => { pendingSession = null; });
  }
  return pendingSession;
}

export async function getUser() {
  const session = await getSession();
  return session?.user ?? null;
}

// Distinguishes true unauthorized from network outages so admins never get
// a false "Not authorized" screen when Supabase is unreachable.
export async function checkAdminStatus({ force = false } = {}) {
  const session = await getSession();
  if (!session) return { isAdmin: false, networkError: false, unauthenticated: true };
  if (!force && cachedAdminUid === session.user.id && cachedAdminResult !== null) {
    return { isAdmin: cachedAdminResult, networkError: false, unauthenticated: false };
  }
  try {
    const { data, error } = await supabase.rpc('is_admin');
    if (error) {
      if (isNetworkError(error)) return { isAdmin: false, networkError: true, unauthenticated: false };
      return { isAdmin: false, networkError: false, unauthenticated: false };
    }
    cachedAdminUid = session.user.id;
    cachedAdminResult = data === true;
    return { isAdmin: cachedAdminResult, networkError: false, unauthenticated: false };
  } catch (err) {
    if (isNetworkError(err)) return { isAdmin: false, networkError: true, unauthenticated: false };
    return { isAdmin: false, networkError: false, unauthenticated: false };
  }
}

export async function isAdmin() {
  const res = await checkAdminStatus();
  return res.isAdmin;
}

export async function isSetupRequired() {
  if (!isSupabaseConfigured) return false;
  try {
    const { data, error } = await supabase.rpc('is_setup_required');
    if (error) return false;
    return data === true;
  } catch {
    return false;
  }
}

export async function claimFirstAdmin(secret) {
  const { data, error } = await supabase.rpc('claim_first_admin', { p_secret: secret });
  if (error) throw error;
  if (data?.ok) {
    cachedAdminResult = true;
  }
  return data;
}

export function onAuthChange(handler) {
  if (!isSupabaseConfigured) return () => {};
  const { data: { subscription } } =
    supabase.auth.onAuthStateChange((_event, session) => handler(session));
  return () => subscription.unsubscribe();
}
