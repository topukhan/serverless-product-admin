import './styles/main.css';

import { isSupabaseConfigured } from './services/supabase.js';
import { loadBranding } from './services/branding.js';
import { setDefaultStorefrontLang, onLangChange } from './services/i18n.js';
import { initWishlist } from './services/wishlist.js';
import { initAnalytics } from './services/analytics.js';
import { initPixel, trackPixel } from './integrations/pixel.js';
import {
  defineRoute,
  startRouter,
  setNotFoundHandler,
  currentRoutePath,
  renderCurrent,
} from './services/router.js';
import { installRouteLoader } from './components/route-loader.js';

function isAdminPath(path = currentRoutePath()) {
  return path.startsWith('/admin');
}

// Lazy helper: loads public Layout + page module on demand.
async function publicRoute(loader, params) {
  const [{ Layout }, pageEl] = await Promise.all([
    import('./components/layout.js'),
    loader(params),
  ]);
  return Layout(pageEl);
}

// Lazy helper: loads admin guard + persistent AdminLayout + admin page ONLY when visiting /admin/*.
async function adminRoute(loader, active, params) {
  const [{ requireAdmin }, { AdminLayout }] = await Promise.all([
    import('./services/admin-guard.js'),
    import('./components/admin-layout.js'),
  ]);
  return requireAdmin(async () => AdminLayout(await loader(params), { active }));
}

