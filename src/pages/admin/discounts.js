import {
  listCodes,
  createCode,
  updateCode,
  setActive,
  deleteCode,
} from '../../services/discounts.js';
import { Toggle } from '../../components/toggle.js';
import { confirmDialog } from '../../components/dialog.js';
import { showToast } from '../../components/toast.js';
import { escapeHtml } from '../../lib/dom.js';
import { toLocalDatetimeInput, fromLocalDatetimeInput } from '../../lib/datetime.js';
import { formatPrice } from '../../services/products.js';

export async function AdminDiscountsPage() {
  const root = document.createElement('section');
  root.className = 'p-6 sm:p-8 max-w-4xl';

  let codes = [];
  try {
    codes = await listCodes();
  } catch (e) {
    root.innerHTML = errorBox(e.message);
    return root;
  }

  root.innerHTML = `
    <header class="mb-6">
      <h1 class="text-2xl sm:text-3xl font-bold tracking-tight">Promo codes</h1>
      <p class="muted text-sm mt-1" data-summary></p>
    </header>

    <details class="card mb-6" data-add-wrap>
      <summary class="px-4 py-3 cursor-pointer font-medium">+ New promo code</summary>
      <form data-add class="p-4 pt-0 grid sm:grid-cols-2 gap-3" novalidate></form>
    </details>

    <div data-list class="space-y-3"></div>
    <div data-empty class="hidden text-center py-14 rounded-lg"
         style="border:1px dashed var(--color-border); background: var(--color-surface)">
      <p class="font-medium">No promo codes yet.</p>
      <p class="text-sm muted mt-1">Add one above to start running campaigns.</p>
    </div>
  `;

  const summaryEl = root.querySelector('[data-summary]');
  const listEl    = root.querySelector('[data-list]');
  const emptyEl   = root.querySelector('[data-empty]');
  const addForm   = root.querySelector('[data-add]');
  const addWrap   = root.querySelector('[data-add-wrap]');

  addForm.innerHTML = formFields({}, 'add');
  wireForm(addForm, async (payload, btn) => {
    btn.disabled = true; btn.textContent = 'Saving…';
    try {
      const created = await createCode(payload);
      codes.unshift(created);
      addForm.reset();
      addForm.innerHTML = formFields({}, 'add');
      addWrap.removeAttribute('open');
      rerender();
      showToast('Promo code created', { variant: 'success' });
    } catch (err) {
      showToast(friendlyError(err), { variant: 'error' });
    } finally {
      btn.disabled = false; btn.textContent = 'Create';
    }
  });

  function rerender() {
    summaryEl.textContent = codes.length === 0
      ? 'No codes yet.'
      : `${codes.length} code${codes.length === 1 ? '' : 's'}`;
    if (codes.length === 0) {
      listEl.innerHTML = '';
      emptyEl.classList.remove('hidden');
    } else {
      emptyEl.classList.add('hidden');
      listEl.replaceChildren(...codes.map(buildRow));
    }
  }

  function buildRow(code) {
    const wrap = document.createElement('div');
    wrap.className = 'card overflow-hidden';
    wrap.innerHTML = rowSummary(code);

    const mountToggle = () => {
      const slot = wrap.querySelector('[data-active-toggle]');
      if (!slot) return;
      const toggle = Toggle({
        initial: code.active,
        ariaLabel: 'Active',
        onChange: async (next) => {
          try {
            await setActive(code.id, next);
            code.active = next;
          } catch (err) {
            showToast(err.message || 'Update failed', { variant: 'error' });
            throw err;
          }
        },
      });
      slot.replaceChildren(toggle.el);
    };
    mountToggle();

    // Event delegation ensures Edit / Delete keep working after inline summary re-renders!
    wrap.addEventListener('click', async (e) => {
      if (e.target.closest('[data-edit]')) {
        const editing = wrap.querySelector('[data-edit-form]');
        if (editing) { editing.remove(); return; }
        const form = document.createElement('form');
        form.dataset.editForm = '';
        form.className = 'p-4 border-t grid sm:grid-cols-2 gap-3';
        form.style.borderColor = 'var(--color-border)';
        form.innerHTML = formFields(code, 'edit');
        wireForm(form, async (payload, btn) => {
          btn.disabled = true; btn.textContent = 'Saving…';
          try {
            const updated = await updateCode(code.id, payload);
            Object.assign(code, updated);
            form.remove();
            wrap.querySelector('[data-row-summary]').innerHTML = rowSummaryInner(code);
            mountToggle();
            showToast('Promo code updated', { variant: 'success' });
          } catch (err) {
            showToast(friendlyError(err), { variant: 'error' });
          } finally {
            btn.disabled = false; btn.textContent = 'Save';
          }
        });
        wrap.appendChild(form);
        return;
      }

      if (e.target.closest('[data-delete]')) {
        const ok = await confirmDialog({
          title: `Delete "${code.code}"?`,
          message: 'Customers will no longer be able to use this promo code.',
          confirmText: 'Delete',
          variant: 'danger',
        });
        if (!ok) return;
        try {
          await deleteCode(code.id);
          codes = codes.filter((c) => c.id !== code.id);
          rerender();
          showToast('Promo code deleted', { variant: 'success' });
        } catch (err) {
          showToast(err.message || 'Delete failed', { variant: 'error' });
        }
      }
    });

    return wrap;
  }

  rerender();
  return root;
}

