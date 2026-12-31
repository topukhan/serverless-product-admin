import { signIn, signOut, isAdmin, getSession, isSetupRequired } from '../../services/auth.js';
import { navigate } from '../../services/router.js';
import { showToast } from '../../components/toast.js';
import { wirePasswordToggle, eyeIcon } from '../../lib/password-toggle.js';

export async function AdminLoginPage() {
  const session = await getSession();
  if (session && (await isAdmin())) {
    navigate('/admin', { replace: true });
    const wait = document.createElement('div');
    wait.className = 'min-h-screen';
    return wait;
  }

  const root = document.createElement('div');
  root.className = 'min-h-screen flex items-center justify-center p-4';
  root.style.background = 'var(--color-bg)';

  const form = document.createElement('form');
  form.className = 'card w-full max-w-sm p-6 sm:p-8';
  form.innerHTML = `
    <div class="flex items-center gap-2.5 mb-1">
      <span class="inline-block w-7 h-7 rounded-md" style="background: var(--color-primary)"></span>
      <span class="font-semibold tracking-tight">Store Admin</span>
    </div>
    <h1 class="text-xl font-bold mt-3">Merchant sign in</h1>
    <p class="muted text-sm mt-1">Sign in with your administrator email and password.</p>

    <div data-setup-banner class="hidden mt-4 p-3 rounded-lg text-xs space-y-1.5"
         style="background:var(--color-primary-soft); border:1px solid var(--color-primary)">
      <div class="font-semibold" style="color:var(--color-primary)">First time setting up this store?</div>
      <p class="muted">No administrator is registered yet. Use your one-time setup secret to claim ownership.</p>
      <a href="/admin/setup" class="inline-block font-semibold underline" style="color:var(--color-primary)">
        Complete first-run setup →
      </a>
    </div>

    <div class="mt-5">
      <label class="label" for="ad-email">Email</label>
      <input id="ad-email" name="email" type="email" autocomplete="email" required
             class="input" placeholder="you@yourstore.com" />
    </div>
    <div class="mt-3">
      <label class="label" for="ad-pw">Password</label>
      <div class="relative">
        <input id="ad-pw" name="password" data-pw type="password" autocomplete="current-password" required
               class="input pr-10" placeholder="••••••••" />
        <button type="button" data-pw-toggle aria-label="Show password"
                class="absolute inset-y-0 right-2 flex items-center muted hover:opacity-70">
          ${eyeIcon()}
        </button>
      </div>
    </div>

    <p data-error class="mt-3 text-sm hidden" style="color:#b91c1c"></p>

    <button type="submit" class="btn btn-primary w-full mt-5">Sign in</button>

    <p class="mt-4 text-xs muted text-center">
      <a href="/" class="underline">← Back to storefront</a>
    </p>
  `;

  wirePasswordToggle(form);

  // Non-blocking check: if no admin exists yet, surface the first-run claim link.
  isSetupRequired().then((req) => {
    if (req) form.querySelector('[data-setup-banner]')?.classList.remove('hidden');
  }).catch(() => {});

  const errEl = form.querySelector('[data-error]');
  const submit = form.querySelector('button[type="submit"]');

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const email = String(fd.get('email') || '').trim();
    const password = String(fd.get('password') || '');

    errEl.classList.add('hidden');
    submit.disabled = true;
    submit.textContent = 'Signing in…';

    try {
      await signIn(email, password);
      const admin = await isAdmin();
      if (!admin) {
        await signOut();
        showError('This account does not have administrator access to this store.');
        return;
      }
      showToast('Welcome back', { variant: 'success' });
      navigate('/admin', { replace: true });
    } catch (err) {
      showError(err?.message || 'Sign-in failed. Please verify your email and password.');
    } finally {
      submit.disabled = false;
      submit.textContent = 'Sign in';
    }
  });

  function showError(msg) {
    errEl.textContent = msg;
    errEl.classList.remove('hidden');
  }

  root.appendChild(form);
  return root;
}
