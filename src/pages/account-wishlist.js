import { fetchWishlistProducts, onWishlistChange } from '../services/wishlist.js';
import { ProductCard } from '../components/product-card.js';
import { AccountSubnav } from './_account-nav.js';
import { isCustomerLoggedIn } from '../services/customer-auth.js';
import { escapeHtml } from '../lib/dom.js';
import { userFriendlyError } from '../lib/error-service.js';

export async function AccountWishlistPage() {
  const root = document.createElement('section');
  root.className = 'container-x py-8 max-w-5xl';

  root.innerHTML = `
    <header class="mb-4">
      <h1 class="text-2xl sm:text-3xl font-bold tracking-tight">My wishlist</h1>
      <p class="muted text-sm mt-1">Products you've saved for later.</p>
    </header>
  `;

  if (isCustomerLoggedIn()) root.appendChild(AccountSubnav('wishlist'));

  const grid = document.createElement('div');
  grid.className = 'mt-4';
  root.appendChild(grid);

  async function render() {
    let products = [];
    try {
      products = await fetchWishlistProducts();
    } catch (err) {
      grid.className = 'mt-4';
      grid.innerHTML = `<div class="card p-6 text-sm" style="color:#b91c1c">${escapeHtml(userFriendlyError(err, { context: 'wishlist' }))}</div>`;
      return;
    }
    if (!products.length) {
      // Reset grid className so empty state spans full width instead of squishing into 1 column.
      grid.className = 'mt-4';
      grid.innerHTML = `
        <div class="text-center py-16 rounded-lg"
             style="border:1px dashed var(--color-border); background:var(--color-surface)">
          <p class="font-medium">Your wishlist is empty.</p>
          <p class="text-sm muted mt-1">Tap the heart on any product to save it here.</p>
          <a href="/products" class="btn btn-primary mt-5">Browse products</a>
        </div>`;
      return;
    }
    grid.className = 'mt-4 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4';
    grid.replaceChildren(...products.map((p) => ProductCard(p)));
  }

  await render();
  const unsub = onWishlistChange(() => { if (root.isConnected) render(); });
  root._unmount = unsub;
  return root;
}
