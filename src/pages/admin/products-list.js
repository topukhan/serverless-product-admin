import { getAdminProducts, deleteProduct, getAllCategories } from '../../services/admin-products.js';
import { availableStock, effectivePrice, formatPrice } from '../../services/products.js';
import { supabase } from '../../services/supabase.js';
import { confirmDialog } from '../../components/dialog.js';
import { showToast } from '../../components/toast.js';
import { escapeHtml } from '../../lib/dom.js';
import { safeImageSrc } from '../../lib/safe-url.js';

export async function AdminProductsList() {
  const root = document.createElement('section');
  root.className = 'p-6 sm:p-8';

  let products, categories;
  try {
    [products, categories] = await Promise.all([
      getAdminProducts(),
      getAllCategories(),
    ]);
  } catch (e) {
    root.innerHTML = errorBox(e.message);
    return root;
  }
  const catName = new Map(categories.map((c) => [c.id, c.name]));

  const { data: junctionData } = await supabase
    .from('product_categories').select('*');
  const catsByProduct = new Map();
  for (const r of (junctionData || [])) {
    if (!catsByProduct.has(r.product_id)) catsByProduct.set(r.product_id, []);
    catsByProduct.get(r.product_id).push(r.category_id);
  }

  let query = '';

  root.innerHTML = `
    <header class="mb-6 flex items-end justify-between flex-wrap gap-3">
      <div>
        <h1 class="text-2xl sm:text-3xl font-bold tracking-tight">Products</h1>
        <p class="muted text-sm mt-1" data-count></p>
      </div>
      <a href="/admin/products/new" class="btn btn-primary">+ New product</a>
    </header>

    <div class="mb-5">
      <input data-search type="search" placeholder="Search by name or slug…" class="input max-w-sm" />
    </div>

    <div data-list class="space-y-3"></div>
  `;

  const search = root.querySelector('[data-search]');
  const list = root.querySelector('[data-list]');
  const countEl = root.querySelector('[data-count]');

  function renderRows() {
    const q = query.toLowerCase();
    const filtered = q
      ? products.filter((p) =>
          p.name.toLowerCase().includes(q) ||
          (p.slug || '').toLowerCase().includes(q)
        )
      : products;

    countEl.textContent = filtered.length === products.length
      ? `${products.length} product${products.length === 1 ? '' : 's'}`
      : `${filtered.length} of ${products.length} matching`;

    if (filtered.length === 0) {
      list.innerHTML = `
        <div class="text-center py-14 rounded-lg" style="border:1px dashed var(--color-border); background: var(--color-surface)">
          <p class="font-medium">No products${query ? ' match that search' : ' yet'}.</p>
          <p class="text-sm muted mt-1">${query ? 'Try a different name.' : 'Click + New product to add your first one.'}</p>
        </div>`;
      return;
    }

    list.replaceChildren(...filtered.map(productRow));
  }

  function productRow(p) {
    const card = document.createElement('div');
    card.className = 'card p-3 sm:p-4';

    const cats = (catsByProduct.get(p.id) || []).map((id) => catName.get(id)).filter(Boolean);
    const galleryCount = Array.isArray(p.gallery_urls) ? p.gallery_urls.length : 0;
    const sold = Number(p.sold_count) || 0;
    const avail = availableStock(p);
    const reserved = Math.max(0, Number(p.reserved_quantity) || 0);
    const eff = effectivePrice(p);
    const hasDiscount = eff < Number(p.price);
    const thumb = safeImageSrc(p.image_url);

    card.innerHTML = `
      <div class="flex items-start gap-3 sm:gap-4">
        <a href="/admin/products/${encodeURIComponent(p.id)}/view"
           class="block w-16 h-16 sm:w-24 sm:h-24 rounded-md overflow-hidden shrink-0"
           style="background: var(--color-bg)" aria-label="View ${escapeHtml(p.name)}">
          ${thumb
            ? `<img src="${escapeHtml(thumb)}" alt="" class="w-full h-full object-cover" loading="lazy" />`
            : `<div class="w-full h-full flex items-center justify-center muted text-[10px]">No image</div>`}
        </a>

        <div class="flex-1 min-w-0">
          <div class="flex items-start justify-between gap-2">
            <div class="flex-1 min-w-0">
              <div class="flex items-center gap-2 flex-wrap">
                <h3 class="font-medium text-[14px] sm:text-[15px] leading-snug line-clamp-2 break-words">
                  ${escapeHtml(p.name)}
                </h3>
                ${p.is_published === false
                  ? chipPill('Draft', '#f3f4f6', '#4b5563')
                  : ''}
                ${p.is_featured
                  ? chipPill('Featured', 'var(--color-primary-soft)', 'var(--color-primary)')
                  : ''}
              </div>
              <div class="flex items-baseline gap-2 mt-1">
                <span class="font-semibold text-[15px] sm:text-base" style="color: var(--color-primary)">
                  ${formatPrice(eff)}
                </span>
                ${hasDiscount
                  ? `<span class="text-xs muted line-through">${formatPrice(p.price)}</span>`
                  : ''}
              </div>
            </div>
            <div class="flex items-center gap-0.5 shrink-0 -mr-1 -mt-1">
              <a href="/admin/products/${encodeURIComponent(p.id)}/view" class="btn-icon" title="View"
                 aria-label="View ${escapeHtml(p.name)}">${iconEye()}</a>
              <a href="/admin/products/${encodeURIComponent(p.id)}" class="btn-icon" title="Edit"
                 aria-label="Edit ${escapeHtml(p.name)}">${iconPencil()}</a>
              <button data-delete class="btn-icon" title="Delete"
                      aria-label="Delete ${escapeHtml(p.name)}"
                      style="color:#b91c1c">${iconTrash()}</button>
            </div>
          </div>

          <div class="mt-2 flex flex-wrap gap-1.5">
            ${stockChip(avail, reserved)}
            ${sold > 0          ? statChip('Sold',     sold)         : ''}
            ${galleryCount > 0  ? statChip('Gallery',  galleryCount) : ''}
            ${statChip('Order', p.display_order ?? 0)}
          </div>

          ${cats.length > 0
            ? `<div class="mt-2 flex flex-wrap gap-1.5">
                 ${cats.map((n) => `
                   <span class="text-[11px] font-medium px-2 py-0.5 rounded-full"
                         style="background: var(--color-primary-soft); color: var(--color-primary)">
                     ${escapeHtml(n)}
                   </span>`).join('')}
               </div>`
            : `<div class="mt-2 text-[11px] muted">No category</div>`}
        </div>
      </div>
    `;

    card.querySelector('[data-delete]').addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: `Delete "${p.name}"?`,
        message: 'This permanently removes the product, its reviews and questions, and any images uploaded to storage. External image URLs are left alone.',
        confirmText: 'Delete product',
        variant: 'danger',
      });
      if (!ok) return;
      try {
        await deleteProduct(p);
        products = products.filter((x) => x.id !== p.id);
        renderRows();
        showToast('Product deleted', { variant: 'success' });
      } catch (err) {
        showToast(err.message || 'Failed to delete', { variant: 'error' });
      }
    });

    return card;
  }

  search.addEventListener('input', () => {
    query = search.value.trim();
    renderRows();
  });

  renderRows();
  return root;
}

