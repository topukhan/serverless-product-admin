import {
  getAdminProduct,
  getAllCategories,
  createProduct,
  updateProduct,
  deleteProductImageByUrl,
} from '../../services/admin-products.js';
import { getProductVariants, syncProductVariants } from '../../services/variants.js';
import { requestAiAssistant } from '../../services/integrations.js';
import { sanitizeHtml } from '../../lib/sanitize.js';
import { ImageUploader } from '../../components/image-uploader.js';
import { showToast } from '../../components/toast.js';
import { navigate } from '../../services/router.js';
import { escapeHtml } from '../../lib/dom.js';

const GALLERY_SLOTS = 3;

export async function AdminProductEdit({ id } = {}) {
  const isEdit = !!id;

  const root = document.createElement('section');
  root.className = 'p-6 sm:p-8 max-w-3xl';

  let product = {
    name: '',
    slug: '',
    description: '',
    price: 0,
    discount_price: null,
    stock: 0,
    reserved_quantity: 0,
    sold_count: 0,
    display_order: 0,
    is_featured: false,
    is_published: true,
    image_url: '',
    gallery_urls: [],
    category_ids: [],
  };
  let categories = [];
  let variants = [];

  try {
    const tasks = [getAllCategories()];
    if (isEdit) {
      tasks.unshift(getAdminProduct(id));
      tasks.push(getProductVariants(id, { includeInactive: true }));
    }
    const results = await Promise.all(tasks);
    if (isEdit) [product, categories, variants] = results;
    else        [categories] = results;
  } catch (e) {
    root.innerHTML = `<div class="p-6 rounded-lg" style="background:#fef2f2;color:#991b1b">${escapeHtml(e.message)}</div>`;
    return root;
  }

  // Remember initial storage URLs so replaced/removed images can be cleaned up on save.
  const originalUrls = new Set(
    [product.image_url, ...(Array.isArray(product.gallery_urls) ? product.gallery_urls : [])].filter(Boolean)
  );

  const form = document.createElement('form');
  form.className = 'space-y-6';

  /* Header */
  const header = document.createElement('div');
  header.className = 'flex items-end justify-between flex-wrap gap-3';
  header.innerHTML = `
    <div>
      <a href="/admin/products" class="text-xs muted hover:underline">← Products</a>
      <h1 class="text-2xl sm:text-3xl font-bold tracking-tight mt-1">
        ${isEdit ? 'Edit product' : 'New product'}
      </h1>
    </div>
    <div class="flex gap-2">
      <a href="/admin/products" class="btn btn-ghost">Cancel</a>
      <button type="submit" class="btn btn-primary" data-save>Save</button>
    </div>
  `;
  form.appendChild(header);

  /* Basic info — Quill rich-text editor for description */
  const basic = section('Basics', `
    <div class="grid sm:grid-cols-2 gap-4">
      <div class="sm:col-span-2">
        <label class="label" for="f-name">Name</label>
        <input id="f-name" name="name" required maxlength="120" class="input"
               value="${escapeHtml(product.name)}" placeholder="Product name" />
      </div>
      <div class="sm:col-span-2">
        <label class="label" for="f-slug">URL slug <span class="muted">(optional — auto-generated)</span></label>
        <input id="f-slug" name="slug" maxlength="120" class="input font-mono text-sm"
               value="${escapeHtml(product.slug || '')}" placeholder="e.g. blue-cotton-panjabi" />
        <p class="text-[11px] muted mt-1">Used for clean shareable links like <code>/product/blue-cotton-panjabi</code>.</p>
      </div>
    </div>
    <div class="mt-4">
      <div class="flex items-center justify-between gap-2 flex-wrap mb-1.5">
        <label class="label mb-0">Description</label>
        <div class="flex items-center gap-1.5 flex-wrap">
          <select data-ai-lang class="input text-xs py-1" style="width:auto">
            <option value="bn">বাংলা</option>
            <option value="both">বাংলা + EN</option>
            <option value="en">English</option>
          </select>
          <button type="button" data-ai-desc class="btn btn-ghost text-xs">✨ AI Description</button>
          <button type="button" data-ai-fb class="btn btn-ghost text-xs">✨ FB Caption</button>
        </div>
      </div>
      <div class="rounded-lg overflow-hidden" style="border:1px solid var(--color-border)">
        <div data-desc-editor style="min-height:200px">
          <div class="p-4 text-xs muted">Loading editor…</div>
        </div>
      </div>
      <p class="text-xs muted mt-1">Rich text supported — headings, bold, italic, lists, links.</p>
      <div data-fb-caption-box class="hidden mt-3 p-3.5 rounded-lg space-y-2" style="background:var(--color-bg); border:1px solid var(--color-border)">
        <div class="flex items-center justify-between gap-2">
          <span class="text-xs font-semibold">Facebook Post Caption (AI Draft)</span>
          <div class="flex gap-2">
            <button type="button" data-copy-fb class="btn btn-primary text-xs py-1">Copy caption</button>
            <button type="button" data-close-fb class="text-xs muted hover:underline">Close</button>
          </div>
        </div>
        <textarea data-fb-caption-text class="input text-xs" rows="6"></textarea>
      </div>
    </div>
    <div class="mt-4 pt-4 border-t grid sm:grid-cols-2 gap-3" style="border-color:var(--color-border)">
      <label class="flex items-center gap-2.5 text-sm cursor-pointer">
        <input type="checkbox" name="is_published" ${product.is_published !== false ? 'checked' : ''}
               class="w-4 h-4" style="accent-color: var(--color-primary)" />
        <span>
          <span class="font-medium">Published</span>
          <span class="block text-xs muted">Visible in storefront & social previews.</span>
        </span>
      </label>
      <label class="flex items-center gap-2.5 text-sm cursor-pointer">
        <input type="checkbox" name="is_featured" ${product.is_featured ? 'checked' : ''}
               class="w-4 h-4" style="accent-color: var(--color-primary)" />
        <span>
          <span class="font-medium">Featured on home page</span>
          <span class="block text-xs muted">Highlights this product in the home showcase.</span>
        </span>
      </label>
    </div>
  `);
  form.appendChild(basic);

  // Lazy-load Quill — keep a promise + loaded flag so submitting before Quill
  // finishes loading NEVER wipes an existing description!
  let quill = null;
  let quillLoaded = false;
  const quillReady = (async () => {
    try {
      await import('quill/dist/quill.snow.css');
      const { default: Quill } = await import('quill');
      const editorEl = basic.querySelector('[data-desc-editor]');
      editorEl.innerHTML = '';
      quill = new Quill(editorEl, {
        theme: 'snow',
        placeholder: 'What is this product?',
        modules: {
          toolbar: [
            [{ header: [2, 3, false] }],
            ['bold', 'italic', 'underline', 'strike'],
            [{ list: 'ordered' }, { list: 'bullet' }, 'blockquote'],
            ['link', 'clean'],
          ],
        },
      });
      if (product.description) {
        quill.clipboard.dangerouslyPasteHTML(product.description);
      }
      quillLoaded = true;
    } catch (err) {
      console.warn('[product-edit] Quill failed to load:', err);
    }
  })();

  /* Pricing, stock, sold */
  const reserved = Math.max(0, Number(product.reserved_quantity) || 0);
  const pricing = section('Pricing & inventory', `
    <div class="grid sm:grid-cols-2 lg:grid-cols-5 gap-4">
      <div>
        <label class="label" for="f-price">Regular price (৳)</label>
        <input id="f-price" name="price" type="number" min="0" step="0.01" required
               class="input" value="${Number(product.price) || 0}" />
      </div>
      <div>
        <label class="label" for="f-discount">Discount price (৳)</label>
        <input id="f-discount" name="discount_price" type="number" min="0" step="0.01"
               class="input" placeholder="Optional"
               value="${product.discount_price != null ? Number(product.discount_price) : ''}" />
        <p class="text-[11px] muted mt-1">Leave empty for no discount.</p>
      </div>
      <div>
        <label class="label" for="f-stock">Stock on hand</label>
        <input id="f-stock" name="stock" type="number" min="0" step="1" required
               class="input" value="${Number(product.stock) || 0}" />
        ${reserved > 0 ? `<p class="text-[11px] muted mt-1">${reserved} currently reserved by pending orders.</p>` : ''}
      </div>
      <div>
        <label class="label" for="f-sold">Sold</label>
        <input id="f-sold" name="sold_count" type="number" min="0" step="1"
               class="input" value="${Number(product.sold_count) || 0}" />
      </div>
      <div>
        <label class="label" for="f-display-order">Display order</label>
        <input id="f-display-order" name="display_order" type="number" min="0" step="1"
               class="input" value="${Number(product.display_order) || 0}" />
      </div>
    </div>
    <p class="text-xs muted mt-2">
      Lower display order numbers appear first. Visibility of stock and sold count
      is controlled in <a href="/admin/site-settings" class="underline">Site settings</a>.
    </p>
  `);
  form.appendChild(pricing);

  /* Images */
  const thumbUploader = ImageUploader({ initialUrl: product.image_url || '', label: 'Thumbnail (main image)' });
  const gallerySlots  = [];
  for (let i = 0; i < GALLERY_SLOTS; i++) {
    const u = ImageUploader({
      initialUrl: product.gallery_urls?.[i] || '',
      label: `Gallery image ${i + 1}`,
      size: 'sm',
    });
    gallerySlots.push(u);
  }

  const images = section('Images', '');
  const imagesBody = images.querySelector('[data-body]');
  imagesBody.appendChild(thumbUploader.el);
  const galleryWrap = document.createElement('div');
  galleryWrap.className = 'mt-6 pt-6 border-t';
  galleryWrap.style.borderColor = 'var(--color-border)';
  galleryWrap.innerHTML = `
    <div class="flex items-baseline justify-between mb-3">
      <div class="label mb-0">Gallery (up to ${GALLERY_SLOTS})</div>
      <span class="text-xs muted">Optional. Shown as thumbnails under the main image.</span>
    </div>
    <div class="grid grid-cols-1 sm:grid-cols-3 gap-4" data-gallery-grid></div>
  `;
  const grid = galleryWrap.querySelector('[data-gallery-grid]');
  gallerySlots.forEach((u) => grid.appendChild(u.el));
  imagesBody.appendChild(galleryWrap);
  form.appendChild(images);

  /* Categories */
  const cats = section('Categories', categoriesMarkup(categories, product.category_ids));
  const catCheckboxes = cats.querySelectorAll('input[name="category"]');
  form.appendChild(cats);

  /* Product Variants (Optional Size/Color/Option matrix) */
  let variantRows = (variants || []).map((v) => ({
    id: v.id || null,
    label: v.label || '',
    sku: v.sku || '',
    price: v.price != null ? String(v.price) : '',
    discount_price: v.discount_price != null ? String(v.discount_price) : '',
    stock: String(v.stock ?? 0),
    reserved_quantity: Number(v.reserved_quantity) || 0,
    is_active: v.is_active !== false,
  }));

  const varSec = section('Variants (optional — Size / Color / Option)', `
    <div class="flex items-center justify-between gap-2 mb-3 flex-wrap">
      <p class="text-xs muted">
        Leave empty for simple single-option products. When variants exist, customers pick an option and each variant tracks its own stock &amp; atomic reservation.
      </p>
      <button type="button" data-add-variant class="btn btn-ghost text-xs shrink-0">+ Add variant</button>
    </div>
    <div data-variant-list class="space-y-2.5"></div>
  `);
  form.appendChild(varSec);

  const varListEl = varSec.querySelector('[data-variant-list]');

  function syncVariantsFromDom() {
    const domRows = Array.from(varListEl.querySelectorAll('[data-var-row]'));
    if (!domRows.length) return;
    variantRows = domRows.map((row) => ({
      id: row.dataset.varId || null,
      label: row.querySelector('[data-v-label]').value,
      sku: row.querySelector('[data-v-sku]').value,
      price: row.querySelector('[data-v-price]').value,
      discount_price: row.querySelector('[data-v-disc]').value,
      stock: row.querySelector('[data-v-stock]').value,
      reserved_quantity: Number(row.dataset.varReserved) || 0,
      is_active: row.querySelector('[data-v-active]').checked,
    }));
  }

  function paintVariants() {
    if (variantRows.length === 0) {
      varListEl.innerHTML = `<p class="text-xs muted py-2">No variants configured — using base product stock &amp; price.</p>`;
      return;
    }
    varListEl.replaceChildren(...variantRows.map((v, idx) => {
      const row = document.createElement('div');
      row.dataset.varRow = '';
      if (v.id) row.dataset.varId = v.id;
      row.dataset.varReserved = String(v.reserved_quantity || 0);
      row.className = 'p-3 rounded-lg grid sm:grid-cols-6 gap-2 items-end';
      row.style.cssText = 'background:var(--color-bg); border:1px solid var(--color-border)';
      row.innerHTML = `
        <div class="sm:col-span-2">
          <label class="label text-[11px]">Option label *</label>
          <input data-v-label class="input text-xs" maxlength="80" placeholder="e.g. Large / Black" value="${escapeHtml(v.label)}" />
        </div>
        <div>
          <label class="label text-[11px]">SKU</label>
          <input data-v-sku class="input text-xs font-mono" maxlength="40" placeholder="Optional" value="${escapeHtml(v.sku)}" />
        </div>
        <div>
          <label class="label text-[11px]">Price (৳)</label>
          <input data-v-price type="number" min="0" step="0.01" class="input text-xs" placeholder="Base" value="${escapeHtml(v.price)}" />
        </div>
        <div>
          <label class="label text-[11px]">Discount (৳)</label>
          <input data-v-disc type="number" min="0" step="0.01" class="input text-xs" placeholder="None" value="${escapeHtml(v.discount_price)}" />
        </div>
        <div>
          <label class="label text-[11px]">Stock ${v.reserved_quantity > 0 ? `(${v.reserved_quantity} res)` : ''}</label>
          <input data-v-stock type="number" min="0" step="1" class="input text-xs" value="${escapeHtml(v.stock)}" />
        </div>
        <div class="sm:col-span-6 flex items-center justify-between pt-1">
          <label class="inline-flex items-center gap-1.5 text-xs cursor-pointer">
            <input data-v-active type="checkbox" ${v.is_active ? 'checked' : ''} />
            <span>Active on storefront</span>
          </label>
          <button type="button" data-rm-var class="text-xs hover:underline" style="color:#b91c1c">Remove variant</button>
        </div>
      `;
      row.querySelector('[data-rm-var]').addEventListener('click', () => {
        syncVariantsFromDom();
        variantRows.splice(idx, 1);
        paintVariants();
      });
      return row;
    }));
  }
  paintVariants();

  varSec.querySelector('[data-add-variant]').addEventListener('click', () => {
    syncVariantsFromDom();
    variantRows.push({ id: null, label: '', sku: '', price: '', discount_price: '', stock: '10', reserved_quantity: 0, is_active: true });
    paintVariants();
  });

  /* Wire AI Description & Facebook Caption buttons */
  const aiLangEl = basic.querySelector('[data-ai-lang]');
  const aiDescBtn = basic.querySelector('[data-ai-desc]');
  const aiFbBtn = basic.querySelector('[data-ai-fb]');
  const fbBox = basic.querySelector('[data-fb-caption-box]');
  const fbText = basic.querySelector('[data-fb-caption-text]');

  aiDescBtn?.addEventListener('click', async () => {
    const prodName = form.querySelector('#f-name')?.value?.trim();
    if (!prodName) return showToast('Enter a product name first.', { variant: 'error' });
    aiDescBtn.disabled = true; aiDescBtn.textContent = '✨ Writing…';
    try {
      if (!quillLoaded) await quillReady;
      const catNames = Array.from(catCheckboxes).filter((c) => c.checked).map((c) => c.parentElement?.textContent?.trim()).filter(Boolean).join(', ');
      const res = await requestAiAssistant('product_description', {
        name: prodName,
        price: form.querySelector('#f-price')?.value || 0,
        category: catNames,
        lang: aiLangEl.value,
      });
      if (quill) {
        quill.clipboard.dangerouslyPasteHTML(sanitizeHtml(res.text));
      }
      showToast(`Description drafted via ${res.provider}`, { variant: 'success' });
    } catch (err) {
      showToast(err.message || 'AI description failed. Check Admin → Integrations.', { variant: 'error' });
    } finally {
      aiDescBtn.disabled = false; aiDescBtn.textContent = '✨ AI Description';
    }
  });

  aiFbBtn?.addEventListener('click', async () => {
    const prodName = form.querySelector('#f-name')?.value?.trim();
    if (!prodName) return showToast('Enter a product name first.', { variant: 'error' });
    aiFbBtn.disabled = true; aiFbBtn.textContent = '✨ Writing…';
    try {
      const slugVal = form.querySelector('#f-slug')?.value?.trim() || product.slug || product.id || '';
      const res = await requestAiAssistant('facebook_caption', {
        name: prodName,
        price: form.querySelector('#f-price')?.value || 0,
        discount_price: form.querySelector('#f-discount')?.value || '',
        url: slugVal ? `${location.origin}/product/${slugVal}` : '',
        lang: aiLangEl.value,
      });
      fbText.value = res.text;
      fbBox.classList.remove('hidden');
      showToast('Facebook caption ready!', { variant: 'success' });
    } catch (err) {
      showToast(err.message || 'AI caption failed. Check Admin → Integrations.', { variant: 'error' });
    } finally {
      aiFbBtn.disabled = false; aiFbBtn.textContent = '✨ FB Caption';
    }
  });

  basic.querySelector('[data-copy-fb]')?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(fbText.value);
      showToast('Caption copied!', { variant: 'success' });
    } catch {}
  });
  basic.querySelector('[data-close-fb]')?.addEventListener('click', () => fbBox.classList.add('hidden'));

  /* Bottom actions */
  const footer = document.createElement('div');
  footer.className = 'flex justify-end gap-2 pt-2';
  footer.innerHTML = `
    <a href="/admin/products" class="btn btn-ghost">Cancel</a>
    <button type="submit" class="btn btn-primary" data-save>Save</button>
  `;
  form.appendChild(footer);

  /* Submit */
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const name = String(fd.get('name') || '').trim();
    if (!name) return showToast('Name is required.', { variant: 'error' });

    const price = Number(fd.get('price'));
    const discountRaw = String(fd.get('discount_price') ?? '').trim();
    const discount_price = discountRaw === '' ? null : Number(discountRaw);
    if (discount_price !== null) {
      if (!Number.isFinite(discount_price) || discount_price < 0) {
        return showToast('Discount price must be a positive number.', { variant: 'error' });
      }
      if (discount_price >= price) {
        return showToast('Discount price must be lower than the regular price.', { variant: 'error' });
      }
    }
    const stock         = Math.max(0, parseInt(fd.get('stock'), 10) || 0);
    const sold_count    = Math.max(0, parseInt(fd.get('sold_count'), 10) || 0);
    const display_order = Math.max(0, parseInt(fd.get('display_order'), 10) || 0);
    const slug          = String(fd.get('slug') || '').trim();
    const is_published  = fd.get('is_published') === 'on';
    const is_featured   = fd.get('is_featured') === 'on';

    const saveBtns = form.querySelectorAll('[data-save]');
    saveBtns.forEach((b) => { b.disabled = true; b.textContent = 'Saving…'; });

    try {
      // Wait briefly for Quill if it is still loading; if Quill failed, preserve existing description.
      if (!quillLoaded) await quillReady;
      let description = product.description || '';
      if (quillLoaded && quill) {
        const rawDesc = quill.root.innerHTML;
        description = /^(<p>(<br ?\/?>)?<\/p>)?$/i.test(rawDesc.trim()) ? '' : rawDesc;
      }

      const image_url = thumbUploader.getValue() || null;
      const gallery_urls = gallerySlots.map((u) => u.getValue()).filter(Boolean);
      const selectedCats = Array.from(catCheckboxes)
        .filter((c) => c.checked)
        .map((c) => c.value);

      const payload = {
        name,
        slug: slug || null,
        description,
        price,
        discount_price,
        stock,
        sold_count,
        display_order,
        is_published,
        is_featured,
        image_url,
        gallery_urls,
      };

      syncVariantsFromDom();
      const validVariants = variantRows.filter((v) => v.label.trim().length > 0);

      if (isEdit) {
        await updateProduct(id, payload, selectedCats);
        await syncProductVariants(id, validVariants);
        // Best-effort cleanup of replaced or cleared Supabase storage images.
        const kept = new Set([image_url, ...gallery_urls].filter(Boolean));
        for (const oldUrl of originalUrls) {
          if (!kept.has(oldUrl)) {
            deleteProductImageByUrl(oldUrl).catch(() => {});
          }
        }
        showToast('Product updated', { variant: 'success' });
      } else {
        const created = await createProduct(payload, selectedCats);
        if (validVariants.length > 0 && created?.id) {
          await syncProductVariants(created.id, validVariants);
        }
        showToast('Product created', { variant: 'success' });
      }
      navigate('/admin/products');
    } catch (err) {
      showToast(err.message || 'Save failed', { variant: 'error' });
    } finally {
      saveBtns.forEach((b) => { b.disabled = false; b.textContent = 'Save'; });
    }
  });

  root.appendChild(form);
  return root;
}

function section(title, innerHtml) {
  const sec = document.createElement('div');
  sec.className = 'card p-5 sm:p-6';
  sec.innerHTML = `
    <h2 class="font-semibold">${escapeHtml(title)}</h2>
    <div class="mt-4" data-body>${innerHtml}</div>
  `;
  return sec;
}

function categoriesMarkup(categories, selected) {
  if (categories.length === 0) {
    return `
      <p class="text-sm muted">
        No categories yet. Create some in
        <a class="underline" href="/admin/categories">Categories</a>, then come back.
      </p>`;
  }
  const sel = new Set(selected);
  return `
    <div class="grid sm:grid-cols-2 gap-2">
      ${categories.map((c) => `
        <label class="flex items-center gap-2.5 p-2 rounded-md cursor-pointer hover:bg-[color:var(--color-primary-soft)]">
          <input type="checkbox" name="category" value="${escapeHtml(c.id)}" ${sel.has(c.id) ? 'checked' : ''}
                 class="w-4 h-4" style="accent-color: var(--color-primary)" />
          <span class="text-sm">${escapeHtml(c.name)}</span>
        </label>
      `).join('')}
    </div>
  `;
}
