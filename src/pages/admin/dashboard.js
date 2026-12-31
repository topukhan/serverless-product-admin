import { supabase } from '../../services/supabase.js';
import { getUser } from '../../services/auth.js';
import { getDashboardStats } from '../../services/admin-orders.js';
import { getSystemHealth } from '../../services/admin-notifications.js';
import { getAiSalesContext, requestAiAssistant } from '../../services/integrations.js';
import { STATUS_META } from '../../services/orders.js';
import { availableStock, formatPrice } from '../../services/products.js';
import { DateRange } from '../../components/date-range.js';
import { escapeHtml } from '../../lib/dom.js';
import { getClientDiagnostics, clearClientDiagnostics } from '../../lib/error-service.js';

const STATUS_KEYS = ['pending', 'approved', 'shipped', 'delivered', 'cancelled', 'returned', 'expired'];
const REVENUE_KEYS = ['approved', 'shipped', 'delivered'];

export async function AdminDashboard() {
  const root = document.createElement('section');
  root.className = 'p-6 sm:p-8';

  const user = await getUser();
  const greeting = greetingFor(user);

  let currentRange = { from: null, to: null };

  root.innerHTML = `
    <header class="mb-6 flex items-end justify-between flex-wrap gap-4">
      <div>
        <h1 class="text-2xl sm:text-3xl font-bold tracking-tight">Dashboard</h1>
        <p class="muted text-sm mt-1">${escapeHtml(greeting)}</p>
      </div>
      <div class="flex items-center gap-2 flex-wrap">
        <div data-date></div>
        <a href="/admin/orders/new" class="btn btn-primary text-sm shrink-0">+ New order</a>
      </div>
    </header>

    <div data-kpis class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 mb-5"></div>

    <div data-pipeline class="mb-5"></div>

    <div class="grid gap-4 lg:grid-cols-3 items-start">
      <div class="space-y-4 lg:col-span-2">
        <section data-recent class="card p-5 sm:p-6"></section>
        <section data-ai-summary class="card p-5 sm:p-6"></section>
        <section data-health class="card p-5 sm:p-6"></section>
      </div>
      <div class="grid gap-4">
        <section data-low-stock class="card p-5 sm:p-6"></section>
        <section data-catalog   class="card p-5 sm:p-6"></section>
      </div>
    </div>
  `;

  const dateSlot   = root.querySelector('[data-date]');
  const kpisEl     = root.querySelector('[data-kpis]');
  const pipelineEl = root.querySelector('[data-pipeline]');
  const recentEl   = root.querySelector('[data-recent]');
  const aiSlotEl   = root.querySelector('[data-ai-summary]');
  const healthEl   = root.querySelector('[data-health]');
  const lowEl      = root.querySelector('[data-low-stock]');
  const catEl      = root.querySelector('[data-catalog]');

  const dr = DateRange({
    initial: 'last_30',
    onChange: (r) => { currentRange = r; reloadOrderViews(); },
  });
  dateSlot.appendChild(dr.el);
  currentRange = dr.getValue();

  loadCatalogPanels(lowEl, catEl);
  mountAiSummaryCard(aiSlotEl);
  loadHealthPanel(healthEl);

  await reloadOrderViews();

  async function reloadOrderViews() {
    kpisEl.innerHTML     = skeletonGrid(3);
    pipelineEl.innerHTML = skeletonBar();
    recentEl.innerHTML   = `<h2 class="font-semibold">Recent orders</h2>
                            <p class="muted text-sm mt-2">Loading…</p>`;
    try {
      const [stats, prior, recent] = await Promise.all([
        getDashboardStats(currentRange),
        getDashboardStats(priorRange(currentRange)),
        fetchRecentOrders(),
      ]);
      kpisEl.innerHTML     = kpiCards(stats, prior).join('');
      pipelineEl.replaceChildren(pipelineBar(stats, currentRange));
      recentEl.replaceChildren(recentOrdersPanel(recent));
    } catch (err) {
      kpisEl.innerHTML = errorBlock(err.message || 'Failed to load stats');
      pipelineEl.innerHTML = '';
      recentEl.innerHTML = '';
    }
  }

  return root;
}

