import {
  getAdminProduct,
  getAllCategories,
  createProduct,
  updateProduct,
  deleteProductImageByUrl,
} from '../../services/admin-products.js';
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

  try {
    const tasks = [getAllCategories()];
    if (isEdit) tasks.unshift(getAdminProduct(id));
    const results = await Promise.all(tasks);
    if (isEdit) [product, categories] = results;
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
      <label class="label">Description</label>
      <div class="rounded-lg overflow-hidden" style="border:1px solid var(--color-border)">
        <div data-desc-editor style="min-height:200px">
          <div class="p-4 text-xs muted">Loading editor…</div>
        </div>
      </div>
      <p class="text-xs muted mt-1">Rich text supported — headings, bold, italic, lists, links.</p>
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

      if (isEdit) {
        await updateProduct(id, payload, selectedCats);
        // Best-effort cleanup of replaced or cleared Supabase storage images.
        const kept = new Set([image_url, ...gallery_urls].filter(Boolean));
        for (const oldUrl of originalUrls) {
          if (!kept.has(oldUrl)) {
            deleteProductImageByUrl(oldUrl).catch(() => {});
          }
        }
        showToast('Product updated', { variant: 'success' });
      } else {
        await createProduct(payload, selectedCats);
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
