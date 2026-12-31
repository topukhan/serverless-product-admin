import { getSiteContent, updateSiteContent } from '../../services/site-content.js';
import { showToast } from '../../components/toast.js';
import { escapeHtml } from '../../lib/dom.js';

const SOCIAL_PLATFORMS = [
  'facebook', 'instagram', 'twitter', 'youtube', 'tiktok',
  'linkedin', 'whatsapp', 'telegram', 'github', 'website',
];

export async function AdminFooterPage() {
  const root = document.createElement('section');
  root.className = 'p-6 sm:p-8 max-w-3xl';

  let content;
  try { content = await getSiteContent(); }
  catch (e) { root.innerHTML = errorBox(e.message); return root; }

  const v = (k) => escapeHtml(content[k] ?? '');
  let socialLinks = Array.isArray(content.social_links) ? content.social_links.map((x) => ({ ...x })) : [];
  let footerLinks = Array.isArray(content.footer_links) ? content.footer_links.map((x) => ({ ...x })) : [];

  root.innerHTML = `
    <header class="mb-6">
      <h1 class="text-2xl sm:text-3xl font-bold tracking-tight">Footer</h1>
      <p class="muted text-sm mt-1">Tagline, copyright, social, and quick links shown on every public page.</p>
    </header>

    <form data-form class="space-y-6" novalidate>
      <div class="card p-5 sm:p-6 space-y-4">
        <div>
          <label class="label">Tagline</label>
          <input data-field="footer_tagline" class="input" maxlength="200"
                 value="${v('footer_tagline')}"
                 placeholder="Curated goods. Hand-picked daily." />
        </div>
        <div>
          <label class="label">Copyright</label>
          <input data-field="footer_copyright" class="input" maxlength="200"
                 value="${v('footer_copyright')}"
                 placeholder="© ${new Date().getFullYear()} Your Shop. All rights reserved." />
        </div>
      </div>

      <div class="card p-5 sm:p-6">
        <div class="flex items-center justify-between mb-3">
          <h2 class="font-semibold">Social links</h2>
          <button type="button" data-add-social class="btn btn-ghost text-sm">+ Add</button>
        </div>
        <div data-social-list class="space-y-2"></div>
        <p data-social-empty class="muted text-sm hidden">No social links yet.</p>
      </div>

      <div class="card p-5 sm:p-6">
        <div class="flex items-center justify-between mb-3">
          <h2 class="font-semibold">Quick links</h2>
          <button type="button" data-add-link class="btn btn-ghost text-sm">+ Add</button>
        </div>
        <div data-links-list class="space-y-2"></div>
        <p data-links-empty class="muted text-sm hidden">No quick links yet.</p>
      </div>

      <div class="flex justify-end">
        <button data-submit type="submit" class="btn btn-primary">Save footer</button>
      </div>
    </form>
  `;

  const form         = root.querySelector('[data-form]');
  const socialList   = root.querySelector('[data-social-list]');
  const linksList    = root.querySelector('[data-links-list]');
  const socialEmpty  = root.querySelector('[data-social-empty]');
  const linksEmpty   = root.querySelector('[data-links-empty]');
  const submitBtn    = root.querySelector('[data-submit]');

  // Sync live DOM values back into state arrays before mutating rows so unsaved typing is never lost!
  function syncSocialFromDom() {
    const rows = Array.from(socialList.querySelectorAll('[data-social-row]'));
    if (rows.length > 0) {
      socialLinks = rows.map((row) => ({
        platform: row.querySelector('[data-platform]').value,
        url:      row.querySelector('[data-url]').value,
      }));
    }
  }
  function syncLinksFromDom() {
    const rows = Array.from(linksList.querySelectorAll('[data-link-row]'));
    if (rows.length > 0) {
      footerLinks = rows.map((row) => ({
        label: row.querySelector('[data-label]').value,
        href:  row.querySelector('[data-href]').value,
      }));
    }
  }

  function paintSocial() {
    socialList.replaceChildren(...socialLinks.map((link, i) => socialRow(link, () => {
      syncSocialFromDom();
      socialLinks.splice(i, 1);
      paintSocial();
    })));
    socialEmpty.classList.toggle('hidden', socialLinks.length > 0);
  }
  function paintLinks() {
    linksList.replaceChildren(...footerLinks.map((link, i) => linkRow(link, () => {
      syncLinksFromDom();
      footerLinks.splice(i, 1);
      paintLinks();
    })));
    linksEmpty.classList.toggle('hidden', footerLinks.length > 0);
  }
  paintSocial();
  paintLinks();

  root.querySelector('[data-add-social]').addEventListener('click', () => {
    syncSocialFromDom();
    socialLinks.push({ platform: 'facebook', url: '' });
    paintSocial();
  });
  root.querySelector('[data-add-link]').addEventListener('click', () => {
    syncLinksFromDom();
    footerLinks.push({ label: '', href: '' });
    paintLinks();
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    syncSocialFromDom();
    syncLinksFromDom();
    const social = socialLinks
      .map((x) => ({ platform: x.platform, url: x.url.trim() }))
      .filter((x) => x.url);
    const quick = footerLinks
      .map((x) => ({ label: x.label.trim(), href: x.href.trim() }))
      .filter((x) => x.label && x.href);

    submitBtn.disabled = true; submitBtn.textContent = 'Saving…';
    try {
      await updateSiteContent({
        footer_tagline:   form.querySelector('[data-field="footer_tagline"]').value.trim() || null,
        footer_copyright: form.querySelector('[data-field="footer_copyright"]').value.trim() || null,
        social_links:     social,
        footer_links:     quick,
      });
      socialLinks = social;
      footerLinks = quick;
      paintSocial();
      paintLinks();
      showToast('Footer saved', { variant: 'success' });
    } catch (err) {
      showToast(err.message || 'Save failed', { variant: 'error' });
    } finally {
      submitBtn.disabled = false; submitBtn.textContent = 'Save footer';
    }
  });

  return root;
}

function socialRow(link, onRemove) {
  const row = document.createElement('div');
  row.dataset.socialRow = '';
  row.className = 'grid grid-cols-[140px_1fr_auto] gap-2';
  row.innerHTML = `
    <select data-platform class="input">
      ${SOCIAL_PLATFORMS.map((p) =>
        `<option value="${p}" ${link.platform === p ? 'selected' : ''}>${p}</option>`).join('')}
    </select>
    <input data-url class="input" placeholder="https://…" value="${escapeHtml(link.url || '')}" />
    <button type="button" class="btn btn-ghost" aria-label="Remove">✕</button>
  `;
  row.querySelector('button').addEventListener('click', onRemove);
  return row;
}

function linkRow(link, onRemove) {
  const row = document.createElement('div');
  row.dataset.linkRow = '';
  row.className = 'grid grid-cols-[1fr_2fr_auto] gap-2';
  row.innerHTML = `
    <input data-label class="input" placeholder="Label" value="${escapeHtml(link.label || '')}" />
    <input data-href  class="input" placeholder="https://… or /products" value="${escapeHtml(link.href || '')}" />
    <button type="button" class="btn btn-ghost" aria-label="Remove">✕</button>
  `;
  row.querySelector('button').addEventListener('click', onRemove);
  return row;
}

function errorBox(msg) {
  return `<div class="p-6 rounded-lg" style="background:#fef2f2;color:#991b1b">
    Failed to load: ${escapeHtml(msg)}
  </div>`;
}