/* ---------- KPI cards ---------- */

function kpiCards(stats, prior) {
  const by = stats.by_status || {};
  const byPrior = prior.by_status || {};

  // Use accurate SQL net_revenue (approved + shipped + delivered) and AOV (divided by active orders),
  // with fallback for older DB schemas prior to migration 033.
  const revenue      = stats.net_revenue != null ? Number(stats.net_revenue) : sumTotals(by, REVENUE_KEYS);
  const revenuePrior = prior.net_revenue != null ? Number(prior.net_revenue) : sumTotals(byPrior, REVENUE_KEYS);
  const orders       = stats.active_order_count != null ? Number(stats.active_order_count) : sumCounts(by, REVENUE_KEYS);
  const ordersPrior  = prior.active_order_count != null ? Number(prior.active_order_count) : sumCounts(byPrior, REVENUE_KEYS);
  const totalOrders  = sumCounts(by, STATUS_KEYS);
  const totalPrior   = sumCounts(byPrior, STATUS_KEYS);
  const avg          = stats.avg_order_value != null ? Number(stats.avg_order_value) : (orders ? revenue / orders : 0);
  const avgPrior     = prior.avg_order_value != null ? Number(prior.avg_order_value) : (ordersPrior ? revenuePrior / ordersPrior : 0);

  return [
    kpi('Net revenue', formatPrice(revenue),   delta(revenue, revenuePrior), 'Approved + shipped + delivered'),
    kpi('Orders',      String(totalOrders),    delta(totalOrders, totalPrior), `${orders} active / fulfilled`),
    kpi('Avg. order',  formatPrice(avg),       delta(avg, avgPrior),          'Net revenue ÷ active orders'),
  ];
}

function kpi(label, value, deltaInfo, sub) {
  const arrow = deltaInfo.dir === 'up' ? '↑' : deltaInfo.dir === 'down' ? '↓' : '·';
  const tone  = deltaInfo.dir === 'up' ? '#15803d'
              : deltaInfo.dir === 'down' ? '#b91c1c'
              : 'var(--color-text-muted, var(--color-text))';
  return `
    <div class="card p-5 relative overflow-hidden">
      <div class="absolute inset-y-0 right-0 w-24 opacity-[0.06]"
           style="background:linear-gradient(135deg, transparent, var(--color-primary))"></div>
      <div class="relative">
        <div class="text-xs uppercase tracking-wider muted">${escapeHtml(label)}</div>
        <div class="mt-2 text-3xl font-semibold leading-none">${escapeHtml(value)}</div>
        <div class="mt-3 flex items-center gap-2 text-xs">
          <span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-medium"
                style="color:${tone}; background:color-mix(in srgb, ${tone} 12%, transparent)">
            ${arrow} ${deltaInfo.label}
          </span>
          <span class="muted">${escapeHtml(sub)}</span>
        </div>
      </div>
    </div>
  `;
}

function delta(curr, prior) {
  if (!Number.isFinite(curr) || !Number.isFinite(prior)) return { dir: 'flat', label: '—' };
  if (prior === 0 && curr === 0) return { dir: 'flat', label: '0%' };
  if (prior === 0)               return { dir: 'up',   label: 'new' };
  const pct = ((curr - prior) / prior) * 100;
  if (Math.abs(pct) < 0.5)       return { dir: 'flat', label: '0%' };
  return { dir: pct > 0 ? 'up' : 'down', label: `${pct > 0 ? '+' : ''}${pct.toFixed(1)}%` };
}

/* ---------- Pipeline bar ---------- */

