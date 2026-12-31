import {
  getIntegrationSettings,
  updateIntegrationSettings,
} from '../../services/integrations.js';
import { showToast } from '../../components/toast.js';
import { escapeHtml } from '../../lib/dom.js';

const DEFAULT_MODELS = {
  gemini: 'gemini-2.5-flash',
  openai: 'gpt-4o-mini',
  openrouter: 'google/gemini-2.5-flash',
};

export async function AdminIntegrationsPage() {
  const root = document.createElement('section');
  root.className = 'p-6 sm:p-8 max-w-3xl';

  let cfg;
  try {
    cfg = await getIntegrationSettings();
  } catch (e) {
    root.innerHTML = `
      <div class="card p-6 space-y-2" style="background:#fef2f2; color:#991b1b">
        <div class="font-semibold">Integrations table not initialized yet</div>
        <p class="text-sm">${escapeHtml(e.message || 'Apply migrations 035–036 via npx supabase db push --remote.')}</p>
      </div>`;
    return root;
  }

  function render() {
    root.innerHTML = `
      <header class="mb-6">
        <h1 class="text-2xl sm:text-3xl font-bold tracking-tight">Integrations (v2)</h1>
        <p class="muted text-sm mt-1">
          Configure AI Assistant (Gemini / OpenAI / OpenRouter), Direct Courier APIs (Steadfast &amp; Pathao),
          and Facebook Conversions API (CAPI). All API keys are stored write-only in <code>private.integration_secrets</code>
          and are never returned to the browser.
        </p>
      </header>

      <div class="rounded-lg p-4 mb-6 text-xs leading-relaxed"
           style="background:var(--color-primary-soft); border:1px solid color-mix(in srgb, var(--color-primary) 30%, transparent)">
        <strong>Vercel server setup:</strong> To use keys saved below from Vercel serverless functions
        (<code>/api/ai</code>, <code>/api/courier</code>, <code>/api/capi</code>), add your
        <code>SUPABASE_SERVICE_ROLE_KEY</code> (server-only — <strong>never</strong> prefix with <code>VITE_</code>)
        in <em>Vercel → Project Settings → Environment Variables</em>. Alternatively, you may place provider keys directly
        in Vercel Environment Variables.
      </div>

      <form data-form class="space-y-6" novalidate>
        <!-- 1. AI Assistant -->
        <section class="card p-5 sm:p-6 space-y-4">
          <div class="flex items-start justify-between gap-4">
            <div>
              <h2 class="font-semibold text-lg">AI Assistant</h2>
              <p class="text-xs muted mt-0.5">
                Draft Bangla/English product descriptions, Facebook captions, customer replies, and plain-language sales summaries.
              </p>
            </div>
            ${toggleHtml('ai_enabled', cfg.ai_enabled)}
          </div>

          <div class="grid sm:grid-cols-3 gap-4">
            <div>
              <label class="label" for="ai-provider">Provider</label>
              <select id="ai-provider" data-field="ai_provider" class="input">
                <option value="gemini"     ${cfg.ai_provider === 'gemini'     ? 'selected' : ''}>Google Gemini (Recommended)</option>
                <option value="openai"     ${cfg.ai_provider === 'openai'     ? 'selected' : ''}>OpenAI</option>
                <option value="openrouter" ${cfg.ai_provider === 'openrouter' ? 'selected' : ''}>OpenRouter</option>
              </select>
            </div>
            <div>
              <label class="label" for="ai-model">Model</label>
              <input id="ai-model" data-field="ai_model" class="input font-mono text-xs" maxlength="80"
                     value="${escapeHtml(cfg.ai_model || DEFAULT_MODELS[cfg.ai_provider] || 'gemini-2.5-flash')}" />
            </div>
            <div>
              <label class="label" for="ai-limit">Daily quota</label>
              <input id="ai-limit" data-field="ai_daily_limit" type="number" min="1" max="1000" class="input"
                     value="${Number(cfg.ai_daily_limit) || 50}" />
              <p class="text-[11px] muted mt-1">Used today: <strong>${cfg.ai_used_today ?? 0}</strong> / ${cfg.ai_daily_limit ?? 50}</p>
            </div>
          </div>

          <div class="grid sm:grid-cols-3 gap-4 pt-2 border-t" style="border-color:var(--color-border)">
            ${secretField('gemini_api_key', 'Gemini API Key', cfg.has_gemini_key, 'AIza...')}
            ${secretField('openai_api_key', 'OpenAI API Key', cfg.has_openai_key, 'sk-...')}
            ${secretField('openrouter_api_key', 'OpenRouter API Key', cfg.has_openrouter_key, 'sk-or-...')}
          </div>
        </section>

        <!-- 2. Steadfast Courier API -->
        <section class="card p-5 sm:p-6 space-y-4">
          <div class="flex items-start justify-between gap-4">
            <div>
              <h2 class="font-semibold text-lg">Steadfast Courier API</h2>
              <p class="text-xs muted mt-0.5">
                Book parcels in 1 click directly from Admin Order Detail and auto-save Steadfast tracking codes.
              </p>
            </div>
            ${toggleHtml('steadfast_enabled', cfg.steadfast_enabled)}
          </div>
          <div class="grid sm:grid-cols-2 gap-4">
            ${secretField('steadfast_api_key', 'Steadfast Api-Key', cfg.has_steadfast_keys, 'Paste Api-Key')}
            ${secretField('steadfast_secret_key', 'Steadfast Secret-Key', cfg.has_steadfast_keys, 'Paste Secret-Key')}
          </div>
        </section>

        <!-- 3. Pathao Courier API -->
        <section class="card p-5 sm:p-6 space-y-4">
          <div class="flex items-start justify-between gap-4">
            <div>
              <h2 class="font-semibold text-lg">Pathao Courier API</h2>
              <p class="text-xs muted mt-0.5">
                Direct parcel booking and delivery status sync via Pathao Merchant API.
              </p>
            </div>
            ${toggleHtml('pathao_enabled', cfg.pathao_enabled)}
          </div>
          <div class="grid sm:grid-cols-2 gap-4">
            <div>
              <label class="label" for="pathao-store">Pathao Store ID</label>
              <input id="pathao-store" data-field="pathao_store_id" class="input font-mono text-xs" maxlength="40"
                     placeholder="e.g. 123456" value="${escapeHtml(cfg.pathao_store_id || '')}" />
            </div>
            <div class="flex items-center pt-5">
              <label class="inline-flex items-center gap-2 text-sm cursor-pointer">
                <input type="checkbox" data-field="pathao_sandbox" ${cfg.pathao_sandbox ? 'checked' : ''} />
                <span>Use Pathao Sandbox environment</span>
              </label>
            </div>
            ${secretField('pathao_client_id', 'Client ID', cfg.has_pathao_credentials, 'Client ID')}
            ${secretField('pathao_client_secret', 'Client Secret', cfg.has_pathao_credentials, 'Client Secret')}
            ${secretField('pathao_username', 'Merchant Email / Username', cfg.has_pathao_credentials, 'you@store.com')}
            ${secretField('pathao_password', 'Merchant Password', cfg.has_pathao_credentials, 'Password')}
          </div>
        </section>

        <!-- 4. Facebook Conversions API (CAPI) -->
        <section class="card p-5 sm:p-6 space-y-4">
          <div class="flex items-start justify-between gap-4">
            <div>
              <h2 class="font-semibold text-lg">Facebook Conversions API (CAPI)</h2>
              <p class="text-xs muted mt-0.5">
                Sends server-side <code>Purchase</code> events deduplicated with your browser Facebook Pixel (set Pixel ID in <a href="/admin/site-settings" class="underline">Site settings</a>).
              </p>
            </div>
            ${toggleHtml('fb_capi_enabled', cfg.fb_capi_enabled)}
          </div>
          <div class="grid sm:grid-cols-2 gap-4">
            ${secretField('fb_capi_access_token', 'CAPI Access Token', cfg.has_fb_capi_token, 'EAA...')}
            <div>
              <label class="label" for="capi-test">Test Event Code <span class="muted">(optional)</span></label>
              <input id="capi-test" data-field="fb_capi_test_code" class="input font-mono text-xs" maxlength="40"
                     placeholder="e.g. TEST12345" value="${escapeHtml(cfg.fb_capi_test_code || '')}" />
              <p class="text-[11px] muted mt-1">Clear this before production traffic.</p>
            </div>
          </div>
        </section>

        <div class="flex justify-end">
          <button type="submit" data-save class="btn btn-primary">Save integrations</button>
        </div>
      </form>
    `;

    paintToggles(root);

    const providerSel = root.querySelector('[data-field="ai_provider"]');
    const modelInput = root.querySelector('[data-field="ai_model"]');
    providerSel.addEventListener('change', () => {
      const nextDefault = DEFAULT_MODELS[providerSel.value];
      if (nextDefault) modelInput.value = nextDefault;
    });

    const form = root.querySelector('[data-form]');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const saveBtn = form.querySelector('[data-save]');
      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving…';

      const payload = {
        ai_enabled:        !!form.querySelector('[data-toggle="ai_enabled"]').checked,
        ai_provider:       providerSel.value,
        ai_model:          modelInput.value.trim() || DEFAULT_MODELS[providerSel.value],
        ai_daily_limit:    Math.max(1, Math.min(1000, Number(form.querySelector('[data-field="ai_daily_limit"]').value) || 50)),
        steadfast_enabled: !!form.querySelector('[data-toggle="steadfast_enabled"]').checked,
        pathao_enabled:    !!form.querySelector('[data-toggle="pathao_enabled"]').checked,
        pathao_store_id:   form.querySelector('[data-field="pathao_store_id"]').value.trim(),
        pathao_sandbox:    !!form.querySelector('[data-field="pathao_sandbox"]').checked,
        fb_capi_enabled:   !!form.querySelector('[data-toggle="fb_capi_enabled"]').checked,
        fb_capi_test_code: form.querySelector('[data-field="fb_capi_test_code"]').value.trim(),
      };

      // Write-only secrets: include ONLY if newly entered or explicitly cleared.
      form.querySelectorAll('[data-secret]').forEach((inp) => {
        const key = inp.dataset.secret;
        const clearCb = form.querySelector(`[data-clear-secret="${key}"]`);
        const val = inp.value.trim();
        if (clearCb?.checked) payload[key] = '';
        else if (val) payload[key] = val;
      });

      try {
        cfg = await updateIntegrationSettings(payload);
        showToast('Integrations saved securely', { variant: 'success' });
        render();
      } catch (err) {
        showToast(err.message || 'Save failed', { variant: 'error' });
        saveBtn.disabled = false;
        saveBtn.textContent = 'Save integrations';
      }
    });
  }

  render();
  return root;
}

