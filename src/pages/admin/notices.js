import {
  listNotices,
  createNotice,
  updateNotice,
  setNoticeActive,
  deleteNotice,
  STYLES,
  TONES,
  PLACEMENTS,
  CTA_KINDS,
} from '../../services/notices.js';
import { getAdminProducts } from '../../services/admin-products.js';
import { getAdminCategories } from '../../services/admin-categories.js';
import { Toggle } from '../../components/toggle.js';
import { confirmDialog } from '../../components/dialog.js';
import { showToast } from '../../components/toast.js';
import { escapeHtml } from '../../lib/dom.js';
import { toLocalDatetimeInput, fromLocalDatetimeInput } from '../../lib/datetime.js';

const PLACEMENT_LABELS = {
  top_global:     'Sitewide top strip',
  home_below_nav: 'Home — below navbar',
  home_modal:     'Home — first-visit alert',
  product_detail: 'Product detail pages',
};

const TONE_LABELS = {
  primary: 'Primary (theme)',
  info:    'Info (blue)',
  warning: 'Warning (amber)',
  success: 'Success (green)',
  neutral: 'Neutral (surface)',
};

const STYLE_LABELS = {
  strip: 'Strip — thin sitewide bar',
  card:  'Card — well-designed callout block',
  modal: 'Modal — first-visit alert popup',
};