function rowSummary(code) {
  return `
    <div data-row-summary class="px-4 py-3 flex items-center gap-3">
      ${rowSummaryInner(code)}
    </div>`;
}

function rowSummaryInner(code) {
  const usage = code.type === 'percent' ? `${Number(code.value)}%` : formatPrice(code.value);
  const window = formatWindow(code);
  return `
    <div class="flex-1 min-w-0">
      <div class="flex items-center gap-2 flex-wrap">
        <span class="font-mono font-semibold text-sm">${escapeHtml(code.code)}</span>
        ${code.featured ? `<span class="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded"
          style="background:var(--color-primary-soft);color:var(--color-primary)">Featured</span>` : ''}
      </div>
      <div class="text-xs muted mt-0.5">
        ${escapeHtml(usage)} off${code.min_subtotal > 0 ? ` · min ${formatPrice(code.min_subtotal)}` : ''}
        ${code.usage_limit ? ` · cap ${code.usage_limit}` : ''}
        ${code.per_customer_limit ? ` · ${code.per_customer_limit}/customer` : ''}
        ${window ? ` · ${escapeHtml(window)}` : ''}
      </div>
    </div>
    <div data-active-toggle class="shrink-0"></div>
    <button type="button" data-edit class="btn btn-outline shrink-0 text-xs">Edit</button>
    <button type="button" data-delete class="btn btn-ghost shrink-0 text-xs" style="color:#b91c1c" aria-label="Delete">✕</button>
  `;
}

function formatWindow(code) {
  const f = code.valid_from  ? new Date(code.valid_from).toLocaleDateString()  : null;
  const u = code.valid_until ? new Date(code.valid_until).toLocaleDateString() : null;
  if (f && u) return `${f} → ${u}`;
  if (f) return `from ${f}`;
  if (u) return `until ${u}`;
  return '';
}

