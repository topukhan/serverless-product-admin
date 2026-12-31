import { supabase } from './supabase.js';

// Uses security-definer RPCs that keep Telegram bot token & Resend API key
// write-only in `private.notification_secrets` (never returned to the browser).
export async function getNotificationConfig() {
  const { data, error } = await supabase.rpc('get_notification_settings');
  if (error) throw error;
  return data;
}

export async function saveNotificationConfig(payload) {
  const { data, error } = await supabase.rpc('update_notification_settings', { payload });
  if (error) throw error;
  return data;
}

export async function sendTestNotification() {
  const { error } = await supabase.rpc('send_test_notification');
  if (error) throw error;
}

export async function sendTestTelegram() {
  const { error } = await supabase.rpc('send_test_telegram');
  if (error) throw error;
}

export async function sendTestEmail() {
  const { error } = await supabase.rpc('send_test_email');
  if (error) throw error;
}

export async function getSystemHealth() {
  const { data, error } = await supabase.rpc('get_system_health');
  if (error) throw error;
  return data;
}
