import { getSiteContent } from '../services/site-content.js';
import { sanitizeHtml } from '../lib/sanitize.js';
import { escapeHtml } from '../lib/dom.js';

export async function AboutPage() {
  const root = document.createElement('section');
  root.className = 'container-x py-10 sm:py-14';

  let content;
  try { content = await getSiteContent(); }
  catch { content = {}; }

  if (!content.about_html || !content.about_html.trim()) {
    root.innerHTML = `
      <div class="max-w-2xl mx-auto text-center py-20">
        <h1 class="text-3xl sm:text-4xl font-bold tracking-tight">About</h1>
        <p class="muted mt-3">This page is coming soon.</p>
      </div>`;
    return root;
  }

  root.innerHTML = `
    <article class="max-w-3xl mx-auto">
      <header class="mb-8 sm:mb-10">
        <h1 class="text-3xl sm:text-5xl font-bold tracking-tight">About</h1>
        <div class="mt-2 h-1 w-14 rounded-full" style="background:var(--color-primary)"></div>
      </header>
      <div data-prose class="prose-content text-[15px] sm:text-base leading-relaxed"></div>
    </article>
  `;

  const proseEl = root.querySelector('[data-prose]');
  proseEl.innerHTML = sanitizeHtml(content.about_html);

  return root;
}
