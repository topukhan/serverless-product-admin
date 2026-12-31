import { supabase } from './supabase.js';
import { isNetworkError, userFriendlyError } from '../lib/error-service.js';

const TOKEN_KEY = 'customer_token_v1';
const PROFILE_KEY = 'customer_profile_v1';
const AUTH_EVENT = 'customer-auth:changed';

let cachedProfile = undefined;

export function getCustomerToken() {
  try { return localStorage.getItem(TOKEN_KEY) || null; } catch { return null; }
}

export function isCustomerLoggedIn() {
  return !!getCustomerToken();
}

function setCustomerSession(token, profile) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
    if (profile) localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
    else localStorage.removeItem(PROFILE_KEY);
  } catch {}
  cachedProfile = profile || null;
  window.dispatchEvent(new CustomEvent(AUTH_EVENT, { detail: { profile } }));
}

export function getCachedCustomerProfile() {
  if (cachedProfile !== undefined) return cachedProfile;
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    cachedProfile = raw ? JSON.parse(raw) : null;
  } catch { cachedProfile = null; }
  return cachedProfile;
}

export function onCustomerAuthChange(handler) {
  const listener = (e) => handler(e.detail?.profile ?? null);
  window.addEventListener(AUTH_EVENT, listener);
  return () => window.removeEventListener(AUTH_EVENT, listener);
}

export async function registerCustomer({ identifier, password, fullName }) {
  if (!identifier || identifier.trim().length < 3) {
    throw safeAuthErr('Please enter a valid phone number or email.');
  }
  if (!password || password.length < 8) {
    throw safeAuthErr('Password must be at least 8 characters.');
  }

  const { data, error } = await supabase.rpc('register_customer', {
    payload: {
      identifier: identifier.trim(),
      password,
      full_name: (fullName || '').trim() || null,
    },
  });
  if (error) throw mapError(error);
  if (data && data.ok === false) throw mapError({ message: data.error });
  return data;
}

export async function loginCustomer({ identifier, password }) {
  const { data, error } = await supabase.rpc('login_customer', {
    p_identifier: (identifier || '').trim(),
    p_password: password || '',
  });
  if (error) throw mapError(error);
  if (!data || data.ok === false) throw mapError({ message: data?.error || 'invalid_credentials' });

  setCustomerSession(data.token, {
    customer_id: data.customer_id,
    full_name:   data.full_name,
    phone:       data.phone,
    email:       data.email,
  });
  return data;
}

export function applyCustomerSession(data) {
  if (!data?.token) return;
  setCustomerSession(data.token, {
    customer_id: data.customer_id,
    full_name:   data.full_name,
    phone:       data.phone,
    email:       data.email,
  });
}

export async function logoutCustomer() {
  const token = getCustomerToken();
  setCustomerSession(null, null);
  if (token) {
    try { await supabase.rpc('logout_customer', { p_token: token }); } catch {}
  }
}

export async function fetchCustomerProfile() {
  const token = getCustomerToken();
  if (!token) return null;
  const { data, error } = await supabase.rpc('get_customer_by_token', { p_token: token });
  if (error) throw mapError(error);
  if (!data) {
    setCustomerSession(null, null);
    return null;
  }
  cachedProfile = data;
  try { localStorage.setItem(PROFILE_KEY, JSON.stringify(data)); } catch {}
  return data;
}

export async function updateCustomerProfile(payload) {
  const token = getCustomerToken();
  if (!token) throw safeAuthErr('You are not signed in.');
  const { data, error } = await supabase.rpc('update_customer_profile', {
    p_token: token, payload,
  });
  if (error) throw mapError(error);
  await fetchCustomerProfile();
  return data;
}

export async function changeCustomerPassword({ oldPassword, newPassword }) {
  const token = getCustomerToken();
  if (!token) throw safeAuthErr('You are not signed in.');
  if (!newPassword || newPassword.length < 8) {
    throw safeAuthErr('New password must be at least 8 characters.');
  }
  const { data, error } = await supabase.rpc('change_customer_password', {
    p_token: token,
    p_old_password: oldPassword || '',
    p_new_password: newPassword,
  });
  if (error) throw mapError(error);
  if (data && data.ok === false) throw mapError({ message: data.error });
  return data;
}

function safeAuthErr(msg) {
  return Object.assign(new Error(msg), { userSafe: true });
}

function mapError(err) {
  if (isNetworkError(err)) return safeAuthErr(userFriendlyError(err, { context: 'customer-auth' }));
  const m = (err?.message || '').toLowerCase();
  if (m.includes('accounts_disabled'))  return safeAuthErr('Customer accounts are currently disabled. You can checkout directly as a guest.');
  if (m.includes('account_locked') || m.includes('locked_until')) {
    return safeAuthErr('Too many failed sign-in attempts. Please wait 30 minutes and try again.');
  }
  if (m.includes('rate_limit'))          return safeAuthErr('Too many attempts. Please wait a few minutes and try again.');
  if (m.includes('invalid_credentials')) return safeAuthErr('Wrong phone/email or password.');
  if (m.includes('account_exists') || m.includes('identifier_taken') || m.includes('phone_taken') || m.includes('email_taken')) {
    return safeAuthErr('An account with that phone or email already exists.');
  }
  if (m.includes('weak_password'))       return safeAuthErr('Password must be 8–72 characters.');
  if (m.includes('invalid_phone'))       return safeAuthErr('Please enter a valid 11-digit mobile number.');
  if (m.includes('invalid_email'))       return safeAuthErr('Please enter a valid email address.');
  if (m.includes('invalid_identifier'))  return safeAuthErr('Please enter a valid phone number or email.');
  if (m.includes('identifier_required')) return safeAuthErr('Keep at least a phone number or email on your account.');
  if (m.includes('invalid_zone'))        return safeAuthErr('Please choose a valid delivery zone.');
  if (m.includes('unauthenticated'))     return safeAuthErr('Please sign in again.');
  if (m.includes('customer_missing'))    return safeAuthErr('Customer not found.');
  return safeAuthErr(userFriendlyError(err, { context: 'customer-auth' }));
}