async function boot() {
  const appEl = document.getElementById('app');

  // Guard against unconfigured local or Vercel environments: show friendly setup guide instead of blank screen.
  if (!isSupabaseConfigured) {
    await loadBranding();
    const { SetupRequiredPage } = await import('./pages/setup-required.js');
    appEl.replaceChildren(SetupRequiredPage());
    return;
  }

  const { brand } = await loadBranding();
  setDefaultStorefrontLang(brand.storefront_lang || 'en');
  installRouteLoader();
  initWishlist();

  if (!isAdminPath()) {
    initAnalytics();
    if (brand.fb_pixel_id) initPixel(brand.fb_pixel_id);
  }

  // Track SPA page views for Facebook Pixel on public routes (skip initial boot which initPixel already tracked).
  let firstRoute = true;
  window.addEventListener('route:end', (e) => {
    if (firstRoute) { firstRoute = false; return; }
    const p = e.detail?.path || '/';
    if (!p.startsWith('/admin')) trackPixel('PageView');
  });

  // Re-render current storefront page when visitor toggles বাং / EN.
  onLangChange(() => {
    if (!isAdminPath()) renderCurrent();
  });

  /* ---------- Public Storefront Routes (Lazy Code-Split) ---------- */

  defineRoute('/', (params) =>
    publicRoute(() => import('./pages/home.js').then((m) => m.HomePage(params)), params)
  );
  defineRoute('/products', (params) =>
    publicRoute((p) => import('./pages/products.js').then((m) => m.ProductsPage(p)), params)
  );
  defineRoute('/product/:id', (params) =>
    publicRoute((p) => import('./pages/product-detail.js').then((m) => m.ProductDetailPage(p)), params)
  );
  defineRoute('/cart', (params) =>
    publicRoute(() => import('./pages/cart.js').then((m) => m.CartPage()), params)
  );
  defineRoute('/checkout', (params) =>
    publicRoute(() => import('./pages/checkout.js').then((m) => m.CheckoutPage()), params)
  );
  defineRoute('/track-order', (params) =>
    publicRoute((p) => import('./pages/track-order.js').then((m) => m.TrackOrderPage(p)), params)
  );
  defineRoute('/order/:orderNumber', (params) =>
    publicRoute((p) => import('./pages/order-view.js').then((m) => m.OrderViewPage(p)), params)
  );

  /* Optional Customer Auth & Account Routes */
  defineRoute('/register', (params) =>
    publicRoute(() => import('./pages/register.js').then((m) => m.RegisterPage()), params)
  );
  defineRoute('/login', (params) =>
    publicRoute((p) => import('./pages/login.js').then((m) => m.LoginPage(p)), params)
  );
  defineRoute('/forgot-password', (params) =>
    publicRoute(() => import('./pages/forgot-password.js').then((m) => m.ForgotPasswordPage()), params)
  );
  defineRoute('/account', (params) =>
    publicRoute(() => import('./pages/account.js').then((m) => m.AccountPage()), params)
  );
  defineRoute('/account/orders', (params) =>
    publicRoute((p) => import('./pages/account-orders.js').then((m) => m.AccountOrdersPage(p)), params)
  );
  defineRoute('/account/orders/:orderNumber', (params) =>
    publicRoute((p) => import('./pages/account-order.js').then((m) => m.AccountOrderPage(p)), params)
  );
  defineRoute('/account/wishlist', (params) =>
    publicRoute(() => import('./pages/account-wishlist.js').then((m) => m.AccountWishlistPage()), params)
  );

  /* Static Pages */
  defineRoute('/about', (params) =>
    publicRoute(() => import('./pages/about.js').then((m) => m.AboutPage()), params)
  );
  defineRoute('/contact', (params) =>
    publicRoute(() => import('./pages/contact.js').then((m) => m.ContactPage()), params)
  );

  /* ---------- Admin Routes (Lazy Code-Split) ---------- */

  defineRoute('/admin/login', () =>
    import('./pages/admin/login.js').then((m) => m.AdminLoginPage())
  );
  defineRoute('/admin/setup', () =>
    import('./pages/admin/setup.js').then((m) => m.AdminSetupPage())
  );

  defineRoute('/admin', (params) =>
    adminRoute(() => import('./pages/admin/dashboard.js').then((m) => m.AdminDashboard()), 'dashboard', params)
  );

  // Literal routes must be registered before dynamic :id routes.
  defineRoute('/admin/products', (params) =>
    adminRoute(() => import('./pages/admin/products-list.js').then((m) => m.AdminProductsList()), 'products', params)
  );
  defineRoute('/admin/products/new', (params) =>
    adminRoute(() => import('./pages/admin/product-edit.js').then((m) => m.AdminProductEdit()), 'products', params)
  );
  defineRoute('/admin/products/:id/view', (params) =>
    adminRoute((p) => import('./pages/admin/product-show.js').then((m) => m.AdminProductShow(p)), 'products', params)
  );
  defineRoute('/admin/products/:id', (params) =>
    adminRoute((p) => import('./pages/admin/product-edit.js').then((m) => m.AdminProductEdit(p)), 'products', params)
  );

  defineRoute('/admin/orders', (params) =>
    adminRoute((p) => import('./pages/admin/orders-list.js').then((m) => m.AdminOrdersListPage(p)), 'orders', params)
  );
  defineRoute('/admin/orders/new', (params) =>
    adminRoute(() => import('./pages/admin/order-create.js').then((m) => m.AdminOrderCreatePage()), 'orders', params)
  );
  defineRoute('/admin/orders/:id/edit', (params) =>
    adminRoute((p) => import('./pages/admin/order-create.js').then((m) => m.AdminOrderEditPage(p)), 'orders', params)
  );
  defineRoute('/admin/orders/:id', (params) =>
    adminRoute((p) => import('./pages/admin/order-detail.js').then((m) => m.AdminOrderDetailPage(p)), 'orders', params)
  );

  defineRoute('/admin/categories', (params) =>
    adminRoute(() => import('./pages/admin/categories.js').then((m) => m.AdminCategoriesPage()), 'categories', params)
  );
  defineRoute('/admin/reviews', (params) =>
    adminRoute(() => import('./pages/admin/reviews.js').then((m) => m.AdminReviewsPage()), 'reviews', params)
  );
  defineRoute('/admin/questions', (params) =>
    adminRoute(() => import('./pages/admin/questions.js').then((m) => m.AdminQuestionsPage()), 'questions', params)
  );
  defineRoute('/admin/customers', (params) =>
    adminRoute((p) => import('./pages/admin/customers.js').then((m) => m.AdminCustomersPage(p)), 'customers', params)
  );
  defineRoute('/admin/banners', (params) =>
    adminRoute(() => import('./pages/admin/banners.js').then((m) => m.AdminBannersPage()), 'banners', params)
  );
  defineRoute('/admin/discounts', (params) =>
    adminRoute(() => import('./pages/admin/discounts.js').then((m) => m.AdminDiscountsPage()), 'discounts', params)
  );
  defineRoute('/admin/notices', (params) =>
    adminRoute(() => import('./pages/admin/notices.js').then((m) => m.AdminNoticesPage()), 'notices', params)
  );
  defineRoute('/admin/about', (params) =>
    adminRoute(() => import('./pages/admin/about.js').then((m) => m.AdminAboutPage()), 'about', params)
  );
  defineRoute('/admin/contact', (params) =>
    adminRoute(() => import('./pages/admin/contact.js').then((m) => m.AdminContactPage()), 'contact', params)
  );
  defineRoute('/admin/footer', (params) =>
    adminRoute(() => import('./pages/admin/footer.js').then((m) => m.AdminFooterPage()), 'footer', params)
  );
  defineRoute('/admin/analytics', (params) =>
    adminRoute(() => import('./pages/admin/analytics.js').then((m) => m.AdminAnalyticsPage()), 'analytics', params)
  );
  defineRoute('/admin/branding', (params) =>
    adminRoute(() => import('./pages/admin/branding.js').then((m) => m.AdminBrandingPage()), 'branding', params)
  );
  defineRoute('/admin/notifications', (params) =>
    adminRoute(() => import('./pages/admin/notifications.js').then((m) => m.AdminNotificationsPage()), 'notifications', params)
  );
  defineRoute('/admin/integrations', (params) =>
    adminRoute(() => import('./pages/admin/integrations.js').then((m) => m.AdminIntegrationsPage()), 'integrations', params)
  );
  defineRoute('/admin/site-settings', (params) =>
    adminRoute(() => import('./pages/admin/site-settings.js').then((m) => m.AdminSiteSettings()), 'site-settings', params)
  );

  setNotFoundHandler((path) =>
    publicRoute(() => import('./pages/not-found.js').then((m) => m.NotFoundPage(path)))
  );

  startRouter(appEl);
}

boot();
