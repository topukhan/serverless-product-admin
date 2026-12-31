import {
  getNotificationConfig,
  saveNotificationConfig,
  sendTestTelegram,
  sendTestEmail,
  getSystemHealth,
} from '../../services/admin-notifications.js';
import { showToast } from '../../components/toast.js';
import { escapeHtml } from '../../lib/dom.js';

export async function AdminNotificationsPage() {
  const root = document.createElement('section');
  root.className = 'p-6 sm:p-8 max-w-2xl';

  let cfg;
  try {
    cfg = await getNotificationConfig();
  } catch (e) {
    root.innerHTML = errorBox(e.message);
    return root;
  }

  let activeTab = 'telegram';

  function render() {
    root.innerHTML = `
      <header class="mb-6">
        <h1 class="text-2xl sm:text-3xl font-bold tracking-tight">Notifications</h1>
        <p class="muted text-sm mt-1">
          Push alerts when a customer places an order, asks a question, or leaves a review.
          Provider tokens are stored write-only in the database and never returned to the browser.
        </p>
      </header>

      <div class="card p-5 sm:p-6 mb-6">
        <label class="label" for="site-url">Site URL</label>
        <input id="site-url" data-site-url type="url" class="input" maxlength="300"
               placeholder="https://yourstore.com"
               value="${escapeHtml(cfg.site_url || '')}" />
        <p class="text-xs muted mt-1.5">
          Added to order alerts as a clickable admin link.
        </p>
      </div>

      <div class="card p-5 sm:p-6 mb-6 space-y-4">
        <div class="flex items-start gap-4">
          <div class="flex-1">
            <div class="font-medium">Notifications enabled</div>
            <p class="text-xs muted mt-0.5">Master switch — turn off to silence every channel without losing config.</p>
          </div>
          ${bigToggle('master', cfg.enabled)}
        </div>
        <div class="pt-2 border-t" style="border-color:var(--color-border)">
          <div class="text-sm font-medium mb-2">Notify me on</div>
          ${eventRow('order',    'New orders',    cfg.notify_on_order)}
          ${eventRow('question', 'New questions', cfg.notify_on_question)}
          ${eventRow('review',   'New reviews',   cfg.notify_on_review)}
        </div>
      </div>

      <div class="flex gap-1 mb-4" role="tablist" data-tabs>
        ${tabBtn('telegram', 'Telegram', activeTab)}
        ${tabBtn('email',    'Email',    activeTab)}
      </div>

      <div data-panel-telegram class="${activeTab === 'telegram' ? '' : 'hidden'}">${telegramPanel(cfg)}</div>
      <div data-panel-email class="${activeTab === 'email' ? '' : 'hidden'}">${emailPanel(cfg)}</div>

      <div class="mt-6 flex justify-end">
        <button data-save type="button" class="btn btn-primary">Save</button>
      </div>

      <section data-outbox class="card p-5 sm:p-6 mt-8">
        <h2 class="font-semibold">Recent delivery log</h2>
        <p class="muted text-xs mt-1">Loading outbox status…</p>
      </section>
    `;

    const masterCb = root.querySelector('[data-toggle="master"]');
    const telegramEl = root.querySelector('[data-panel-telegram]');
    const emailEl = root.querySelector('[data-panel-email]');

    paintAllToggles(root);

    root.querySelectorAll('[data-tab]').forEach((b) => {
      b.addEventListener('click', () => {
        activeTab = b.dataset.tab;
        root.querySelectorAll('[data-tab]').forEach((x) => paintTab(x, activeTab));
        telegramEl.classList.toggle('hidden', activeTab !== 'telegram');
        emailEl.classList.toggle('hidden', activeTab !== 'email');
      });
    });

    root.querySelector('[data-save]').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true; btn.textContent = 'Saving…';
      try {
        const tgTokenInput = root.querySelector('[data-tg-token]').value.trim();
        const clearTg = !!root.querySelector('[data-clear-tg]')?.checked;
        const emailKeyInput = root.querySelector('[data-email-key]').value.trim();
        const clearEmail = !!root.querySelector('[data-clear-email]')?.checked;

        const payload = {
          site_url:           root.querySelector('[data-site-url]').value.trim() || null,
          enabled:            masterCb.checked,
          notify_on_order:    root.querySelector('[data-event-order]').checked,
          notify_on_question: root.querySelector('[data-event-question]').checked,
          notify_on_review:   root.querySelector('[data-event-review]').checked,
          telegram_enabled:   root.querySelector('[data-toggle="telegram-enabled"]').checked,
          telegram_chat_id:   root.querySelector('[data-tg-chat]').value.trim() || null,
          email_enabled:      root.querySelector('[data-toggle="email-enabled"]').checked,
          email_from:         root.querySelector('[data-email-from]').value.trim() || null,
          email_to:           root.querySelector('[data-email-to]').value.trim() || null,
        };
        // Only send secret fields when explicitly updated or cleared.
        if (clearTg) payload.telegram_bot_token = '';
        else if (tgTokenInput) payload.telegram_bot_token = tgTokenInput;

        if (clearEmail) payload.email_api_key = '';
        else if (emailKeyInput) payload.email_api_key = emailKeyInput;

        cfg = await saveNotificationConfig(payload);
        showToast('Settings saved', { variant: 'success' });
        render();
      } catch (err) {
        showToast(err.message || 'Save failed', { variant: 'error' });
        btn.disabled = false; btn.textContent = 'Save';
      }
    });

    root.querySelector('[data-test-telegram]').addEventListener('click', async (e) => {
      await runTest(e.currentTarget, sendTestTelegram, 'Test sent — check Telegram');
    });
    root.querySelector('[data-test-email]').addEventListener('click', async (e) => {
      await runTest(e.currentTarget, sendTestEmail, 'Test sent — check your inbox');
    });

    loadOutbox(root.querySelector('[data-outbox]'));
  }

  render();
  return root;
}

