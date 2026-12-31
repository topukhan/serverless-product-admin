// Shown when VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY is missing/placeholder.
// Prevents a blank white screen or cryptic TypeError on first local or Vercel boot.

export function SetupRequiredPage() {
  const root = document.createElement('main');
  root.className = 'min-h-screen flex items-center justify-center p-4 sm:p-8';
  root.style.background = 'var(--color-bg)';

  root.innerHTML = `
    <div class="card w-full max-w-xl p-6 sm:p-8 space-y-5">
      <div class="flex items-center gap-3">
        <span class="inline-flex items-center justify-center w-10 h-10 shrink-0 rounded-lg text-lg font-bold"
              style="background:var(--color-primary); color:var(--color-primary-fg, #fff)">
          ⚙
        </span>
        <div>
          <h1 class="text-xl sm:text-2xl font-bold tracking-tight">Store Setup Required</h1>
          <p class="text-xs muted">Connect your Supabase backend to activate your storefront and admin panel.</p>
        </div>
      </div>

      <div class="rounded-lg p-4 text-sm space-y-2"
           style="background:var(--color-bg); border:1px solid var(--color-border)">
        <p class="font-medium">Why am I seeing this?</p>
        <p class="muted leading-relaxed">
          <code>VITE_SUPABASE_URL</code> and/or <code>VITE_SUPABASE_ANON_KEY</code> are not configured yet.
          This usually happens on a fresh local clone or right after deploying to Vercel before adding environment variables.
        </p>
      </div>

      <div class="space-y-3 text-sm">
        <h2 class="font-semibold">Quick 3-step setup</h2>
        <ol class="list-decimal pl-5 space-y-2 muted leading-relaxed">
          <li>
            Create a free or Pro project at
            <a href="https://supabase.com/dashboard" target="_blank" rel="noopener noreferrer"
               class="underline font-medium" style="color:var(--color-primary)">supabase.com</a>
            and copy your <strong>Project URL</strong> and <strong>anon public key</strong>
            (<em>Project Settings → API</em>).
          </li>
          <li>
            <strong>Local development:</strong> run <code>npm run setup</code> in your terminal, or copy
            <code>.env.example</code> to <code>.env</code> and paste your credentials, then restart <code>npm run dev</code>.
          </li>
          <li>
            <strong>Vercel deployment:</strong> add <code>VITE_SUPABASE_URL</code> and
            <code>VITE_SUPABASE_ANON_KEY</code> in <em>Vercel → Project Settings → Environment Variables</em> and redeploy.
            Once live, visit <code>/admin/setup</code> to claim your first admin account.
          </li>
        </ol>
      </div>

      <div class="pt-3 border-t flex items-center justify-between gap-3 flex-wrap text-xs muted"
           style="border-color:var(--color-border)">
        <span>Need detailed instructions? See <code>docs/setup-supabase.md</code> in the repository.</span>
        <button type="button" data-reload class="btn btn-primary text-xs">Reload page</button>
      </div>
    </div>
  `;

  root.querySelector('[data-reload]')?.addEventListener('click', () => location.reload());
  return root;
}
