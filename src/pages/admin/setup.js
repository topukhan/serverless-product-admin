import {
  signIn,
  signUp,
  getSession,
  isAdmin,
  isSetupRequired,
  claimFirstAdmin,
} from '../../services/auth.js';
import { navigate } from '../../services/router.js';
import { showToast } from '../../components/toast.js';
import { wirePasswordToggle, eyeIcon } from '../../lib/password-toggle.js';
import { escapeHtml } from '../../lib/dom.js';

export async function AdminSetupPage() {
  const root = document.createElement('div');
  root.className = 'min-h-screen flex items-center justify-center p-4';
  root.style.background = 'var(--color-bg)';

  const session = await getSession();
  if (session && (await isAdmin())) {
    navigate('/admin', { replace: true });
    return root;
  }

  const required = await isSetupRequired();
  if (!required) {
    root.innerHTML = `
      <div class="card w-full max-w-md p-6 sm:p-8 text-center space-y-4">
        <h1 class="text-xl font-bold">Store setup is already complete</h1>
        <p class="muted text-sm leading-relaxed">
          An administrator has already been claimed for this store. Initial setup is permanently closed for security.
        </p>
        <div class="flex justify-center gap-3 pt-2">
          <a href="/admin/login" class="btn btn-primary">Admin sign in</a>
          <a href="/" class="btn btn-ghost">Back to store</a>
        </div>
      </div>
    `;
    return root;
  }

  const card = document.createElement('div');
  card.className = 'card w-full max-w-md p-6 sm:p-8';
  card.innerHTML = `
    <div class="flex items-center gap-2.5 mb-2">
      <span class="inline-block w-7 h-7 rounded-md" style="background: var(--color-primary)"></span>
      <span class="font-semibold tracking-tight">First-Run Setup</span>
    </div>
    <h1 class="text-xl font-bold mt-2">Claim your admin account</h1>
    <p class="muted text-sm mt-1 leading-relaxed">
      Create (or sign in to) your store owner account and enter the one-time setup secret generated during installation.
    </p>

    <div class="mt-4 flex rounded-lg p-1 text-xs" style="background:var(--color-bg); border:1px solid var(--color-border)">
      <button type="button" data-mode="signup" class="flex-1 py-1.5 rounded-md font-medium transition">New account</button>
      <button type="button" data-mode="signin" class="flex-1 py-1.5 rounded-md font-medium transition">Existing account</button>
    </div>

    <form data-form class="mt-4 space-y-3" novalidate>
      <div>
        <label class="label" for="setup-email">Owner email</label>
        <input id="setup-email" name="email" type="email" autocomplete="email" required
               class="input" placeholder="owner@yourstore.com"
               value="${escapeHtml(session?.user?.email || '')}" />
      </div>
      <div>
        <label class="label" for="setup-pw">Password</label>
        <div class="relative">
          <input id="setup-pw" name="password" data-pw type="password" minlength="8" required
                 autocomplete="new-password" class="input pr-10" placeholder="At least 8 characters" />
          <button type="button" data-pw-toggle aria-label="Show password"
                  class="absolute inset-y-0 right-2 flex items-center muted hover:opacity-70">
            ${eyeIcon()}
          </button>
        </div>
      </div>
      <div>
        <label class="label" for="setup-secret">One-time setup secret</label>
        <input id="setup-secret" name="secret" type="password" autocomplete="off" required
               class="input font-mono text-sm" placeholder="Paste setup secret from installation" />
        <p class="text-[11px] muted mt-1">
          Printed once when you ran <code>npm run setup</code> or initialized the database. Single-use only.
        </p>
      </div>

      <p data-error class="text-sm hidden" style="color:#b91c1c"></p>

      <button type="submit" class="btn btn-primary w-full mt-2">Claim admin &amp; open dashboard</button>
    </form>

    <p class="mt-4 text-xs muted text-center">
      <a href="/" class="underline">← Back to storefront</a>
    </p>
  `;

  let mode = session ? 'signin' : 'signup';
  const form = card.querySelector('[data-form]');
  const errEl = card.querySelector('[data-error]');
  const submit = form.querySelector('button[type="submit"]');
  wirePasswordToggle(form);

  function paintMode() {
    card.querySelectorAll('[data-mode]').forEach((b) => {
      const active = b.dataset.mode === mode;
      b.style.background = active ? 'var(--color-surface)' : 'transparent';
      b.style.color = active ? 'var(--color-text)' : 'var(--color-muted)';
      b.style.boxShadow = active ? '0 1px 2px rgba(0,0,0,.06)' : 'none';
    });
  }
  paintMode();
  card.querySelectorAll('[data-mode]').forEach((b) => {
    b.addEventListener('click', () => { mode = b.dataset.mode; paintMode(); });
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errEl.classList.add('hidden');
    const fd = new FormData(form);
    const email = String(fd.get('email') || '').trim();
    const password = String(fd.get('password') || '');
    const secret = String(fd.get('secret') || '').trim();

    if (!email || !password || !secret) {
      showError('Please fill in email, password, and the one-time setup secret.');
      return;
    }

    submit.disabled = true;
    submit.textContent = 'Setting up…';
    try {
      if (mode === 'signup') {
        const res = await signUp(email, password);
        if (!res.session) {
          showError('Please confirm your email link from Supabase Auth, then switch to "Existing account" to finish claiming admin.');
          return;
        }
      } else {
        await signIn(email, password);
      }

      const claim = await claimFirstAdmin(secret);
      if (!claim?.ok) {
        showError(mapClaimReason(claim?.reason));
        return;
      }
      showToast('Admin account activated! Welcome to your store.', { variant: 'success' });
      navigate('/admin', { replace: true });
    } catch (err) {
      showError(err?.message || 'Setup failed. Check your credentials and setup secret.');
    } finally {
      submit.disabled = false;
      submit.textContent = 'Claim admin & open dashboard';
    }
  });

  function showError(msg) {
    errEl.textContent = msg;
    errEl.classList.remove('hidden');
  }

  root.appendChild(card);
  return root;
}

function mapClaimReason(reason) {
  const r = String(reason || '').toLowerCase();
  if (r.includes('already_claimed') || r.includes('already_exists')) return 'Setup has already been completed.';
  if (r.includes('expired')) return 'That setup secret has expired. Generate a new one via the setup script.';
  if (r.includes('invalid_secret')) return 'Invalid setup secret. Double-check the token generated during setup.';
  if (r.includes('rate_limit')) return 'Too many attempts. Please wait a few minutes and try again.';
  return 'Could not verify setup secret.';
}
