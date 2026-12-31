import { getSiteContent } from '../services/site-content.js';
import { escapeHtml } from '../lib/dom.js';
import { safeHref, safeTelHref } from '../lib/safe-url.js';

export async function ContactPage() {
  const root = document.createElement('section');
  root.className = 'container-x py-10 sm:py-14';

  let c;
  try { c = await getSiteContent(); }
  catch { c = {}; }

  const extUrl = safeHref(c.contact_external_url || '', { allowHash: false, allowRelative: false });
  const mapUrl = safeHref(c.contact_map_url || '', { allowHash: false, allowRelative: false });
  const telUrl = safeTelHref(c.contact_phone || '');
  const mailUrl = c.contact_email ? safeHref(`mailto:${c.contact_email.trim()}`, { allowMailto: true, allowHash: false, allowRelative: false }) : null;
  const hasAny = c.contact_phone || c.contact_email || c.contact_address || c.contact_hours;

  root.innerHTML = `
    <div class="max-w-3xl mx-auto">
      <header class="mb-8">
        <h1 class="text-3xl sm:text-5xl font-bold tracking-tight">Get in touch</h1>
        <div class="mt-2 h-1 w-14 rounded-full" style="background:var(--color-primary)"></div>
        <p class="mt-4 text-base muted max-w-prose">
          Got a question about an order, a product, or anything else? Reach us using whichever channel works best for you.
        </p>
      </header>

      ${extUrl ? primaryCta(extUrl, c.contact_external_label) : ''}

      <div class="grid sm:grid-cols-2 gap-3">
        ${c.contact_phone   ? infoCard('Phone',   c.contact_phone,   telUrl,  iconPhone) : ''}
        ${c.contact_email   ? infoCard('Email',   c.contact_email,   mailUrl, iconMail)  : ''}
        ${c.contact_address ? infoCard('Address', c.contact_address, mapUrl,  iconPin)   : ''}
        ${c.contact_hours   ? infoCard('Hours',   c.contact_hours,   null,    iconClock) : ''}
      </div>

      ${mapUrl ? `
        <a href="${escapeHtml(mapUrl)}" target="_blank" rel="noopener noreferrer"
           class="btn btn-ghost mt-6 inline-flex">
          ${iconPin()} <span>Open in Maps</span>
        </a>` : ''}

      ${!hasAny && !extUrl ? `
        <div class="card p-8 text-center">
          <p class="font-medium">Contact details haven't been added yet.</p>
          <p class="muted text-sm mt-1">Please check back soon.</p>
        </div>` : ''}
    </div>
  `;

  return root;
}

function primaryCta(href, label) {
  return `
    <a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer"
       class="block rounded-2xl mb-5 overflow-hidden group"
       style="background:color-mix(in srgb, var(--color-primary) 12%, var(--color-surface));
              border:1px solid color-mix(in srgb, var(--color-primary) 30%, transparent)">
      <div class="p-5 sm:p-6 flex items-center gap-4">
        <span class="shrink-0 w-12 h-12 rounded-full inline-flex items-center justify-center"
              style="background:var(--color-primary); color:var(--color-primary-fg, #fff)">
          ${iconChat()}
        </span>
        <div class="flex-1 min-w-0">
          <div class="font-semibold text-base sm:text-lg">${escapeHtml(label || 'Message us')}</div>
          <div class="muted text-sm">Tap to start a conversation.</div>
        </div>
        <span class="shrink-0 text-sm font-medium" style="color:var(--color-primary)">
          Open <span class="inline-block transition-transform group-hover:translate-x-0.5">→</span>
        </span>
      </div>
    </a>`;
}

function infoCard(label, value, href, icon) {
  const inner = `
    <div class="flex items-start gap-3">
      <span class="shrink-0 mt-0.5 w-9 h-9 rounded-full inline-flex items-center justify-center"
            style="background:var(--color-primary-soft); color:var(--color-primary)">
        ${icon()}
      </span>
      <div class="min-w-0">
        <div class="text-[11px] uppercase tracking-wider muted">${escapeHtml(label)}</div>
        <div class="font-medium mt-0.5 break-words whitespace-pre-line">${escapeHtml(value)}</div>
      </div>
    </div>`;
  if (href) {
    const ext = /^https?:\/\//i.test(href) ? ' target="_blank" rel="noopener noreferrer"' : '';
    return `<a href="${escapeHtml(href)}"${ext} class="card p-4 sm:p-5 hover:shadow-md transition block">${inner}</a>`;
  }
  return `<div class="card p-4 sm:p-5">${inner}</div>`;
}

const ICON_BASE = `width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"`;
function iconPhone() { return `<svg ${ICON_BASE}><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>`; }
function iconMail()  { return `<svg ${ICON_BASE}><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/></svg>`; }
function iconPin()   { return `<svg ${ICON_BASE}><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>`; }
function iconClock() { return `<svg ${ICON_BASE}><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>`; }
function iconChat()  { return `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>`; }
