import { getCatalog } from '../services/products.js';
import { ProductCard } from '../components/product-card.js';
import { getBranding } from '../services/branding.js';
import { escapeHtml } from '../lib/dom.js';

export async function ProductsPage(params) {
  const el = document.createElement('section');
  el.className = 'container-x py-10';

  el.innerHTML = `
    <header class="mb-8 max-w-2xl">
      <h1 class="text-3xl sm:text-4xl font-bold tracking-tight">All products</h1>
      <p class="mt-2 muted" data-count>Loading…</p>
    </header>
    <div data-filters class="flex flex-wrap gap-2 mb-6"></div>
    <div data-grid class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4"></div>
    <nav data-pagination class="mt-8 flex items-center justify-center gap-1.5 flex-wrap"
         aria-label="Pagination"></nav>
  `;

  const filtersEl = el.querySelector('[data-filters]');
  const gridEl    = el.querySelector('[data-grid]');
  const countEl   = el.querySelector('[data-count]');
  const pagerEl   = el.querySelector('[data-pagination]');
  const perPage   = Math.max(4, Math.min(200, Number(getBranding().products_per_page) || 12));
  let currentPage = Math.max(1, Number(params?.query?.page) || 1);

  let catalog;
  try {
    catalog = await getCatalog();
  } catch (e) {
    gridEl.innerHTML = errorState(e.message);
    countEl.textContent = '';
    return el;
  }

  const { products, categories, catsByProduct, reviewStats } = catalog;
  // Pre-select category from ?cat= URL param (used by banner CTA)
  const initialCat = params?.query?.cat || null;
  let selected = categories.find((c) => c.id === initialCat)?.id ?? null;
  const query = (params?.query?.q || '').trim().toLowerCase();

  function categoryCount(catId) {
    if (catId === null) return products.length;
    return products.filter((p) =>
      (catsByProduct.get(p.id) || []).includes(catId)
    ).length;
  }

  function renderFilters() {
    filtersEl.replaceChildren(
      filterChip('All', null, categoryCount(null)),
      ...categories.map((c) => filterChip(c.name, c.id, categoryCount(c.id)))
    );
  }

  function filterChip(label, id, count) {
    const active = selected === id;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-sm transition';
    b.style.border = '1px solid ' + (active ? 'transparent' : 'var(--color-border)');
    b.style.background = active ? 'var(--color-primary)' : 'var(--color-surface)';
    b.style.color = active ? '#fff' : 'var(--color-text)';
    b.innerHTML = `
      <span>${escapeHtml(label)}</span>
      <span class="text-xs" style="opacity:${active ? '0.8' : '0.55'}">${count}</span>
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
    let filtered =
      selected === null
        ? products
        : products.filter((p) => (catsByProduct.get(p.id) || []).includes(selected));
    if (query) {
      filtered = filtered.filter((p) =>
        (p.name || '').toLowerCase().includes(query));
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
      gridEl.innerHTML = emptyState();
      pagerEl.replaceChildren();
      return;
    }
    gridEl.className = 'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4';
    gridEl.replaceChildren(
      ...pageItems.map((p) => ProductCard(p, { stats: reviewStats.get(p.id) }))
    );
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
    b.style.color = active ? '#fff' : 'var(--color-text)';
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
    const end   = Math.min(total - 1, cur + 1);
    if (start > 2) out.push('…');
    for (let i = start; i <= end; i++) out.push(i);
    if (end < total - 1) out.push('…');
    out.push(total);
    return out;
  }

  renderFilters();
  renderGrid();
  return el;
}

function emptyState() {
  return `
    <div class="text-center py-16 rounded-lg"
         style="border:1px dashed var(--color-border); background: var(--color-surface)">
      <p class="font-medium">No products found.</p>
      <p class="text-sm muted mt-1">Try a different filter.</p>
    </div>
  `;
}

function errorState(msg) {
  return `
    <div class="p-6 rounded-lg" style="background:#fef2f2;color:#991b1b">
      <strong>Failed to load products.</strong>
      <div class="text-sm mt-1">${escapeHtml(msg)}</div>
    </div>
  `;
}