function pipelineBar(stats, range) {
  const by = stats.by_status || {};
  const visibleKeys = STATUS_KEYS.filter((k) => k !== 'expired' || (by.expired?.count || 0) > 0);
  const total = sumCounts(by, visibleKeys);

  const wrap = document.createElement('section');
  wrap.className = 'card p-5 sm:p-6';

  const header = `
    <div class="flex items-center justify-between mb-4 flex-wrap gap-2">
      <div>
        <h2 class="font-semibold">Order pipeline</h2>
        <p class="muted text-xs mt-0.5">${total} order${total === 1 ? '' : 's'} in this range</p>
      </div>
      <a href="/admin/orders" class="text-xs muted hover:underline">All orders →</a>
    </div>`;

  if (total === 0) {
    wrap.innerHTML = header + `<p class="muted text-sm">No orders in this range.</p>`;
    return wrap;
  }

  const segments = visibleKeys
    .map((key) => ({ key, count: by[key]?.count || 0, meta: STATUS_META[key] || STATUS_META.pending }))
    .filter((s) => s.count > 0);

  const qs = rangeQueryString(range);
  const linkFor = (status) => `/admin/orders?${qs ? qs + '&' : ''}status=${status}`;

  const bar = `
    <div class="flex h-2.5 rounded-full overflow-hidden"
         style="background:color-mix(in srgb, var(--color-text) 8%, transparent)">
      ${segments.map((s) => `
        <a href="${linkFor(s.key)}" title="${escapeHtml(s.meta.label)}: ${s.count}"
           style="background:${s.meta.tone}; flex: ${s.count} 0 0%"
           aria-label="${escapeHtml(s.meta.label)}: ${s.count}"></a>
      `).join('')}
    </div>
    <ul class="mt-4 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
      ${visibleKeys.map((key) => {
        const m = STATUS_META[key] || STATUS_META.pending;
        const count = by[key]?.count || 0;
        return `
          <li>
            <a href="${linkFor(key)}" class="block group">
              <div class="flex items-center gap-1.5">
                <span class="inline-block w-2 h-2 rounded-full" style="background:${m.tone}"></span>
                <span class="text-xs uppercase tracking-wider muted group-hover:underline">${escapeHtml(m.label)}</span>
              </div>
              <div class="mt-0.5 text-lg font-semibold">${count}</div>
            </a>
          </li>`;
      }).join('')}
    </ul>
  `;

  wrap.innerHTML = header + bar;
  return wrap;
}

/* ---------- Recent orders ---------- */

async function fetchRecentOrders() {
  const { data } = await supabase
    .from('orders')
    .select('id, order_number, customer_name, total_amount, status, placed_at')
    .order('placed_at', { ascending: false })
    .limit(6);
  return data || [];
}

function recentOrdersPanel(rows) {
  const wrap = document.createElement('div');
  if (rows.length === 0) {
    wrap.innerHTML = `
      <div class="flex items-center justify-between">
        <h2 class="font-semibold">Recent orders</h2>
        <a href="/admin/orders" class="text-xs muted hover:underline">All →</a>
      </div>
      <p class="muted text-sm mt-3">No orders yet.</p>`;
    return wrap;
  }

  wrap.innerHTML = `
    <div class="flex items-center justify-between mb-3">
      <h2 class="font-semibold">Recent orders</h2>
      <a href="/admin/orders" class="text-xs muted hover:underline">All →</a>
    </div>
    <ul class="divide-y" style="border-color:var(--color-border)">
      ${rows.map(recentOrderRow).join('')}
    </ul>
  `;
  return wrap;
}

function recentOrderRow(o) {
  const meta = STATUS_META[o.status] || STATUS_META.pending;
  return `
    <li>
      <a href="/admin/orders/${encodeURIComponent(o.id)}"
         class="flex items-center gap-3 py-3 group hover:bg-[color:var(--color-primary-soft)]
                -mx-3 px-3 rounded-md transition">
        <div class="flex-1 min-w-0">
          <div class="flex items-center gap-2">
            <span class="font-mono text-sm font-semibold">${escapeHtml(o.order_number)}</span>
            <span class="text-[11px] font-medium px-1.5 py-0.5 rounded-full"
                  style="background:${meta.bg}; color:${meta.tone}">${escapeHtml(meta.label)}</span>
          </div>
          <div class="text-xs muted mt-0.5 line-clamp-1">
            ${escapeHtml(o.customer_name || '—')} · ${timeAgo(o.placed_at)}
          </div>
        </div>
        <div class="text-sm font-semibold shrink-0">${formatPrice(o.total_amount)}</div>
      </a>
    </li>
  `;
}

