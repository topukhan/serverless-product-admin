import { Header } from './header.js';
import { Footer } from './footer.js';
import { AnnouncementBar } from './announcement-bar.js';
import { TopBar } from './top-bar.js';
import { BottomNav } from './bottom-nav.js';
import { mountNotices } from './notice.js';
import { onLangChange } from '../services/i18n.js';

// Persistent public storefront shell: mounts TopBar, Notices, AnnouncementBar,
// Header, Footer, and BottomNav ONCE and swaps only `<main>` on route changes.
// Eliminates layout flicker and prevents global listener leaks across routes.

let shellEl = null;
let mainEl = null;
let pageUnmount = null;

function buildShell() {
  const el = document.createElement('div');
  el.className = 'min-h-screen flex flex-col pb-16 lg:pb-0';

  const noticesTop = document.createElement('div');
  mountNotices(noticesTop, 'top_global');

  const main = document.createElement('main');
  main.className = 'flex-1';

  el.append(
    TopBar(),
    noticesTop,
    AnnouncementBar(),
    Header(),
    main,
    Footer(),
    BottomNav()
  );

  shellEl = el;
  mainEl = main;
  return el;
}

export function resetPublicShell() {
  shellEl = null;
  mainEl = null;
}

// Rebuild shell chrome when storefront language switches (EN <-> BN).
if (typeof window !== 'undefined') {
  onLangChange(() => {
    if (!shellEl || !shellEl.isConnected) return;
    const currentChildren = Array.from(mainEl.childNodes);
    const parent = shellEl.parentNode;
    buildShell();
    mainEl.replaceChildren(...currentChildren);
    parent?.replaceChildren(shellEl);
  });
}

export function Layout(pageResult) {
  if (!shellEl) buildShell();

  if (typeof pageUnmount === 'function') {
    try { pageUnmount(); } catch {}
    pageUnmount = null;
  }

  let node = pageResult;
  if (pageResult && typeof pageResult === 'object' && 'node' in pageResult) {
    node = pageResult.node;
    pageUnmount = typeof pageResult.unmount === 'function' ? pageResult.unmount : null;
  } else if (typeof pageResult?._unmount === 'function') {
    pageUnmount = pageResult._unmount;
  }

  mainEl.replaceChildren(node);

  return {
    node: shellEl,
    unmount: () => {
      if (typeof pageUnmount === 'function') {
        try { pageUnmount(); } catch {}
        pageUnmount = null;
      }
    },
  };
}
