import { getCatalog, readCachedCatalogFallback, effectivePrice, availableStock } from '../services/products.js';
import { ProductCard } from '../components/product-card.js';
import { getBranding } from '../services/branding.js';
import { t, getLang } from '../services/i18n.js';
import { userFriendlyError } from '../lib/error-service.js';
import { buildWhatsAppSupportUrl } from '../integrations/whatsapp.js';
import { escapeHtml } from '../lib/dom.js';

export async function ProductsPage(params) {
  const brand = getBranding();
  const el = document.createElement('section');
  el.className = 'container-x py-10';

  el.innerHTML = `
    <header class="mb-6 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
      <div>
        <h1 class="text-3xl sm:text-4xl font-bold tracking-tight">${escapeHtml(t('allProducts'))}</h1>
        <p class="mt-1 text-sm muted" data-count>Loading…</p>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <input data-q-input type="search" placeholder="${escapeHtml(t('searchPlaceholder'))}"
               class="input text-sm sm:w-56" value="${escapeHtml(params?.query?.q || '')}" />
        <select data-sort class="input text-sm w-auto">
          <option value="default">${escapeHtml(t('sortNewest'))}</option>
          <option value="price_asc">${escapeHtml(t('sortPriceAsc'))}</option>
          <option value="price_desc">${escapeHtml(t('sortPriceDesc'))}</option>
          <option value="popular">${escapeHtml(t('sortPopular'))}</option>
        </select>
        <label class="inline-flex items-center gap-1.5 text-xs px-3 py-2 rounded-md cursor-pointer select-none"
               style="border:1px solid var(--color-border);background:var(--color-surface)">
          <input data-instock type="checkbox" />
          <span>${escapeHtml(t('inStockOnly'))}</span>
        </label>
      </div>
    </header>
    <div data-filters class="flex flex-wrap gap-2 mb-6"></div>
    <div data-grid class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4"></div>
    <nav data-pagination class="mt-8 flex items-center justify-center gap-1.5 flex-wrap" aria-label="Pagination"></nav>
  `;

  const filtersEl = el.querySelector('[data-filters]');
  const gridEl    = el.querySelector('[data-grid]');
  const countEl   = el.querySelector('[data-count]');
  const pagerEl   = el.querySelector('[data-pagination]');
  const qInput    = el.querySelector('[data-q-input]');
  const sortEl    = el.querySelector('[data-sort]');
  const stockEl   = el.querySelector('[data-instock]');
  const perPage   = Math.max(4, Math.min(200, Number(brand.products_per_page) || 12));

  let currentPage = Math.max(1, Number(params?.query?.page) || 1);
  let query       = (params?.query?.q || '').trim().toLowerCase();
  let sortMode    = params?.query?.sort || 'default';
  let inStockOnly = false;
  sortEl.value    = sortMode;

  let catalog = null;
  let loadErr = null;
  try {
    catalog = await getCatalog();
  } catch (e) {
    loadErr = e;
    catalog = readCachedCatalogFallback();
  }

  if (!catalog) {
    countEl.textContent = '';
    const friendly = userFriendlyError(loadErr, { context: 'products-page', lang: getLang() });
    const waUrl = buildWhatsAppSupportUrl(brand.top_bar_button_url || brand.top_bar_phone);
    gridEl.className = '';
    gridEl.innerHTML = `
      <div class="card p-8 text-center max-w-lg mx-auto">
        <p class="font-semibold">${escapeHtml(t('loadCatalogError'))}</p>
        <p class="text-sm muted mt-1">${escapeHtml(friendly)}</p>
        <div class="mt-5 flex flex-wrap gap-2 justify-center">
          <button type="button" data-retry class="btn btn-primary">${escapeHtml(t('tryAgain'))}</button>
          ${waUrl ? `<a href="${escapeHtml(waUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-ghost">${escapeHtml(t('contactToOrder'))}</a>` : ''}
        </div>
      </div>`;
    gridEl.querySelector('[data-retry]').addEventListener('click', () => location.reload());
    return el;
  }

  const { products, categories, catsByProduct, reviewStats } = catalog;
  // Support both ?cat= and ?category= query params seamlessly.
  const initialCat = params?.query?.cat || params?.query?.category || null;
  let selected = categories.find((c) => c.id === initialCat)?.id ?? null;

  function categoryCount(catId) {
    if (catId === null) return products.length;
    return products.filter((p) => (catsByProduct.get(p.id) || []).includes(catId)).length;
  }

  function renderFilters() {
    const chips = [
      filterChip('All', null, categoryCount(null)),
      ...categories.map((c) => filterChip(c.name, c.id, categoryCount(c.id))),
    ];
    if (query || selected !== null || inStockOnly || sortMode !== 'default') {
      const clear = document.createElement('button');
      clear.type = 'button';
      clear.className = 'text-xs px-3 py-1.5 rounded-full underline muted hover:opacity-80';
      clear.textContent = t('clearFilters');
      clear.addEventListener('click', () => {
        selected = null;
        query = '';
        qInput.value = '';
        sortMode = 'default';
        sortEl.value = 'default';
        inStockOnly = false;
        stockEl.checked = false;
        currentPage = 1;
        renderFilters();
        renderGrid();
      });
      chips.push(clear);
    }
    filtersEl.replaceChildren(...chips);
  }

  function filterChip(label, id, count) {
    const active = selected === id;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-sm transition';
    b.style.border = '1px solid ' + (active ? 'transparent' : 'var(--color-border)');
    b.style.background = active ? 'var(--color-primary)' : 'var(--color-surface)';
    b.style.color = active ? 'var(--color-primary-fg, #fff)' : 'var(--color-text)';
    b.innerHTML = `
      <span>${escapeHtml(label)}</span>
      <span class="text-xs" style="opacity:${active ? '0.85' : '0.55'}">${count}</span>
    `;
    b.addEventListener('click', () => {
      selected = id;
      currentPage = 1;
      renderFilters();
      renderGrid();
    });
    return b;
  }

  function renderGrid() {
    let filtered = selected === null
      ? [...products]
      : products.filter((p) => (catsByProduct.get(p.id) || []).includes(selected));

    if (query) {
      filtered = filtered.filter((p) => (p.name || '').toLowerCase().includes(query));
    }
    if (inStockOnly) {
      filtered = filtered.filter((p) => availableStock(p) > 0);
    }

    if (sortMode === 'price_asc') {
      filtered.sort((a, b) => effectivePrice(a) - effectivePrice(b));
    } else if (sortMode === 'price_desc') {
      filtered.sort((a, b) => effectivePrice(b) - effectivePrice(a));
    } else if (sortMode === 'popular') {
      filtered.sort((a, b) => (Number(b.sold_count) || 0) - (Number(a.sold_count) || 0));
    }

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / perPage));
    if (currentPage > totalPages) currentPage = totalPages;
    const start = (currentPage - 1) * perPage;
    const pageItems = filtered.slice(start, start + perPage);

    countEl.textContent =
      total === 0
        ? 'No products match this filter.'
        : `Showing ${start + 1}–${start + pageItems.length} of ${total} product${total === 1 ? '' : 's'}`;

    if (total === 0) {
      gridEl.className = '';
      gridEl.innerHTML = `
        <div class="text-center py-16 rounded-lg"
             style="border:1px dashed var(--color-border); background: var(--color-surface)">
          <p class="font-medium">No products found.</p>
          <p class="text-sm muted mt-1">Try a different search or filter.</p>
        </div>`;
      pagerEl.replaceChildren();
      return;
    }

    gridEl.className = 'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4';
    gridEl.replaceChildren(...pageItems.map((p) => ProductCard(p, { stats: reviewStats.get(p.id) })));
    renderPager(totalPages);
  }

  function renderPager(totalPages) {
    if (totalPages <= 1) { pagerEl.replaceChildren(); return; }
    const pages = visiblePageNumbers(currentPage, totalPages);
    pagerEl.replaceChildren();
    pagerEl.appendChild(pageBtn('‹', currentPage - 1, currentPage === 1, 'Previous'));
    for (const p of pages) {
      if (p === '…') {
        const span = document.createElement('span');
        span.className = 'px-2 muted text-sm';
        span.textContent = '…';
        pagerEl.appendChild(span);
      } else {
        pagerEl.appendChild(pageBtn(String(p), p, false, `Page ${p}`, p === currentPage));
      }
    }
    pagerEl.appendChild(pageBtn('›', currentPage + 1, currentPage === totalPages, 'Next'));
  }

  function pageBtn(label, page, disabled, ariaLabel, active = false) {
    const b = document.createElement('button');
    b.type = 'button';
    b.disabled = disabled;
    b.setAttribute('aria-label', ariaLabel || label);
    b.className = 'min-w-9 h-9 px-3 rounded-md text-sm transition disabled:opacity-40 disabled:cursor-not-allowed';
    b.style.border = '1px solid var(--color-border)';
    b.style.background = active ? 'var(--color-primary)' : 'var(--color-surface)';
    b.style.color = active ? 'var(--color-primary-fg, #fff)' : 'var(--color-text)';
    b.textContent = label;
    if (!disabled && !active) {
      b.addEventListener('click', () => {
        currentPage = page;
        renderGrid();
        gridEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }
    return b;
  }

  function visiblePageNumbers(cur, total) {
    if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
    const out = [1];
    const start = Math.max(2, cur - 1);
    const end = Math.min(total - 1, cur + 1);
    if (start > 2) out.push('…');
    for (let i = start; i <= end; i++) out.push(i);
    if (end < total - 1) out.push('…');
    out.push(total);
    return out;
  }

  let searchTimer = null;
  qInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      query = qInput.value.trim().toLowerCase();
      currentPage = 1;
      renderFilters();
      renderGrid();
    }, 150);
  });
  sortEl.addEventListener('change', () => {
    sortMode = sortEl.value;
    currentPage = 1;
    renderFilters();
    renderGrid();
  });
  stockEl.addEventListener('change', () => {
    inStockOnly = stockEl.checked;
    currentPage = 1;
    renderFilters();
    renderGrid();
  });

  renderFilters();
  renderGrid();
  return el;
}
