import { getBranding } from '../services/branding.js';
import { escapeHtml } from '../lib/dom.js';
import { safeHref } from '../lib/safe-url.js';

export function ForgotPasswordPage() {
  const root = document.createElement('section');
  root.className = 'container-x py-10 max-w-md';

  const url = safeHref(getBranding().password_reset_url || '', { allowTel: true, allowMailto: true, allowHash: false, allowRelative: false });
  const hasUrl = !!url;

  root.innerHTML = `
    <header class="mb-5">
      <h1 class="text-2xl sm:text-3xl font-bold tracking-tight">Forgot password?</h1>
      <p class="muted text-sm mt-1">Here's how a password reset works on our store.</p>
    </header>

    <div class="card p-5 sm:p-6 space-y-4">
      <ol class="text-sm space-y-3 list-decimal pl-5">
        <li>Message our support team using the button below.</li>
        <li>Share the phone or email you registered with so we can locate your account.</li>
        <li>We'll set a temporary password and send it back to you securely.</li>
        <li>Sign in and change it from <em>My account → Change password</em>.</li>
      </ol>

      <p class="text-xs muted">
        For your security, all active sessions are signed out when a password is reset.
      </p>

      ${hasUrl ? '' : `
        <div class="rounded-md p-3 text-xs" style="background:var(--color-bg);border:1px solid var(--color-border)">
          Need help? Visit our <a href="/contact" class="underline font-medium" style="color:var(--color-primary)">Contact page</a> to reach support directly.
        </div>
      `}

      <div class="flex flex-col sm:flex-row-reverse gap-2 pt-2">
        ${hasUrl
          ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary w-full sm:w-auto">Send message</a>`
          : `<a href="/contact" class="btn btn-primary w-full sm:w-auto">Contact support</a>`}
        <a href="/login" class="btn btn-ghost w-full sm:w-auto">Back to sign in</a>
      </div>
    </div>
  `;

  return root;
}