/* ---------- AI Plain-Language Sales Summary (On-Demand, Zero PII) ---------- */

function mountAiSummaryCard(slot) {
  slot.innerHTML = `
    <div class="flex items-center justify-between gap-3 flex-wrap">
      <div>
        <h2 class="font-semibold">✨ AI Sales Summary</h2>
        <p class="text-xs muted mt-0.5">Plain-language store insights from aggregated metrics (no customer PII shared).</p>
      </div>
      <div class="flex items-center gap-2">
        <select data-ai-lang class="input text-xs py-1" style="width:auto">
          <option value="bn">বাংলা</option>
          <option value="en">English</option>
        </select>
        <button type="button" data-ai-run class="btn btn-primary text-xs">Generate summary</button>
      </div>
    </div>
    <div data-ai-out class="mt-3 text-sm whitespace-pre-line leading-relaxed hidden p-3.5 rounded-lg"
         style="background:var(--color-bg); border:1px solid var(--color-border)"></div>
  `;

  const btn = slot.querySelector('[data-ai-run]');
  const langEl = slot.querySelector('[data-ai-lang]');
  const outEl = slot.querySelector('[data-ai-out]');

  btn.addEventListener('click', async () => {
    btn.disabled = true;
    btn.textContent = 'Analyzing…';
    outEl.classList.add('hidden');
    try {
      const context = await getAiSalesContext(30);
      const res = await requestAiAssistant('sales_summary', {
        lang: langEl.value,
        context,
      });
      outEl.style.color = 'var(--color-text)';
      outEl.textContent = res.text;
      outEl.classList.remove('hidden');
    } catch (err) {
      outEl.style.color = '#b91c1c';
      outEl.textContent = err.message || 'Could not generate AI summary. Check Admin → Integrations.';
      outEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Generate summary';
    }
  });
}

/* ---------- System Health & Diagnostics Panel ---------- */