function formFields(c, prefix) {
  const v = (k, fallback = '') => escapeHtml(c[k] != null ? String(c[k]) : fallback);
  return `
    <div>
      <label class="label">Code</label>
      <input data-field="code" class="input" maxlength="40" required
             value="${v('code')}" placeholder="SUMMER25" autocomplete="off" />
    </div>
    <div>
      <label class="label">Type</label>
      <select data-field="type" class="input">
        <option value="percent" ${c.type === 'percent' ? 'selected' : ''}>Percent (%)</option>
        <option value="fixed"   ${c.type === 'fixed'   ? 'selected' : ''}>Fixed amount</option>
      </select>
    </div>
    <div>
      <label class="label">Value</label>
      <input data-field="value" type="number" min="0.01" step="0.01" class="input" required
             value="${v('value')}" />
    </div>
    <div>
      <label class="label">Min order subtotal</label>
      <input data-field="minSubtotal" type="number" min="0" step="0.01" class="input"
             value="${v('min_subtotal', '0')}" />
    </div>
    <div>
      <label class="label">Total usage limit</label>
      <input data-field="usageLimit" type="number" min="1" step="1" class="input"
             value="${v('usage_limit')}" placeholder="unlimited" />
    </div>
    <div>
      <label class="label">Per-customer limit</label>
      <input data-field="perCustomerLimit" type="number" min="1" step="1" class="input"
             value="${v('per_customer_limit')}" placeholder="unlimited" />
    </div>
    <div>
      <label class="label">Valid from</label>
      <input data-field="validFrom" type="datetime-local" class="input"
             value="${escapeHtml(toLocalDatetimeInput(c.valid_from))}" />
    </div>
    <div>
      <label class="label">Valid until</label>
      <input data-field="validUntil" type="datetime-local" class="input"
             value="${escapeHtml(toLocalDatetimeInput(c.valid_until))}" />
    </div>
    <div class="sm:col-span-2 pt-2 border-t" style="border-color:var(--color-border)">
      <label class="flex items-center gap-2 text-sm">
        <input type="checkbox" data-field="featured" ${c.featured ? 'checked' : ''} />
        <span class="font-medium">Feature on storefront</span>
      </label>
      <p class="text-xs muted mt-1 ml-6">
        Shown in the sitewide announcement bar and the cart banner. Leave off for private codes.
      </p>
    </div>
    <div class="sm:col-span-2">
      <label class="label">Banner copy <span class="muted">(optional)</span></label>
      <input data-field="description" class="input" maxlength="120"
             value="${v('description')}"
             placeholder="e.g., 25% off summer sale — orders over ৳500" />
      <p class="text-xs muted mt-1">Falls back to "X% off" / "৳X off" if empty.</p>
    </div>
    <div class="sm:col-span-2 flex justify-end">
      <button data-submit type="submit" class="btn btn-primary">${prefix === 'edit' ? 'Save' : 'Create'}</button>
    </div>
  `;
}

function wireForm(form, onSubmit) {
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const get = (name) => form.querySelector(`[data-field="${name}"]`)?.value;
    const featuredEl = form.querySelector('[data-field="featured"]');
    const payload = {
      code: get('code'),
      type: get('type'),
      value: get('value'),
      minSubtotal: get('minSubtotal'),
      usageLimit: get('usageLimit'),
      perCustomerLimit: get('perCustomerLimit'),
      validFrom: fromLocalDatetimeInput(get('validFrom')),
      validUntil: fromLocalDatetimeInput(get('validUntil')),
      featured: !!featuredEl?.checked,
      description: get('description'),
    };
    if (!payload.code?.trim()) return showToast('Code is required.', { variant: 'error' });
    if (!Number(payload.value) || Number(payload.value) <= 0) {
      return showToast('Value must be greater than zero.', { variant: 'error' });
    }
    if (payload.type === 'percent' && Number(payload.value) > 100) {
      return showToast('Percent value cannot exceed 100.', { variant: 'error' });
    }
    if (payload.validFrom && payload.validUntil && payload.validUntil <= payload.validFrom) {
      return showToast('"Valid until" must be after "Valid from".', { variant: 'error' });
    }
    const btn = form.querySelector('[data-submit]');
    await onSubmit(payload, btn);
  });
}

function friendlyError(err) {
  const m = (err.message || '').toLowerCase();
  if (m.includes('duplicate') || m.includes('unique')) return 'A code with that name already exists.';
  return err.message || 'Save failed';
}

function errorBox(msg) {
  return `<div class="p-6 rounded-lg" style="background:#fef2f2;color:#991b1b">
    Failed to load: ${escapeHtml(msg)}
  </div>`;
}
