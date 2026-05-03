import { Header } from './header.js';
import { Footer } from './footer.js';
import { AnnouncementBar } from './announcement-bar.js';
import { TopBar } from './top-bar.js';
import { BottomNav } from './bottom-nav.js';
import { mountNotices } from './notice.js';

// Wraps a page node with header + footer. Pages return their own DOM,
// the router calls Layout(pageNode) to mount the full shell.
export function Layout(pageNode) {
  const el = document.createElement('div');
  el.className = 'min-h-screen flex flex-col';

  // Sitewide top strip notices render above the announcement bar.
  // Announcement bar suppresses itself if a top_global notice is active.
  const noticesTop = document.createElement('div');
  mountNotices(noticesTop, 'top_global');

  const main = document.createElement('main');
  main.className = 'flex-1';
  main.appendChild(pageNode);
  // pb-16 lg:pb-0 keeps page content clear of the fixed mobile bottom nav.
  el.classList.add('pb-16', 'lg:pb-0');
  el.append(TopBar(), noticesTop, AnnouncementBar(), Header(), main, Footer(), BottomNav());
  return el;
}
