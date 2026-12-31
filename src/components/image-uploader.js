import { uploadProductImage } from '../services/admin-products.js';
import { escapeHtml } from '../lib/dom.js';
import { safeImageSrc } from '../lib/safe-url.js';
import { showToast } from './toast.js';

export function ImageUploader({
  initialUrl = '',
  label = 'Image',
  size = 'md',
  upload = uploadProductImage,
  onChange = null,
  onRemove = null,
  allowIco = false,
} = {}) {
  let value = safeImageSrc(initialUrl || '');

  const wrap = document.createElement('div');
  wrap.className = 'space-y-2';

  const labelEl = document.createElement('div');
  labelEl.className = 'label';
  labelEl.textContent = label;
  wrap.appendChild(labelEl);

  const slot = document.createElement('div');
  slot.className = 'relative rounded-lg overflow-hidden';
  slot.style.background = 'var(--color-bg)';
  slot.style.border = '1px dashed var(--color-border)';
  slot.style.aspectRatio = '1 / 1';
  slot.style.maxWidth = size === 'sm' ? '180px' : 'none';
  wrap.appendChild(slot);

  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = allowIco
    ? 'image/jpeg,image/png,image/webp,image/gif,image/avif,.ico'
    : 'image/jpeg,image/png,image/webp,image/gif,image/avif';
  fileInput.className = 'sr-only';
  wrap.appendChild(fileInput);

  const urlRow = document.createElement('div');
  urlRow.className = 'flex items-center gap-2';
  urlRow.innerHTML = `<input data-url type="url" placeholder="…or paste an https:// image URL" class="input text-xs" />`;
  wrap.appendChild(urlRow);

  const urlInput = urlRow.querySelector('[data-url]');

  function paint() {
    if (value) {
      slot.style.borderStyle = 'solid';
      slot.innerHTML = `
        <img src="${escapeHtml(value)}" alt="" class="w-full h-full object-cover" />
        <div class="absolute inset-x-0 bottom-0 p-2 flex items-center gap-2"
             style="background: linear-gradient(to top, rgb(0 0 0 / 0.55), transparent)">
          <button type="button" data-replace
                  class="text-xs px-2 py-1 rounded bg-white/90 text-slate-900 hover:bg-white">
            Replace
          </button>
          <button type="button" data-clear
                  class="text-xs px-2 py-1 rounded text-white"
                  style="background: rgb(220 38 38 / 0.9)">
            Remove
          </button>
        </div>
      `;
      slot.querySelector('[data-replace]').addEventListener('click', () => fileInput.click());
      slot.querySelector('[data-clear]').addEventListener('click', () => {
        const prev = value;
        value = '';
        urlInput.value = '';
        paint();
        onRemove?.(prev);
        onChange?.(value);
      });
    } else {
      slot.style.borderStyle = 'dashed';
      slot.innerHTML = `
        <button type="button" data-pick
                class="absolute inset-0 w-full h-full flex flex-col items-center justify-center gap-2 text-sm muted hover:bg-[color:var(--color-primary-soft)] transition">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor"
               stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
            <polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>
          </svg>
          <span class="font-medium">Click to upload</span>
          <span class="text-xs">JPG / PNG / WebP up to 5 MB</span>
        </button>
      `;
      slot.querySelector('[data-pick]').addEventListener('click', () => fileInput.click());
    }
  }

  fileInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    fileInput.value = '';
    await doUpload(file);
  });

  urlInput.addEventListener('change', () => {
    const raw = urlInput.value.trim();
    if (!raw) return;
    const clean = safeImageSrc(raw);
    if (!clean) {
      showToast('Please paste a valid https:// image URL.', { variant: 'error' });
      urlInput.value = '';
      return;
    }
    const prev = value;
    value = clean;
    paint();
    if (prev && prev !== value) onRemove?.(prev);
    onChange?.(value);
  });

  async function doUpload(file) {
    const prev = value;
    showBusy(true);
    try {
      const { url } = await upload(file);
      value = safeImageSrc(url);
      urlInput.value = '';
      paint();
      if (prev && prev !== value) onRemove?.(prev);
      onChange?.(value);
    } catch (err) {
      showToast(err.message || 'Upload failed', { variant: 'error' });
    } finally {
      showBusy(false);
    }
  }

  function showBusy(b) {
    if (b) {
      slot.innerHTML = `
        <div class="absolute inset-0 flex items-center justify-center muted text-sm">
          <span class="inline-block w-4 h-4 mr-2 rounded-full border-2 border-current border-t-transparent animate-spin"></span>
          Uploading…
        </div>`;
    } else {
      paint();
    }
  }

  paint();

  return {
    el: wrap,
    getValue: () => value,
    setValue: (v) => { value = safeImageSrc(v || ''); paint(); },
  };
}
