import { getSiteContent, updateSiteContent } from '../../services/site-content.js';
import { showToast } from '../../components/toast.js';
import { escapeHtml } from '../../lib/dom.js';

export async function AdminAboutPage() {
  const root = document.createElement('section');
  root.className = 'p-6 sm:p-8 max-w-4xl';

  let content;
  try { content = await getSiteContent(); }
  catch (e) { root.innerHTML = errorBox(e.message); return root; }

  root.innerHTML = `
    <header class="mb-6 flex items-end justify-between flex-wrap gap-3">
      <div>
        <h1 class="text-2xl sm:text-3xl font-bold tracking-tight">About page</h1>
        <p class="muted text-sm mt-1">Tell visitors who you are. Saved content appears at <code>#/about</code>.</p>
      </div>
      <div class="flex items-center gap-2">
        <a href="#/about" target="_blank" class="btn btn-ghost text-sm">Preview ↗</a>
        <button data-save type="button" class="btn btn-primary text-sm">Save</button>
      </div>
    </header>

    <div class="card overflow-hidden" data-shell>
      <div data-editor style="min-height: 420px"></div>
    </div>
    <p data-meta class="muted text-xs mt-3"></p>
  `;

  const editorEl = root.querySelector('[data-editor]');
  const metaEl   = root.querySelector('[data-meta]');
  const saveBtn  = root.querySelector('[data-save]');

  // Lazy-load Quill + its theme CSS only when this admin page is opened.
  // Vite tree-shakes Quill out of the customer bundle entirely.
  await import('quill/dist/quill.snow.css');
  const { default: Quill } = await import('quill');

  const quill = new Quill(editorEl, {
    theme: 'snow',
    placeholder: 'Write something compelling about your shop…',
    modules: {
      toolbar: [
        [{ header: [2, 3, false] }],
        ['bold', 'italic', 'underline', 'strike'],
        [{ list: 'ordered' }, { list: 'bullet' }, 'blockquote'],
        ['link', 'clean'],
      ],
    },
  });

  if (content.about_html) quill.clipboard.dangerouslyPasteHTML(content.about_html);

  function paintMeta() {
    const text = quill.getText().trim();
    const words = text ? text.split(/\s+/).length : 0;
    const last = content.about_updated_at
      ? `Last saved ${new Date(content.about_updated_at).toLocaleString()}`
      : 'Not saved yet';
    metaEl.textContent = `${words} word${words === 1 ? '' : 's'} · ${last}`;
  }
  paintMeta();
  quill.on('text-change', paintMeta);

  saveBtn.addEventListener('click', async () => {
    saveBtn.disabled = true; saveBtn.textContent = 'Saving…';
    try {
      const html = quill.root.innerHTML;
      const updated = await updateSiteContent({ about_html: html });
      content = { ...content, ...updated };
      paintMeta();
      showToast('About page saved', { variant: 'success' });
    } catch (err) {
      showToast(err.message || 'Save failed', { variant: 'error' });
    } finally {
      saveBtn.disabled = false; saveBtn.textContent = 'Save';
    }
  });

  return root;
}

function errorBox(msg) {
  return `<div class="p-6 rounded-lg" style="background:#fef2f2;color:#991b1b">
    Failed to load: ${escapeHtml(msg)}
  </div>`;
}
