import { checkAdminStatus } from './auth.js';
import { navigate } from './router.js';

export async function requireAdmin(renderFn) {
  const status = await checkAdminStatus();
  if (status.unauthenticated) {
    navigate('/admin/login', { replace: true });
    return null;
  }
  if (status.networkError) {
    return connectionErrorNode();
  }
  if (!status.isAdmin) {
    return notAuthorizedNode();
  }
  return renderFn();
}

function connectionErrorNode() {
  const el = document.createElement('section');
  el.className = 'min-h-screen flex items-center justify-center p-6';
  el.style.background = 'var(--color-bg)';
  el.innerHTML = `
    <div class="card max-w-md w-full p-8 text-center">
      <h1 class="text-xl font-bold">Connection issue</h1>
      <p class="muted text-sm mt-2">
        Could not verify your admin session because the store backend is temporarily unreachable.
        If you're on Supabase Free Tier, check whether the project auto-paused.
      </p>
      <div class="mt-5 flex gap-2 justify-center">
        <button type="button" data-retry class="btn btn-primary">Retry</button>
        <a href="/" data-link class="btn btn-ghost">Back to store</a>
      </div>
    </div>
  `;
  el.querySelector('[data-retry]').addEventListener('click', () => location.reload());
  return el;
}

function notAuthorizedNode() {
  const el = document.createElement('section');
  el.className = 'min-h-screen flex items-center justify-center p-6';
  el.style.background = 'var(--color-bg)';
  el.innerHTML = `
    <div class="card max-w-md w-full p-8 text-center">
      <h1 class="text-xl font-bold">Access denied</h1>
      <p class="muted text-sm mt-2">
        This account does not have administrator permissions for this store.
      </p>
      <div class="mt-5 flex gap-2 justify-center">
        <a href="/" data-link class="btn btn-ghost">Back to store</a>
        <a href="/admin/login" data-link class="btn btn-primary">Switch account</a>
      </div>
    </div>
  `;
  return el;
}