function secretField(key, label, isSaved, placeholder) {
  return `
    <div>
      <div class="flex items-center justify-between gap-2">
        <label class="label">${escapeHtml(label)}</label>
        ${isSaved
          ? `<span class="text-[10px] font-medium px-1.5 py-0.5 rounded-full" style="background:#dcfce7;color:#166534">Saved</span>`
          : `<span class="text-[10px] muted">Not set</span>`}
      </div>
      <input type="password" data-secret="${escapeHtml(key)}" autocomplete="new-password" maxlength="300"
             class="input font-mono text-xs"
             placeholder="${isSaved ? 'Leave blank to keep existing' : escapeHtml(placeholder)}" />
      ${isSaved ? `
        <label class="inline-flex items-center gap-1.5 text-[11px] muted mt-1 cursor-pointer">
          <input type="checkbox" data-clear-secret="${escapeHtml(key)}" />
          <span>Clear saved value</span>
        </label>` : ''}
    </div>
  `;
}

function toggleHtml(key, checked) {
  return `
    <label class="relative inline-flex shrink-0 cursor-pointer">
      <input data-toggle="${escapeHtml(key)}" type="checkbox" class="sr-only peer" ${checked ? 'checked' : ''} />
      <span class="block w-11 h-6 rounded-full transition" style="background: var(--color-border)"></span>
      <span class="absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow-sm transition"></span>
    </label>
  `;
}

function paintToggles(root) {
  root.querySelectorAll('[data-toggle]').forEach((cb) => {
    const track = cb.parentElement.querySelector('span:first-of-type');
    const dot = cb.parentElement.querySelector('span:last-of-type');
    const paint = () => {
      track.style.background = cb.checked ? 'var(--color-primary)' : 'var(--color-border)';
      dot.style.transform = cb.checked ? 'translateX(20px)' : 'translateX(0)';
    };
    paint();
    cb.addEventListener('change', paint);
  });
}