async function loadHealthPanel(healthEl) {
  healthEl.innerHTML = `
    <div class="flex items-center justify-between mb-3">
      <h2 class="font-semibold">System health &amp; diagnostics</h2>
      <span class="text-xs muted">Checking…</span>
    </div>`;

  const clientDiags = getClientDiagnostics();
  let health = null;
  let dbOk = true;
  let dbErr = null;
  const started = performance.now();
  try {
    health = await getSystemHealth();
  } catch (err) {
    dbOk = false;
    dbErr = err?.message || 'Database health check unavailable';
  }
  const latencyMs = Math.round(performance.now() - started);

  const failedOutbox = health?.failed_notifications_24h ?? 0;
  const pendingReviews = health?.pending_reviews ?? 0;
  const pendingQuestions = health?.pending_questions ?? 0;
  const expiredReservations = health?.active_reservations ?? 0;

  healthEl.innerHTML = `
    <div class="flex items-center justify-between gap-2 mb-3 flex-wrap">
      <div class="flex items-center gap-2">
        <h2 class="font-semibold">System health &amp; diagnostics</h2>
        <span class="text-[11px] font-medium px-2 py-0.5 rounded-full"
              style="background:${dbOk ? '#dcfce7' : '#fee2e2'}; color:${dbOk ? '#166534' : '#991b1b'}">
          ${dbOk ? `Connected · ${latencyMs}ms` : 'Connection issue'}
        </span>
      </div>
      <a href="/admin/notifications" class="text-xs muted hover:underline">Alerts →</a>
    </div>

    ${!dbOk ? `
      <div class="p-3 rounded-lg text-xs mb-3 space-y-1" style="background:#fef2f2; color:#991b1b">
        <div class="font-semibold">Database health RPC error: ${escapeHtml(dbErr)}</div>
        <p>If your storefront shows connection errors, check your Supabase Dashboard — Free Tier projects auto-pause after 7 days of inactivity. Click <strong>Restore project</strong> in Supabase to bring the store back online.</p>
      </div>
    ` : `
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs mb-3">
        <a href="/admin/notifications" class="rounded-md p-2.5 block" style="background:var(--color-bg); border:1px solid var(--color-border)">
          <div class="muted">Alert failures (24h)</div>
          <div class="text-base font-semibold mt-0.5" style="color:${failedOutbox > 0 ? '#b91c1c' : 'var(--color-text)'}">${failedOutbox}</div>
        </a>
        <a href="/admin/reviews" class="rounded-md p-2.5 block" style="background:var(--color-bg); border:1px solid var(--color-border)">
          <div class="muted">Pending reviews</div>
          <div class="text-base font-semibold mt-0.5">${pendingReviews}</div>
        </a>
        <a href="/admin/questions" class="rounded-md p-2.5 block" style="background:var(--color-bg); border:1px solid var(--color-border)">
          <div class="muted">Pending questions</div>
          <div class="text-base font-semibold mt-0.5">${pendingQuestions}</div>
        </a>
        <div class="rounded-md p-2.5" style="background:var(--color-bg); border:1px solid var(--color-border)">
          <div class="muted">Reserved items</div>
          <div class="text-base font-semibold mt-0.5">${expiredReservations}</div>
        </div>
      </div>
    `}

    ${clientDiags.length > 0 ? `
      <div class="mt-3 pt-3 border-t" style="border-color:var(--color-border)">
        <div class="flex items-center justify-between mb-2">
          <span class="text-xs font-medium">Recent browser errors (${clientDiags.length})</span>
          <button type="button" data-clear-diag class="text-xs muted hover:underline">Clear log</button>
        </div>
        <ul class="space-y-1.5 text-xs max-h-40 overflow-y-auto">
          ${clientDiags.slice(0, 6).map((d) => `
            <li class="p-2 rounded" style="background:var(--color-bg)">
              <div class="flex items-center justify-between gap-2">
                <span class="font-mono font-medium">${escapeHtml(d.context || d.kind)}</span>
                <span class="muted text-[10px]">${timeAgo(d.at)}</span>
              </div>
              <div class="muted mt-0.5 break-words">${escapeHtml(d.hint || d.message)}</div>
            </li>
          `).join('')}
        </ul>
      </div>
    ` : `
      <p class="text-xs muted">No browser or network errors recorded in this session.</p>
    `}
  `;

  healthEl.querySelector('[data-clear-diag]')?.addEventListener('click', () => {
    clearClientDiagnostics();
    loadHealthPanel(healthEl);
  });
}

/* ---------- Catalog side panels ---------- */

async function loadCatalogPanels(lowEl, catEl) {
  try {
    const [{ data: lowStock }, products, categories, reviews, questions] = await Promise.all([
      supabase.from('products').select('id, name, stock, reserved_quantity').order('stock', { ascending: true }).limit(5),
      supabase.from('products').select('*',   { count: 'exact', head: true }),
      supabase.from('categories').select('*', { count: 'exact', head: true }),
      supabase.from('reviews').select('*',    { count: 'exact', head: true }),
      supabase.from('questions').select('*',  { count: 'exact', head: true }),
    ]);

    lowEl.innerHTML = `
      <div class="flex items-center justify-between mb-3">
        <h2 class="font-semibold">Low stock</h2>
        <a href="/admin/products" class="text-xs muted hover:underline">Manage →</a>
      </div>
      ${(lowStock || []).length === 0
        ? `<p class="text-sm muted">No products yet.</p>`
        : `<ul class="divide-y" style="border-color:var(--color-border)">
             ${(lowStock || []).map(lowStockRow).join('')}
           </ul>`}`;

    catEl.innerHTML = `
      <h2 class="font-semibold mb-3">Catalog</h2>
      <dl class="grid grid-cols-2 gap-2.5 text-sm">
        ${miniCount('Products',   products.count   ?? 0, '/admin/products')}
        ${miniCount('Categories', categories.count ?? 0, '/admin/categories')}
        ${miniCount('Reviews',    reviews.count    ?? 0, '/admin/reviews')}
        ${miniCount('Questions',  questions.count  ?? 0, '/admin/questions')}
      </dl>`;
  } catch { /* non-fatal */ }
}