function stockChip(available, reserved = 0) {
  const n = Number(available) || 0;
  const suffix = reserved > 0 ? ` (${reserved} reserved)` : '';
  if (n <= 0) {
    return chipPill(`Sold out${suffix}`, '#fee2e2', '#991b1b');
  }
  if (n < 5) {
    return chipPill(`Avail: ${n}${suffix}`, '#fef3c7', '#92400e');
  }
  return chipPill(`Avail: ${n}${suffix}`, 'var(--color-bg)', 'var(--color-text)');
}

function statChip(label, value) {
  return chipPill(`${label}: ${value}`, 'var(--color-bg)',
    'var(--color-text-muted, var(--color-text))');
}

function chipPill(text, bg, color) {
  return `<span class="text-[11px] font-medium px-2 py-0.5 rounded-full"
                 style="background:${bg}; color:${color};
                        border:1px solid color-mix(in srgb, var(--color-text) 8%, transparent)">
    ${escapeHtml(text)}
  </span>`;
}

const ICON = `width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
  stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"`;
function iconEye() {
  return `<svg ${ICON}>
    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/>
    <circle cx="12" cy="12" r="3"/>
  </svg>`;
}
function iconPencil() {
  return `<svg ${ICON}>
    <path d="M12 20h9"/>
    <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4z"/>
  </svg>`;
}
function iconTrash() {
  return `<svg ${ICON}>
    <polyline points="3 6 5 6 21 6"/>
    <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
    <path d="M10 11v6M14 11v6"/>
    <path d="M9 6V4a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2"/>
  </svg>`;
}

function errorBox(msg) {
  return `
    <div class="p-6 rounded-lg" style="background:#fef2f2;color:#991b1b">
      Failed to load: ${escapeHtml(msg || 'Unknown error')}
    </div>`;
}
