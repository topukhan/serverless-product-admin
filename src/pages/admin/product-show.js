import { getAdminProduct, getAllCategories } from '../../services/admin-products.js';
import { formatPrice } from '../../services/products.js';
import { sanitizeHtml } from '../../lib/sanitize.js';
import { escapeHtml } from '../../lib/dom.js';

export async function AdminProductShow({ id } = {}) {
  const root = document.createElement('section');
  root.className = 'p-6 sm:p-8 max-w-4xl';

  let product;
  let categories = [];
  try {
    [product, categories] = await Promise.all([
      getAdminProduct(id),
      getAllCategories(),
    ]);
  } catch (e) {
    root.innerHTML = errorBox(e.message);
    return root;
  }

  const catName = new Map(categories.map((c) => [c.id, c.name]));
  const cats = (product.category_ids || [])
    .map((cid) => catName.get(cid))
    .filter(Boolean);

  const galleryUrls = Array.isArray(product.gallery_urls) ? product.gallery_urls.filter(Boolean) : [];
  const looksLikeHtml = /<[a-z][\s\S]*>/i.test(product.description || '');

  root.innerHTML = `
    <header class="mb-6 flex items-end justify-between flex-wrap gap-3">
      <div>
        <a href="#/admin/products" class="text-xs muted hover:underline">← Products</a>
        <h1 class="text-2xl sm:text-3xl font-bold tracking-tight mt-1">${escapeHtml(product.name)}</h1>
        <p class="muted text-sm mt-1">Read-only product summary.</p>
      </div>
      <div class="flex items-center gap-2">
        <a href="#/product/${product.id}" target="_blank" class="btn btn-ghost text-sm">Public page ↗</a>
        <a href="#/admin/products/${product.id}" class="btn btn-primary text-sm">Edit</a>
      </div>
    </header>

    <div class="grid lg:grid-cols-[1fr_320px] gap-6 items-start">
      <div class="space-y-5">
        <section class="card overflow-hidden">
          <div class="aspect-[4/3] w-full" style="background:var(--color-bg)">
            ${product.image_url
              ? `<img src="${escapeHtml(product.image_url)}" alt=""
                       class="w-full h-full object-cover" />`
              : `<div class="w-full h-full flex items-center justify-center muted text-sm">No image</div>`}
          </div>
          ${galleryUrls.length > 0 ? `
            <div class="p-3 grid grid-cols-3 gap-2 border-t" style="border-color:var(--color-border)">
              ${galleryUrls.map((url) => `
                <div class="aspect-square rounded-md overflow-hidden" style="background:var(--color-bg)">
                  <img src="${escapeHtml(url)}" alt="" class="w-full h-full object-cover" />
                </div>`).join('')}
            </div>` : ''}
        </section>

        <section class="card p-5 sm:p-6">
          <h2 class="font-semibold mb-3">Description</h2>
          ${product.description
            ? (looksLikeHtml
                ? `<div class="prose-content text-[15px]">${sanitizeHtml(product.description)}</div>`
                : `<div class="leading-relaxed whitespace-pre-line text-[15px]">${escapeHtml(product.description)}</div>`)
            : `<p class="muted text-sm">No description set.</p>`}
        </section>
      </div>

      <aside class="space-y-4">
        <section class="card p-5 sm:p-6">
          <h2 class="font-semibold mb-3">Pricing & inventory</h2>
          <dl class="space-y-2.5 text-sm">
            ${row('Price', `<span class="font-semibold" style="color:var(--color-primary)">${formatPrice(product.price)}</span>`)}
            ${row('Stock', stockText(product.stock))}
            ${row('Sold',  String(Number(product.sold_count) || 0))}
            ${row('Display order', String(Number(product.display_order) || 0))}
          </dl>
        </section>

        <section class="card p-5 sm:p-6">
          <h2 class="font-semibold mb-3">Categories</h2>
          ${cats.length === 0
            ? `<p class="muted text-sm">No categories assigned.</p>`
            : `<div class="flex flex-wrap gap-1.5">
                 ${cats.map((n) => `
                   <span class="text-xs font-medium px-2 py-1 rounded-full"
                         style="background:var(--color-primary-soft); color:var(--color-primary)">
                     ${escapeHtml(n)}
                   </span>`).join('')}
               </div>`}
        </section>

        <section class="card p-5 sm:p-6 text-xs muted space-y-1">
          <div><span class="font-medium" style="color:var(--color-text)">ID</span> · <code class="font-mono">${escapeHtml(product.id)}</code></div>
          ${product.created_at
            ? `<div><span class="font-medium" style="color:var(--color-text)">Created</span> · ${new Date(product.created_at).toLocaleString()}</div>`
            : ''}
          ${product.updated_at
            ? `<div><span class="font-medium" style="color:var(--color-text)">Updated</span> · ${new Date(product.updated_at).toLocaleString()}</div>`
            : ''}
        </section>
      </aside>
    </div>
  `;

  return root;
}

function row(label, value) {
  return `<div class="flex items-center justify-between gap-3">
    <dt class="muted">${escapeHtml(label)}</dt><dd>${value}</dd>
  </div>`;
}

function stockText(stock) {
  const n = Number(stock) || 0;
  const tone = n <= 0 ? '#b91c1c' : n < 5 ? '#92400e' : 'var(--color-text)';
  return `<span class="font-semibold" style="color:${tone}">${n}</span>`;
}

function errorBox(msg) {
  return `<div class="p-6 rounded-lg" style="background:#fef2f2;color:#991b1b">
    Failed to load: ${escapeHtml(msg)}
  </div>`;
}