async function loadOutbox(slot) {
  if (!slot) return;
  try {
    const health = await getSystemHealth();
    const recent = Array.isArray(health?.recent_outbox) ? health.recent_outbox : [];
    const failedCount = health?.failed_notifications_24h ?? 0;
    slot.innerHTML = `
      <div class="flex items-center justify-between gap-2 mb-3">
        <h2 class="font-semibold">Recent delivery log</h2>
        <span class="text-xs px-2 py-0.5 rounded-full font-medium"
              style="background:${failedCount > 0 ? '#fee2e2' : '#dcfce7'}; color:${failedCount > 0 ? '#991b1b' : '#166534'}">
          ${failedCount > 0 ? `${failedCount} failed (24h)` : 'All healthy'}
        </span>
      </div>
      ${recent.length === 0
        ? `<p class="text-xs muted">No notifications queued yet.</p>`
        : `<ul class="divide-y text-xs" style="border-color:var(--color-border)">
            ${recent.slice(0, 10).map((r) => `
              <li class="py-2 flex items-start justify-between gap-3">
                <div class="min-w-0">
                  <div class="font-medium">${escapeHtml(r.channel)} · ${escapeHtml(r.event_type)}</div>
                  ${r.last_error ? `<div class="mt-0.5 break-words" style="color:#b91c1c">${escapeHtml(r.last_error)}</div>` : ''}
                </div>
                <div class="text-right shrink-0">
                  <span class="px-1.5 py-0.5 rounded font-medium"
                        style="background:${r.status === 'failed' ? '#fee2e2' : '#f3f4f6'}; color:${r.status === 'failed' ? '#991b1b' : '#374151'}">
                    ${escapeHtml(r.status)}
                  </span>
                  <div class="muted text-[10px] mt-0.5">${new Date(r.created_at).toLocaleString()}</div>
                </div>
              </li>
            `).join('')}
          </ul>`}
    `;
  } catch {
    slot.innerHTML = `
      <h2 class="font-semibold">Recent delivery log</h2>
      <p class="text-xs muted mt-1">Outbox telemetry will appear after applying database migration 031+.</p>`;
  }
}

async function runTest(btn, fn, successMsg) {
  btn.disabled = true; const prev = btn.textContent; btn.textContent = 'Sending…';
  try {
    await fn();
    showToast(successMsg, { variant: 'success' });
  } catch (err) {
    showToast(err.message || 'Test failed — save first?', { variant: 'error' });
  } finally {
    btn.disabled = false; btn.textContent = prev;
  }
}

