import { escapeHtml } from '../lib/dom.js';
import { normalizeError } from '../lib/error-service.js';

// Clean History-API router with seamless legacy `#/...` compatibility,
// request-cancellation (`AbortController`), generation guards, explicit
// `unmount()` lifecycle cleanup, and top-level error boundary.

const routes = [];
let mountEl = null;
let notFoundHandler = (path) => defaultNotFound(path);
let activeController = null;
let activeCleanup = null;
let renderGeneration = 0;
let started = false;

export function defineRoute(pattern, render) {
  const keys = [];
  const regex = new RegExp(
    '^' +
      pattern.replace(/:([a-zA-Z]+)/g, (_, key) => {
        keys.push(key);
        return '([^/]+)';
      }) +
      '$'
  );
  routes.push({ regex, keys, render });
}

export function setNotFoundHandler(fn) {
  notFoundHandler = fn;
}

export function currentRoutePath() {
  if (location.hash && location.hash.startsWith('#/')) {
    return location.hash.slice(1);
  }
  return (location.pathname || '/') + (location.search || '');
}

export function navigate(path, { replace = false } = {}) {
  const normalized = path.startsWith('#') ? path.slice(1) : path;
  const target = normalized.startsWith('/') ? normalized : `/${normalized}`;
  if (replace) {
    history.replaceState({}, '', target);
  } else {
    history.pushState({}, '', target);
  }
  renderCurrent();
}

export function startRouter(el) {
  mountEl = el;
  if (!started) {
    started = true;

    // Migrate legacy hash URL (e.g. /#/products) to clean History URL on initial boot.
    if (location.hash && location.hash.startsWith('#/')) {
      history.replaceState({}, '', location.hash.slice(1));
    }

    window.addEventListener('popstate', () => renderCurrent());
    window.addEventListener('hashchange', () => {
      if (location.hash && location.hash.startsWith('#/')) {
        history.replaceState({}, '', location.hash.slice(1));
        renderCurrent();
      }
    });

    // Delegated SPA link interception for both clean `/...` and legacy `#/...` links.
    document.addEventListener('click', (e) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = e.target?.closest?.('a[href]');
      if (!a) return;
      if (a.target === '_blank' || a.hasAttribute('download')) return;
      const href = a.getAttribute('href') || '';
      if (href.startsWith('#/')) {
        e.preventDefault();
        navigate(href.slice(1));
      } else if (href.startsWith('/') && !href.startsWith('//') && !href.startsWith('/api/')) {
        e.preventDefault();
        navigate(href);
      }
    });
  }
  renderCurrent();
}

function runCleanup() {
  if (typeof activeCleanup === 'function') {
    try { activeCleanup(); } catch {}
    activeCleanup = null;
  }
}

export async function renderCurrent() {
  if (!mountEl) return;

  const gen = ++renderGeneration;
  if (activeController) activeController.abort();
  activeController = new AbortController();
  const { signal } = activeController;

  const raw = currentRoutePath();
  const qIdx = raw.indexOf('?');
  const path = (qIdx === -1 ? raw : raw.slice(0, qIdx)).replace(/\/+$/, '') || '/';
  const queryString = qIdx === -1 ? '' : raw.slice(qIdx + 1);
  const query = Object.fromEntries(new URLSearchParams(queryString));

  window.dispatchEvent(new CustomEvent('route:start', { detail: { path, query } }));

  try {
    let matched = null;
    let params = { query, signal };

    for (const route of routes) {
      const m = route.regex.exec(path);
      if (m) {
        matched = route;
        for (let i = 0; i < route.keys.length; i++) {
          try {
            params[route.keys[i]] = decodeURIComponent(m[i + 1]);
          } catch {
            params[route.keys[i]] = m[i + 1];
          }
        }
        break;
      }
    }

    const result = matched
      ? await matched.render(params)
      : await notFoundHandler(path, params);

    // Abort stale renders if another navigation happened while awaiting.
    if (gen !== renderGeneration || signal.aborted) return;

    // A guard (like requireAdmin) may redirect and return null.
    if (result === null || result === undefined) return;

    runCleanup();

    if (result && typeof result === 'object' && 'node' in result) {
      mountEl.replaceChildren(result.node);
      activeCleanup = typeof result.unmount === 'function' ? result.unmount : null;
    } else {
      mountEl.replaceChildren(result);
      activeCleanup = typeof result?._unmount === 'function' ? result._unmount : null;
    }

    window.scrollTo(0, 0);
  } catch (err) {
    if (gen !== renderGeneration || signal.aborted) return;
    runCleanup();
    const { userMessage } = normalizeError(err, { context: `route:${path}` });
    mountEl.replaceChildren(routeErrorNode(userMessage));
  } finally {
    if (gen === renderGeneration) {
      window.dispatchEvent(new CustomEvent('route:end', { detail: { path, query } }));
    }
  }
}

function routeErrorNode(message) {
  const el = document.createElement('section');
  el.className = 'min-h-[60vh] flex items-center justify-center p-6';
  el.innerHTML = `
    <div class="card max-w-md w-full p-8 text-center">
      <h1 class="text-xl font-bold">Page unavailable</h1>
      <p class="muted text-sm mt-2">${escapeHtml(message)}</p>
      <div class="mt-5 flex gap-2 justify-center">
        <button type="button" data-retry class="btn btn-primary">Try again</button>
        <a href="/" class="btn btn-ghost">Go home</a>
      </div>
    </div>
  `;
  el.querySelector('[data-retry]').addEventListener('click', () => renderCurrent());
  return el;
}

function defaultNotFound(path) {
  const el = document.createElement('div');
  el.className = 'p-8 text-center';
  el.innerHTML = `<h1 class="text-2xl font-semibold">404</h1>
    <p class="muted mt-2">No route matched <code>${escapeHtml(path)}</code>.</p>
    <a href="/" class="underline mt-4 inline-block" style="color: var(--color-primary)">Go home</a>`;
  return el;
}
