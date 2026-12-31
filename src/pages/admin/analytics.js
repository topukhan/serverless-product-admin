import { supabase } from '../../services/supabase.js';
import { showToast } from '../../components/toast.js';
import { confirmDialog } from '../../components/dialog.js';
import { escapeHtml } from '../../lib/dom.js';

// Admin analytics dashboard. Reads three independent aggregate RPCs so
// each tab can be removed or extended without touching the others.
//
// The page itself does no math — every number comes from the DB.

const RANGES = [
  { days: 7,  label: 'Last 7 days'  },
  { days: 14, label: 'Last 14 days' },
  { days: 30, label: 'Last 30 days' },
  { days: 90, label: 'Last 90 days' },
];

const TABS = [
  { key: 'overview', label: 'Overview' },
  { key: 'funnel',   label: 'Funnel'   },
  { key: 'friction', label: 'Friction' },
];

export async function AdminAnalyticsPage() {
  const root = document.createElement('section');
  root.className = 'p-6 sm:p-8 max-w-5xl';

  let days = 14;
  let activeTab = 'overview';
  let renderGen = 0;

  root.innerHTML = `
    <header class="mb-6 flex items-start justify-between gap-3 flex-wrap">
      <div>
        <h1 class="text-2xl sm:text-3xl font-bold tracking-tight">Analytics</h1>
        <p class="muted text-sm mt-1">Visits, conversion funnel, and UX trouble spots.</p>
      </div>
      <div class="flex items-center gap-2">
        <select data-range class="input h-9">
          ${RANGES.map((r) => `<option value="${r.days}" ${r.days === days ? 'selected' : ''}>${r.label}</option>`).join('')}
        </select>
        <button data-purge type="button" class="btn btn-ghost text-sm">Purge old…</button>
      </div>
    </header>

    <nav class="flex gap-2 text-sm border-b mb-5" style="border-color:var(--color-border)">
      ${TABS.map((t) => `
        <button type="button" data-tab="${t.key}"
                class="px-3 py-2 -mb-px border-b-2 transition"
                style="border-color: ${t.key === activeTab ? 'var(--color-primary)' : 'transparent'};
                       color: ${t.key === activeTab ? 'var(--color-text)' : 'var(--color-muted)'};
                       font-weight: ${t.key === activeTab ? '600' : '400'}">
          ${t.label}
        </button>
      `).join('')}
    </nav>

    <div data-body><div class="card p-6 muted">Loading…</div></div>
  `;

  const body = root.querySelector('[data-body]');

  function setTab(key) {
    activeTab = key;
    root.querySelectorAll('[data-tab]').forEach((b) => {
      const isActive = b.dataset.tab === key;
      b.style.borderColor = isActive ? 'var(--color-primary)' : 'transparent';
      b.style.color = isActive ? 'var(--color-text)' : 'var(--color-muted)';
      b.style.fontWeight = isActive ? '600' : '400';
    });
    render();
  }

  root.querySelectorAll('[data-tab]').forEach((b) =>
    b.addEventListener('click', () => setTab(b.dataset.tab))
  );

  root.querySelector('[data-range]').addEventListener('change', (e) => {
    days = Number(e.target.value) || 14;
    render();
  });

  root.querySelector('[data-purge]').addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: 'Purge analytics older than 90 days?',
      message: 'This deletes events permanently. The dashboard will only see events from the last 90 days afterwards.',
      confirmText: 'Delete',
      cancelText: 'Cancel',
    });
    if (!ok) return;
    try {
      const { data, error } = await supabase.rpc('analytics_purge', { p_days: 90 });
      if (error) throw error;
      showToast(`Purged ${data?.deleted ?? 0} events`, { variant: 'success' });
      render();
    } catch (err) {
      showToast(err.message || 'Purge failed', { variant: 'error' });
    }
  });

  async function render() {
    const gen = ++renderGen;
    body.innerHTML = `<div class="card p-6 muted">Loading…</div>`;
    try {
      if (activeTab === 'overview')      await renderOverview(gen);
      else if (activeTab === 'funnel')   await renderFunnel(gen);
      else if (activeTab === 'friction') await renderFriction(gen);
    } catch (err) {
      if (gen !== renderGen) return;
      body.innerHTML = `<div class="card p-6" style="color:#b91c1c">${escapeHtml(err.message || 'Failed to load.')}</div>`;
    }
  }

  async function renderOverview(gen) {
    const { data, error } = await supabase.rpc('analytics_overview', { p_days: days });
    if (gen !== renderGen) return;
    if (error) throw error;
    const d = data || {};
    body.innerHTML = `
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
        ${stat('Sessions',           d.sessions   ?? 0)}
        ${stat('Page views',         d.page_views ?? 0)}
        ${stat('Unique customers',   d.customers  ?? 0)}
        ${stat('Avg time on page',   formatDuration(d.avg_duration_seconds))}
      </div>

      <div class="card p-5 sm:p-6 mt-5">
        <h2 class="font-semibold text-sm mb-3">Sessions per day</h2>
        ${sparkline(d.by_day || [])}
      </div>

      <div class="card p-5 sm:p-6 mt-5">
        <h2 class="font-semibold text-sm mb-3">Most-visited pages</h2>
        ${rowList(d.top_paths || [], 'path')}
      </div>
    `;
  }

  async function renderFunnel(gen) {
    const { data, error } = await supabase.rpc('analytics_funnel', { p_days: days });
    if (gen !== renderGen) return;
    if (error) throw error;
    const d = data || {};
    const steps = [
      { label: 'Product views',    value: d.product_views   ?? 0 },
      { label: 'Cart adds',        value: d.cart_adds       ?? 0 },
      { label: 'Checkout starts',  value: d.checkout_starts ?? 0 },
      { label: 'Orders placed',    value: d.orders_placed   ?? 0 },
    ];
    const max = Math.max(1, ...steps.map((s) => s.value));
    body.innerHTML = `
      <div class="card p-5 sm:p-6">
        <p class="text-xs muted mb-4">From browsing a product to placing an order. Conversion shown vs the previous step.</p>
        <ul class="space-y-3">
          ${steps.map((s, i) => {
            const prev = i === 0 ? null : steps[i - 1].value;
            const conv = (i > 0 && prev > 0) ? Math.round((s.value / prev) * 100) : null;
            return `
              <li>
                <div class="flex items-baseline justify-between text-sm">
                  <span class="font-medium">${s.label}</span>
                  <span class="muted">${s.value.toLocaleString('en-US')}${conv != null ? ` · ${conv}%` : ''}</span>
                </div>
                <div class="mt-1.5 h-2 rounded-full overflow-hidden" style="background:var(--color-border)">
                  <div class="h-full" style="width: ${(s.value / max) * 100}%; background:var(--color-primary)"></div>
                </div>
              </li>`;
          }).join('')}
        </ul>
        <p class="text-xs muted mt-4">
          Unique cart sessions: <strong>${(d.unique_carts ?? 0).toLocaleString('en-US')}</strong>
        </p>
      </div>
    `;
  }

  async function renderFriction(gen) {
    const { data, error } = await supabase.rpc('analytics_friction', { p_days: days, p_limit: 10 });
    if (gen !== renderGen) return;
    if (error) throw error;
    const d = data || {};
    const abandon = d.cart_abandon ?? 0;
    body.innerHTML = `
      <div class="grid sm:grid-cols-2 gap-4">
        <div class="card p-5">
          <h2 class="font-semibold text-sm mb-3">Top zero-result searches</h2>
          ${rowList((d.top_zero_results || []).map((r) => ({ label: r.query, count: r.count })), 'label')}
        </div>
        <div class="card p-5">
          <h2 class="font-semibold text-sm mb-3">Top exit pages</h2>
          ${rowList((d.top_exit_paths || []).map((r) => ({ label: r.path, count: r.count })), 'label')}
        </div>
        <div class="card p-5">
          <h2 class="font-semibold text-sm mb-3">Errors</h2>
          ${rowList((d.top_errors || []).map((r) => ({ label: `${r.kind} · ${r.path || '—'}`, count: r.count })), 'label')}
        </div>
        <div class="card p-5">
          <h2 class="font-semibold text-sm mb-3">Cart abandonment</h2>
          <div class="text-3xl font-bold tracking-tight" style="color:var(--color-primary)">${abandon}%</div>
          <p class="muted text-sm mt-1">Sessions that added a cart item but did not place an order.</p>
        </div>
      </div>
    `;
  }

  render();
  return root;
}