function telegramPanel(cfg) {
  const hasToken = !!cfg.has_telegram_token;
  return `
    <div class="card p-5 sm:p-6 space-y-5">
      <div class="flex items-start gap-4">
        <div class="flex-1">
          <h2 class="font-semibold">Telegram</h2>
          <p class="text-xs muted mt-0.5">
            Free, instant push to your phone. Token from @BotFather, chat ID from @userinfobot.
          </p>
        </div>
        ${bigToggle('telegram-enabled', cfg.telegram_enabled !== false)}
      </div>

      <details class="rounded-md p-3" style="background: var(--color-bg)">
        <summary class="text-sm font-medium cursor-pointer">How to set up</summary>
        <ol class="text-xs muted list-decimal pl-5 mt-3 space-y-1.5">
          <li>Telegram → search <strong>@BotFather</strong> → send <code>/newbot</code> → copy the token.</li>
          <li>Open your new bot's chat → tap <strong>Start</strong> → send any message.</li>
          <li>Search <strong>@userinfobot</strong> → <code>/start</code> → copy your numeric chat ID.</li>
          <li>Paste both below, click <strong>Save</strong>, then <strong>Send test</strong>.</li>
        </ol>
      </details>

      <div>
        <div class="flex items-center justify-between">
          <label class="label" for="tg-token">Bot token</label>
          ${hasToken
            ? `<span class="text-[11px] font-medium px-2 py-0.5 rounded-full" style="background:#dcfce7; color:#166534">Saved securely</span>`
            : `<span class="text-[11px] muted">Not set</span>`}
        </div>
        <input id="tg-token" data-tg-token type="password" maxlength="200" autocomplete="new-password"
               class="input font-mono text-xs"
               placeholder="${hasToken ? 'Leave blank to keep existing token, or paste a new one…' : '123456789:ABC...'}" />
        ${hasToken ? `
          <label class="inline-flex items-center gap-2 text-xs muted mt-2 cursor-pointer">
            <input type="checkbox" data-clear-tg />
            <span>Remove saved bot token on save</span>
          </label>` : ''}
      </div>
      <div>
        <label class="label" for="tg-chat">Chat ID</label>
        <input id="tg-chat" data-tg-chat type="text" maxlength="60" autocomplete="off"
               class="input font-mono text-xs"
               placeholder="123456789"
               value="${escapeHtml(cfg.telegram_chat_id || '')}" />
        <p class="text-xs muted mt-1">For groups, prefix with <code>-100</code>.</p>
      </div>

      <div class="flex justify-end">
        <button data-test-telegram type="button" class="btn btn-ghost text-sm">Send test</button>
      </div>
    </div>
  `;
}

function emailPanel(cfg) {
  const hasKey = !!cfg.has_email_api_key;
  return `
    <div class="card p-5 sm:p-6 space-y-5">
      <div class="flex items-start gap-4">
        <div class="flex-1">
          <h2 class="font-semibold">Email (via Resend)</h2>
          <p class="text-xs muted mt-0.5">
            Free 100 emails/day on <a href="https://resend.com" target="_blank" rel="noopener noreferrer" class="underline">Resend</a>.
          </p>
        </div>
        ${bigToggle('email-enabled', cfg.email_enabled)}
      </div>

      <div>
        <div class="flex items-center justify-between">
          <label class="label" for="em-key">Resend API key</label>
          ${hasKey
            ? `<span class="text-[11px] font-medium px-2 py-0.5 rounded-full" style="background:#dcfce7; color:#166534">Saved securely</span>`
            : `<span class="text-[11px] muted">Not set</span>`}
        </div>
        <input id="em-key" data-email-key type="password" maxlength="200" autocomplete="new-password"
               class="input font-mono text-xs"
               placeholder="${hasKey ? 'Leave blank to keep existing API key, or paste a new one…' : 're_...'}" />
        ${hasKey ? `
          <label class="inline-flex items-center gap-2 text-xs muted mt-2 cursor-pointer">
            <input type="checkbox" data-clear-email />
            <span>Remove saved API key on save</span>
          </label>` : ''}
      </div>
      <div class="grid sm:grid-cols-2 gap-4">
        <div>
          <label class="label" for="em-from">From</label>
          <input id="em-from" data-email-from type="text" maxlength="160"
                 class="input text-sm"
                 placeholder="onboarding@resend.dev"
                 value="${escapeHtml(cfg.email_from || 'onboarding@resend.dev')}" />
        </div>
        <div>
          <label class="label" for="em-to">To</label>
          <input id="em-to" data-email-to type="email" maxlength="160"
                 class="input text-sm"
                 placeholder="you@example.com"
                 value="${escapeHtml(cfg.email_to || '')}" />
        </div>
      </div>

      <div class="flex justify-end">
        <button data-test-email type="button" class="btn btn-ghost text-sm">Send test</button>
      </div>
    </div>
  `;
}

