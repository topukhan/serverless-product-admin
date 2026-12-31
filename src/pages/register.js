import { registerCustomer, applyCustomerSession, isCustomerLoggedIn } from '../services/customer-auth.js';
import { getFlag } from '../services/branding.js';
import { navigate } from '../services/router.js';
import { showToast } from '../components/toast.js';
import { wirePasswordToggle, eyeIcon } from '../lib/password-toggle.js';

export async function RegisterPage() {
  const root = document.createElement('section');
  root.className = 'container-x py-10 max-w-md';

  if (isCustomerLoggedIn()) {
    root.innerHTML = `
      <div class="card p-6 text-center">
        <p class="font-medium">You're already signed in.</p>
        <a href="/account" class="btn btn-primary mt-4">Go to my account</a>
      </div>`;
    return root;
  }

  if (!getFlag('enable_customer_accounts')) {
    root.innerHTML = `
      <div class="card p-6 text-center space-y-3">
        <h1 class="text-xl font-bold">No account needed</h1>
        <p class="muted text-sm">You can shop and checkout directly as a guest — no registration required.</p>
        <div class="flex gap-2 justify-center pt-2">
          <a href="/products" class="btn btn-primary">Browse products</a>
          <a href="/track-order" class="btn btn-ghost">Track order</a>
        </div>
      </div>`;
    return root;
  }

  root.innerHTML = `
    <header class="mb-5">
      <h1 class="text-2xl sm:text-3xl font-bold tracking-tight">Create account</h1>
      <p class="muted text-sm mt-1">Use your phone number or email and a password.</p>
    </header>

    <form data-form class="card p-5 sm:p-6 space-y-4" novalidate>
      <div>
        <label class="label" for="r-name">Full name (optional)</label>
        <input id="r-name" data-name class="input" maxlength="80" placeholder="Your name" />
      </div>
      <div>
        <label class="label" for="r-id">Phone or email</label>
        <input id="r-id" data-identifier class="input" required autocomplete="username"
               placeholder="01XXXXXXXXX or you@example.com" />
      </div>
      <div>
        <label class="label" for="r-pw">Password</label>
        <div class="relative">
          <input id="r-pw" data-pw type="password" class="input pr-10" required minlength="8" maxlength="72"
                 autocomplete="new-password" placeholder="At least 8 characters" />
          <button type="button" data-pw-toggle aria-label="Show password"
                  class="absolute inset-y-0 right-2 flex items-center muted hover:opacity-70">
            ${eyeIcon()}
          </button>
        </div>
      </div>
      <p data-error class="text-sm hidden" style="color:#b91c1c"></p>
      <button type="submit" class="btn btn-primary w-full">Create account</button>
      <p class="text-xs muted text-center">
        Already have an account? <a href="/login" class="underline">Sign in</a>
      </p>
    </form>
  `;

  const form = root.querySelector('[data-form]');
  const errEl = form.querySelector('[data-error]');
  const submit = form.querySelector('button[type="submit"]');
  wirePasswordToggle(form);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errEl.classList.add('hidden');
    submit.disabled = true;
    submit.textContent = 'Creating…';
    try {
      const result = await registerCustomer({
        identifier: form.querySelector('[data-identifier]').value,
        password:   form.querySelector('[data-pw]').value,
        fullName:   form.querySelector('[data-name]').value,
      });
      // Apply the new session immediately instead of forcing double login!
      applyCustomerSession(result);
      showToast('Welcome! Your account is ready.', { variant: 'success' });
      navigate('/account');
    } catch (err) {
      errEl.textContent = err.message || 'Sign-up failed.';
      errEl.classList.remove('hidden');
      submit.disabled = false;
      submit.textContent = 'Create account';
    }
  });

  return root;
}