export async function AdminNoticesPage() {
  const root = document.createElement('section');
  root.className = 'p-6 sm:p-8 max-w-4xl';

  let notices = [];
  let products = [];
  let categories = [];
  try {
    [notices, products, categories] = await Promise.all([
      listNotices(),
      getAdminProducts().catch(() => []),
      getAdminCategories().catch(() => []),
    ]);
  } catch (e) {
    root.innerHTML = errorBox(e.message);
    return root;
  }

  root.innerHTML = `
    <header class="mb-6">
      <h1 class="text-2xl sm:text-3xl font-bold tracking-tight">Notices</h1>
      <p class="muted text-sm mt-1" data-summary></p>
    </header>

    <details class="card mb-6" data-add-wrap>
      <summary class="px-4 py-3 cursor-pointer font-medium">+ New notice</summary>
      <form data-add class="p-4 pt-0 grid sm:grid-cols-2 gap-3" novalidate></form>
    </details>

    <div data-list class="space-y-3"></div>
    <div data-empty class="hidden text-center py-14 rounded-lg"
         style="border:1px dashed var(--color-border); background: var(--color-surface)">
      <p class="font-medium">No notices yet.</p>
      <p class="text-sm muted mt-1">Add one above to push an announcement to your storefront.</p>
    </div>
  `;

  const summaryEl = root.querySelector('[data-summary]');
  const listEl    = root.querySelector('[data-list]');
  const emptyEl   = root.querySelector('[data-empty]');
  const addForm   = root.querySelector('[data-add]');
  const addWrap   = root.querySelector('[data-add-wrap]');

  hydrateForm(addForm, {}, products, categories);
  wireForm(addForm, async (payload, btn) => {
    btn.disabled = true; btn.textContent = 'Saving…';
    try {
      const created = await createNotice(payload);
      notices.unshift(created);
      addForm.reset();
      hydrateForm(addForm, {}, products, categories);
      addWrap.removeAttribute('open');
      rerender();
      showToast('Notice created', { variant: 'success' });
    } catch (err) {
      showToast(friendlyError(err), { variant: 'error' });
    } finally {
      btn.disabled = false; btn.textContent = 'Create';
    }
  });

  function rerender() {
    summaryEl.textContent = notices.length === 0
      ? 'No notices yet.'
      : `${notices.length} notice${notices.length === 1 ? '' : 's'}`;
    if (notices.length === 0) {
      listEl.innerHTML = '';
      emptyEl.classList.remove('hidden');
    } else {
      emptyEl.classList.add('hidden');
      listEl.replaceChildren(...notices.map(buildRow));
    }
  }

  function buildRow(notice) {
    const wrap = document.createElement('div');
    wrap.className = 'card overflow-hidden';
    wrap.innerHTML = `
      <div data-row-summary class="px-4 py-3 flex items-center gap-4">
        ${rowSummaryInner(notice)}
      </div>`;

    const mountToggle = () => {
      const slot = wrap.querySelector('[data-active-toggle]');
      if (!slot) return;
      const toggle = Toggle({
        initial: notice.active,
        ariaLabel: 'Active',
        onChange: async (next) => {
          try {
            await setNoticeActive(notice.id, next);
            notice.active = next;
          } catch (err) {
            showToast(err.message || 'Update failed', { variant: 'error' });
            throw err;
          }
        },
      });
      slot.replaceChildren(toggle.el);
    };
    mountToggle();

    // Event delegation so Edit / Delete buttons remain interactive after inline re-renders!
    wrap.addEventListener('click', async (e) => {
      if (e.target.closest('[data-edit]')) {
        const editing = wrap.querySelector('[data-edit-form]');
        if (editing) { editing.remove(); return; }
        const form = document.createElement('form');
        form.dataset.editForm = '';
        form.className = 'p-4 border-t grid sm:grid-cols-2 gap-3';
        form.style.borderColor = 'var(--color-border)';
        hydrateForm(form, notice, products, categories);
        wireForm(form, async (payload, btn) => {
          btn.disabled = true; btn.textContent = 'Saving…';
          try {
            const updated = await updateNotice(notice.id, payload);
            Object.assign(notice, updated);
            form.remove();
            wrap.querySelector('[data-row-summary]').innerHTML = rowSummaryInner(notice);
            mountToggle();
            showToast('Notice updated', { variant: 'success' });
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
          title: 'Delete notice?',
          message: 'This will permanently remove the notice. This cannot be undone.',
          confirmText: 'Delete',
          cancelText: 'Keep',
          variant: 'danger',
        });
        if (!ok) return;
        try {
          await deleteNotice(notice.id);
          notices = notices.filter((n) => n.id !== notice.id);
          rerender();
          showToast('Notice deleted', { variant: 'success' });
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

function rowSummaryInner(n) {
  const placements = (n.placements || [])
    .map((p) => PLACEMENT_LABELS[p] || p).join(', ') || 'No placement';
  return `
    <div class="flex-1 min-w-0">
      <div class="flex items-center gap-2 flex-wrap">
        <span class="font-semibold text-sm line-clamp-1">${escapeHtml(n.title || n.body.slice(0, 60))}</span>
        <span class="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded"
              style="background:var(--color-primary-soft);color:var(--color-primary)">${escapeHtml(n.style)}</span>
        ${n.marquee ? `<span class="text-[10px] muted">marquee</span>` : ''}
      </div>
      <div class="text-xs muted mt-0.5 line-clamp-1">${escapeHtml(placements)}</div>
    </div>
    <div data-active-toggle class="shrink-0"></div>
    <button type="button" data-edit class="btn btn-outline shrink-0">Edit</button>
    <button type="button" data-delete class="btn btn-ghost shrink-0" aria-label="Delete">✕</button>
  `;
}

function hydrateForm(form, n, products, categories) {
  const v  = (k, fb = '') => escapeHtml(n[k] != null ? String(n[k]) : fb);
  const has = (p) => Array.isArray(n.placements) && n.placements.includes(p);
  const ctaKind = n.cta_kind || 'none';

  form.innerHTML = `
    <div class="sm:col-span-2">
      <label class="label">Title <span class="muted">(optional)</span></label>
      <input data-field="title" class="input" maxlength="120" value="${v('title')}"
             placeholder="Holiday hours" />
    </div>
    <div class="sm:col-span-2">
      <label class="label">Body <span style="color:#b91c1c">*</span></label>
      <textarea data-field="body" class="input" rows="2" maxlength="500" required
                placeholder="We'll be closed on the 25th. Orders placed today will ship tomorrow.">${v('body')}</textarea>
    </div>
    <div>
      <label class="label">Style</label>
      <select data-field="style" class="input">
        ${STYLES.map((s) => `<option value="${s}" ${n.style === s ? 'selected' : ''}>${STYLE_LABELS[s]}</option>`).join('')}
      </select>
    </div>
    <div>
      <label class="label">Tone</label>
      <select data-field="tone" class="input">
        ${TONES.map((t) => `<option value="${t}" ${n.tone === t ? 'selected' : ''}>${TONE_LABELS[t]}</option>`).join('')}
      </select>
    </div>
    <div class="sm:col-span-2">
      <label class="label">Where to show</label>
      <div class="grid sm:grid-cols-2 gap-2 mt-1" data-placements>
        ${PLACEMENTS.map((p) => `
          <label class="flex items-start gap-2 text-sm p-2 rounded-md"
                 style="border:1px solid var(--color-border);background:var(--color-surface)">
            <input type="checkbox" data-placement="${p}" ${has(p) ? 'checked' : ''} class="mt-0.5" />
            <span>
              <span class="font-medium">${PLACEMENT_LABELS[p]}</span>
            </span>
          </label>
        `).join('')}
      </div>
      <p class="text-xs muted mt-1">
        Top strip is restricted to the Strip style. First-visit alert is restricted to the Modal style.
      </p>
    </div>
    <div>
      <label class="flex items-center gap-2 text-sm mt-2">
        <input type="checkbox" data-field="marquee" ${n.marquee ? 'checked' : ''} />
        <span>Marquee scroll <span class="muted">(strip only)</span></span>
      </label>
    </div>
    <div>
      <label class="flex items-center gap-2 text-sm mt-2">
        <input type="checkbox" data-field="closeable" ${n.closeable !== false ? 'checked' : ''} />
        <span>Visitors can dismiss</span>
      </label>
    </div>
    <div>
      <label class="label">Starts at <span class="muted">(optional)</span></label>
      <input data-field="startsAt" type="datetime-local" class="input" value="${escapeHtml(toLocalDatetimeInput(n.starts_at))}" />
    </div>
    <div>
      <label class="label">Ends at <span class="muted">(optional)</span></label>
      <input data-field="endsAt" type="datetime-local" class="input" value="${escapeHtml(toLocalDatetimeInput(n.ends_at))}" />
    </div>

    <div class="sm:col-span-2 pt-2 border-t" style="border-color:var(--color-border)">
      <label class="label">Call-to-action</label>
      <div class="grid sm:grid-cols-2 gap-3">
        <select data-field="ctaKind" class="input">
          ${CTA_KINDS.map((k) => `<option value="${k}" ${ctaKind === k ? 'selected' : ''}>${ctaKindLabel(k)}</option>`).join('')}
        </select>
        <input data-field="ctaLabel" class="input" maxlength="40"
               value="${v('cta_label')}" placeholder="Shop now" />
      </div>
      <div data-cta-target class="mt-2"></div>
    </div>

    <div class="sm:col-span-2 flex justify-end">
      <button data-submit type="submit" class="btn btn-primary">Save</button>
    </div>
  `;

  const ctaTargetWrap = form.querySelector('[data-cta-target]');
  const ctaKindEl = form.querySelector('[data-field="ctaKind"]');
  const renderCtaTarget = () => {
    const kind = ctaKindEl.value;
    if (kind === 'none') { ctaTargetWrap.innerHTML = ''; return; }
    if (kind === 'product') {
      ctaTargetWrap.innerHTML = `
        <label class="label">Choose product</label>
        <select data-field="ctaTarget" class="input">
          <option value="">— select a product —</option>
          ${products.map((p) => `<option value="${p.id}" ${n.cta_target === p.id ? 'selected' : ''}>${escapeHtml(p.name)}</option>`).join('')}
        </select>`;
    } else if (kind === 'category') {
      ctaTargetWrap.innerHTML = `
        <label class="label">Choose category</label>
        <select data-field="ctaTarget" class="input">
          <option value="">— select a category —</option>
          ${categories.map((c) => `<option value="${c.id}" ${n.cta_target === c.id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
        </select>`;
    } else {
      ctaTargetWrap.innerHTML = `
        <label class="label">Link URL</label>
        <input data-field="ctaTarget" class="input"
               placeholder="https://… or /products"
               value="${v('cta_target')}" />`;
    }
  };
  renderCtaTarget();
  ctaKindEl.addEventListener('change', renderCtaTarget);
}

function ctaKindLabel(k) {
  return ({
    none: 'No button',
    product: 'Go to a product',
    category: 'Filter products by category',
    url: 'Custom link / URL',
  })[k] || k;
}

function wireForm(form, onSubmit) {
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const get = (name) => form.querySelector(`[data-field="${name}"]`)?.value;
    const placements = Array.from(form.querySelectorAll('[data-placement]:checked'))
      .map((el) => el.dataset.placement);
    const style = get('style');
    const payload = {
      title: get('title'),
      body: get('body'),
      style,
      marquee: !!form.querySelector('[data-field="marquee"]')?.checked,
      placements,
      tone: get('tone'),
      startsAt: fromLocalDatetimeInput(get('startsAt')),
      endsAt:   fromLocalDatetimeInput(get('endsAt')),
      ctaKind: get('ctaKind') || 'none',
      ctaLabel: get('ctaLabel'),
      ctaTarget: get('ctaTarget'),
      closeable: !!form.querySelector('[data-field="closeable"]')?.checked,
    };
    if (!payload.body?.trim()) return showToast('Body is required.', { variant: 'error' });
    if (placements.includes('top_global') && style !== 'strip') {
      return showToast('Sitewide top strip is only available for the Strip style.', { variant: 'error' });
    }
    if (placements.includes('home_modal') && style !== 'modal') {
      return showToast('First-visit alert is only available for the Modal style.', { variant: 'error' });
    }
    if (payload.ctaKind !== 'none' && !payload.ctaTarget) {
      return showToast('Pick a target for the call-to-action.', { variant: 'error' });
    }
    if (payload.startsAt && payload.endsAt && payload.endsAt <= payload.startsAt) {
      return showToast('"Ends at" must be after "Starts at".', { variant: 'error' });
    }
    const btn = form.querySelector('[data-submit]');
    await onSubmit(payload, btn);
  });
}

function friendlyError(err) {
  const m = (err.message || '').toLowerCase();
  if (m.includes('notices_marquee_only_strip'))     return 'Marquee only works with the Strip style.';
  if (m.includes('notices_top_global_strip_only'))  return 'Sitewide top strip placement requires the Strip style.';
  if (m.includes('notices_home_modal_modal_only'))  return 'First-visit alert placement requires the Modal style.';
  if (m.includes('notices_window'))                 return '"Ends at" must be after "Starts at".';
  return err.message || 'Save failed';
}

function errorBox(msg) {
  return `<div class="p-6 rounded-lg" style="background:#fef2f2;color:#991b1b">
    Failed to load: ${escapeHtml(msg)}
  </div>`;
}