function tabBtn(key, label, active) {
  const isActive = key === active;
  return `
    <button data-tab="${key}"
            class="text-sm px-4 py-2 rounded-md transition"
            style="border:1px solid ${isActive ? 'var(--color-primary)' : 'var(--color-border)'};
                   background:${isActive ? 'var(--color-primary)' : 'var(--color-surface)'};
                   color:${isActive ? 'var(--color-primary-fg, #fff)' : 'var(--color-text)'}">
      ${escapeHtml(label)}
    </button>
  `;
}

function paintTab(btn, active) {
  const isActive = btn.dataset.tab === active;
  btn.style.background = isActive ? 'var(--color-primary)' : 'var(--color-surface)';
  btn.style.color = isActive ? 'var(--color-primary-fg, #fff)' : 'var(--color-text)';
  btn.style.borderColor = isActive ? 'var(--color-primary)' : 'var(--color-border)';
}

function bigToggle(key, initial) {
  return `
    <label class="relative inline-flex shrink-0 cursor-pointer">
      <input data-toggle="${key}"
             type="checkbox" class="sr-only peer" ${initial ? 'checked' : ''} />
      <span class="block w-11 h-6 rounded-full transition" style="background: var(--color-border)"></span>
      <span class="absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow-sm transition"></span>
    </label>
  `;
}

function eventRow(key, label, initial) {
  return `
    <label class="flex items-center gap-3 py-1.5">
      <input data-event-${key} type="checkbox" class="sr-only peer" ${initial ? 'checked' : ''} />
      <span class="relative inline-block w-9 h-5 rounded-full transition shrink-0"
            style="background: var(--color-border)" data-track-event="${key}">
        <span class="absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow-sm transition"
              data-dot-event="${key}"></span>
      </span>
      <span class="text-sm">${escapeHtml(label)}</span>
    </label>
  `;
}

function paintAllToggles(root) {
  root.querySelectorAll('[data-toggle]').forEach((cb) => {
    const track = cb.parentElement.querySelector('span:first-of-type');
    const dot   = cb.parentElement.querySelector('span:last-of-type');
    function paint() {
      if (cb.checked) {
        track.style.background = 'var(--color-primary)';
        dot.style.transform = 'translateX(20px)';
      } else {
        track.style.background = 'var(--color-border)';
        dot.style.transform = 'translateX(0)';
      }
    }
    paint();
    cb.addEventListener('change', paint);
  });

  ['order', 'question', 'review'].forEach((k) => {
    const cb = root.querySelector(`[data-event-${k}]`);
    if (!cb) return;
    const track = root.querySelector(`[data-track-event="${k}"]`);
    const dot   = root.querySelector(`[data-dot-event="${k}"]`);
    function paint() {
      if (cb.checked) {
        track.style.background = 'var(--color-primary)';
        dot.style.transform = 'translateX(16px)';
      } else {
        track.style.background = 'var(--color-border)';
        dot.style.transform = 'translateX(0)';
      }
    }
    paint();
    cb.addEventListener('change', paint);
  });
}

function errorBox(msg) {
  return `
    <div class="p-6 rounded-lg" style="background:#fef2f2;color:#991b1b">
      Failed to load settings: ${escapeHtml(msg)}
    </div>`;
}