function miniCount(label, value, href) {
  return `
    <a href="${href}" class="rounded-md p-3 hover:shadow-sm transition block"
       style="background:var(--color-bg); border:1px solid var(--color-border)">
      <div class="text-[11px] uppercase tracking-wider muted">${label}</div>
      <div class="text-xl font-semibold mt-0.5">${value}</div>
    </a>`;
}

function lowStockRow(p) {
  const avail = availableStock(p);
  const tone = avail <= 0 ? '#b91c1c'
             : avail < 5  ? '#92400e'
             : 'var(--color-text-muted, var(--color-text))';
  return `
    <li class="py-2.5 flex items-center justify-between">
      <a href="/admin/products/${encodeURIComponent(p.id)}" class="text-sm hover:underline line-clamp-1 pr-3">${escapeHtml(p.name)}</a>
      <span class="text-xs font-medium shrink-0" style="color:${tone}">${avail} avail</span>
    </li>`;
}

/* ---------- helpers ---------- */

function sumCounts(by, keys) {
  return keys.reduce((s, k) => s + (by[k]?.count || 0), 0);
}
function sumTotals(by, keys) {
  return keys.reduce((s, k) => s + Number(by[k]?.total || 0), 0);
}

function priorRange({ from, to }) {
  const t = to ? new Date(to) : new Date();
  const f = from ? new Date(from) : new Date(t.getTime() - 30 * 86400e3);
  const len = t.getTime() - f.getTime();
  return {
    from: new Date(f.getTime() - len).toISOString(),
    to:   f.toISOString(),
  };
}

function rangeQueryString({ from, to }) {
  const p = new URLSearchParams();
  if (from) p.set('from', from);
  if (to)   p.set('to', to);
  return p.toString();
}

function timeAgo(iso) {
  const sec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (sec < 60)         return 'just now';
  if (sec < 3600)       return `${Math.floor(sec / 60)}m ago`;
  if (sec < 86400)      return `${Math.floor(sec / 3600)}h ago`;
  if (sec < 86400 * 7)  return `${Math.floor(sec / 86400)}d ago`;
  return new Date(iso).toLocaleDateString();
}

function greetingFor(user) {
  const name = (user?.email || '').split('@')[0] || 'admin';
  const h = new Date().getHours();
  const tod = h < 5 ? 'Up late' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  return `${tod}, ${name}.`;
}

function skeletonGrid(n) {
  return Array.from({ length: n }, () => `
    <div class="card p-5">
      <div class="h-3 w-20 rounded" style="background:var(--color-border)"></div>
      <div class="h-7 w-24 rounded mt-3" style="background:var(--color-border)"></div>
      <div class="h-3 w-32 rounded mt-3" style="background:var(--color-border)"></div>
    </div>`).join('');
}

function skeletonBar() {
  return `
    <div class="card p-5 sm:p-6">
      <div class="h-3 w-32 rounded" style="background:var(--color-border)"></div>
      <div class="h-2.5 w-full rounded-full mt-4" style="background:var(--color-border)"></div>
    </div>`;
}

function errorBlock(msg) {
  return `<div class="col-span-full p-4 rounded-lg" style="background:#fef2f2;color:#991b1b">
    ${escapeHtml(msg)}
  </div>`;
}
