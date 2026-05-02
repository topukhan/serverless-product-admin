import { getSiteContent, updateSiteContent } from '../../services/site-content.js';
import { showToast } from '../../components/toast.js';
import { escapeHtml } from '../../lib/dom.js';

export async function AdminContactPage() {
  const root = document.createElement('section');
  root.className = 'p-6 sm:p-8 max-w-3xl';

  let content;
  try { content = await getSiteContent(); }
  catch (e) { root.innerHTML = errorBox(e.message); return root; }

  const v = (k) => escapeHtml(content[k] ?? '');

  root.innerHTML = `
    <header class="mb-6 flex items-end justify-between flex-wrap gap-3">
      <div>
        <h1 class="text-2xl sm:text-3xl font-bold tracking-tight">Contact details</h1>
        <p class="muted text-sm mt-1">Shown to customers at <code>#/contact</code> and in the footer.</p>
      </div>
      <a href="#/contact" target="_blank" class="btn btn-ghost text-sm">Preview ↗</a>
    </header>

    <form data-form class="card p-5 sm:p-6 space-y-5" novalidate>
      <div class="grid sm:grid-cols-2 gap-4">
        <div>
          <label class="label">Phone</label>
          <input data-field="contact_phone" class="input" maxlength="40" value="${v('contact_phone')}" />
        </div>
        <div>
          <label class="label">Email</label>
          <input data-field="contact_email" type="email" class="input" maxlength="120" value="${v('contact_email')}" />
        </div>
      </div>

      <div>
        <label class="label">Address</label>
        <textarea data-field="contact_address" class="input" rows="2" maxlength="300">${v('contact_address')}</textarea>
      </div>

      <div>
        <label class="label">Hours</label>
        <input data-field="contact_hours" class="input" maxlength="120" value="${v('contact_hours')}"
               placeholder="Sun–Thu, 10am – 9pm" />
      </div>

      <div>
        <label class="label">Map link <span class="muted">(optional)</span></label>
        <input data-field="contact_map_url" class="input" maxlength="500" value="${v('contact_map_url')}"
               placeholder="https://maps.app.goo.gl/…" />
        <p class="text-xs muted mt-1">Renders as an "Open in Maps" button on the contact page.</p>
      </div>

      <div class="pt-4 border-t" style="border-color:var(--color-border)">
        <label class="label">External link <span class="muted">(optional)</span></label>
        <p class="text-xs muted -mt-1 mb-2">A primary button on the contact page — for WhatsApp, Telegram, Messenger, etc.</p>
        <div class="grid sm:grid-cols-[200px_1fr] gap-3">
          <input data-field="contact_external_label" class="input" maxlength="40"
                 placeholder="Chat on WhatsApp" value="${v('contact_external_label')}" />
          <input data-field="contact_external_url" class="input" maxlength="500"
                 placeholder="https://wa.me/…" value="${v('contact_external_url')}" />
        </div>
      </div>

      <div class="flex justify-end pt-2">
        <button data-submit type="submit" class="btn btn-primary">Save</button>
      </div>
    </form>
  `;

  const form = root.querySelector('[data-form]');
  const submitBtn = form.querySelector('[data-submit]');

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const get = (n) => form.querySelector(`[data-field="${n}"]`)?.value.trim() || null;
    const payload = {
      contact_phone:          get('contact_phone'),
      contact_email:          get('contact_email'),
      contact_address:        get('contact_address'),
      contact_hours:          get('contact_hours'),
      contact_map_url:        get('contact_map_url'),
      contact_external_label: get('contact_external_label'),
      contact_external_url:   get('contact_external_url'),
    };
    submitBtn.disabled = true; submitBtn.textContent = 'Saving…';
    try {
      await updateSiteContent(payload);
      showToast('Contact details saved', { variant: 'success' });
    } catch (err) {
      showToast(err.message || 'Save failed', { variant: 'error' });
    } finally {
      submitBtn.disabled = false; submitBtn.textContent = 'Save';
    }
  });

  return root;
}

function errorBox(msg) {
  return `<div class="p-6 rounded-lg" style="background:#fef2f2;color:#991b1b">
    Failed to load: ${escapeHtml(msg)}
  </div>`;
}
