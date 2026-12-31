import { getSiteContent } from '../services/site-content.js';
import { sanitizeHtml } from '../lib/sanitize.js';

function isBlankRichHtml(html) {
  if (!html) return true;
  const stripped = String(html).replace(/<[^>]*>/g, '').replace(/&nbsp;/g, '').trim();
  return stripped.length === 0;
}

export async function AboutPage() {
  const root = document.createElement('section');
  root.className = 'container-x py-10 sm:py-14';

  let content;
  try { content = await getSiteContent(); }
  catch { content = {}; }

  if (isBlankRichHtml(content.about_html)) {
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

  root.querySelector('[data-prose]').innerHTML = sanitizeHtml(content.about_html);
  return root;
}