function stat(label, value) {
  return `
    <div class="card p-4">
      <div class="text-xs muted uppercase tracking-wide">${escapeHtml(label)}</div>
      <div class="text-2xl font-bold mt-1 tracking-tight">${typeof value === 'number' ? value.toLocaleString('en-US') : escapeHtml(String(value))}</div>
    </div>`;
}

function rowList(rows, primaryKey) {
  if (!rows || rows.length === 0) {
    return `<p class="muted text-sm">No data yet.</p>`;
  }
  return `
    <ul class="divide-y" style="border-color:var(--color-border)">
      ${rows.map((r) => `
        <li class="py-2 flex items-baseline justify-between gap-3">
          <span class="text-sm truncate">${escapeHtml(String(r[primaryKey] ?? '—'))}</span>
          <span class="text-sm font-semibold shrink-0">${(r.count ?? 0).toLocaleString('en-US')}</span>
        </li>
      `).join('')}
    </ul>`;
}

function sparkline(byDay) {
  if (!byDay || !byDay.length) return `<p class="muted text-sm">No data yet.</p>`;
  const w = 600, h = 80, pad = 4;
  const max = Math.max(1, ...byDay.map((d) => d.sessions || 0));
  const stepX = byDay.length > 1 ? (w - pad * 2) / (byDay.length - 1) : 0;
  const points = byDay.map((d, i) => {
    const x = pad + i * stepX;
    const y = h - pad - ((d.sessions || 0) / max) * (h - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const path = `M ${points.join(' L ')}`;
  const fill = `${path} L ${pad + (byDay.length - 1) * stepX},${h - pad} L ${pad},${h - pad} Z`;
  return `
    <svg viewBox="0 0 ${w} ${h}" class="w-full" preserveAspectRatio="none" aria-label="Sessions per day">
      <path d="${fill}" fill="var(--color-primary-soft)"/>
      <path d="${path}" fill="none" stroke="var(--color-primary)" stroke-width="2"/>
    </svg>
    <div class="flex justify-between text-[11px] muted mt-1">
      <span>${byDay[0].day}</span>
      <span>${byDay[byDay.length - 1].day}</span>
    </div>
  `;
}

function formatDuration(seconds) {
  const s = Number(seconds) || 0;
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m ${s % 60}s`;
}
