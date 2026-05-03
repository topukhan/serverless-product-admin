import './styles/main.css';

import { loadBranding } from './services/branding.js';
import { initWishlist } from './services/wishlist.js';
import { initAnalytics } from './services/analytics.js';
import { defineRoute, startRouter, setNotFoundHandler } from './services/router.js';
import { requireAdmin } from './services/admin-guard.js';
import { installRouteLoader } from './components/route-loader.js';

import { Layout } from './components/layout.js';
import { AdminLayout } from './components/admin-layout.js';

import { HomePage } from './pages/home.js';
import { ProductsPage } from './pages/products.js';
import { ProductDetailPage } from './pages/product-detail.js';
import { CartPage } from './pages/cart.js';
import { CheckoutPage } from './pages/checkout.js';
import { OrderViewPage } from './pages/order-view.js';
import { TrackOrderPage } from './pages/track-order.js';
import { NotFoundPage } from './pages/not-found.js';
import { RegisterPage } from './pages/register.js';
import { LoginPage } from './pages/login.js';
import { ForgotPasswordPage } from './pages/forgot-password.js';
import { AccountPage } from './pages/account.js';
import { AccountOrdersPage } from './pages/account-orders.js';
import { AccountOrderPage } from './pages/account-order.js';
import { AccountWishlistPage } from './pages/account-wishlist.js';
import { AboutPage } from './pages/about.js';
import { ContactPage } from './pages/contact.js';

import { AdminLoginPage } from './pages/admin/login.js';
import { AdminDashboard } from './pages/admin/dashboard.js';
import { AdminProductsList } from './pages/admin/products-list.js';
import { AdminProductEdit } from './pages/admin/product-edit.js';
import { AdminProductShow } from './pages/admin/product-show.js';
import { AdminCategoriesPage } from './pages/admin/categories.js';
import { AdminReviewsPage } from './pages/admin/reviews.js';
import { AdminQuestionsPage } from './pages/admin/questions.js';
import { AdminSiteSettings } from './pages/admin/site-settings.js';
import { AdminAnalyticsPage } from './pages/admin/analytics.js';
import { AdminBrandingPage } from './pages/admin/branding.js';
import { AdminOrdersListPage } from './pages/admin/orders-list.js';
import { AdminOrderDetailPage } from './pages/admin/order-detail.js';
import { AdminOrderCreatePage, AdminOrderEditPage } from './pages/admin/order-create.js';
import { AdminNotificationsPage } from './pages/admin/notifications.js';
import { AdminBannersPage } from './pages/admin/banners.js';
import { AdminComingSoon } from './pages/admin/coming-soon.js';
import { AdminCustomersPage } from './pages/admin/customers.js';
import { AdminDiscountsPage } from './pages/admin/discounts.js';
import { AdminNoticesPage } from './pages/admin/notices.js';
import { AdminAboutPage } from './pages/admin/about.js';
import { AdminContactPage } from './pages/admin/contact.js';
import { AdminFooterPage } from './pages/admin/footer.js';

async function boot() {
  await loadBranding();
  installRouteLoader();
  initWishlist();
  // Don't track admin sessions — admins are not customers.
  if (!(location.hash || '').startsWith('#/admin')) initAnalytics();

  /* Public routes */
  defineRoute('/',                       async ()       => Layout(await HomePage()));
  defineRoute('/products',               async (params) => Layout(await ProductsPage(params)));
  defineRoute('/product/:id',            async (params) => Layout(await ProductDetailPage(params)));
  defineRoute('/cart',                   async ()       => Layout(await CartPage()));
  defineRoute('/checkout',               async ()       => Layout(await CheckoutPage()));
  defineRoute('/track-order',            async (params) => Layout(await TrackOrderPage(params)));
  defineRoute('/order/:orderNumber',     async (params) => Layout(await OrderViewPage(params)));

  /* Customer auth + account */
  defineRoute('/register',               async ()       => Layout(await RegisterPage()));
  defineRoute('/login',                  async ()       => Layout(await LoginPage()));
  defineRoute('/forgot-password',        async ()       => Layout(ForgotPasswordPage()));
  defineRoute('/account',                async ()       => Layout(await AccountPage()));
  defineRoute('/account/orders',         async (params) => Layout(await AccountOrdersPage(params)));
  defineRoute('/account/orders/:orderNumber',
              async (params) => Layout(await AccountOrderPage(params)));
  defineRoute('/account/wishlist',       async ()       => Layout(await AccountWishlistPage()));

  /* Static pages */
  defineRoute('/about',   async () => Layout(await AboutPage()));
  defineRoute('/contact', async () => Layout(await ContactPage()));

  /* Admin routes */
  defineRoute('/admin/login',       async () => AdminLoginPage());

  defineRoute('/admin', async () =>
    requireAdmin(async () => AdminLayout(await AdminDashboard(), { active: 'dashboard' }))
  );

  // Order matters: define '/new' before ':id' so the literal wins.
  defineRoute('/admin/products',     async () =>
    requireAdmin(async () => AdminLayout(await AdminProductsList(), { active: 'products' }))
  );
  defineRoute('/admin/products/new', async () =>
    requireAdmin(async () => AdminLayout(await AdminProductEdit(), { active: 'products' }))
  );
  defineRoute('/admin/products/:id/view', async (params) =>
    requireAdmin(async () => AdminLayout(await AdminProductShow(params), { active: 'products' }))
  );
  defineRoute('/admin/products/:id', async (params) =>
    requireAdmin(async () => AdminLayout(await AdminProductEdit(params), { active: 'products' }))
  );

  defineRoute('/admin/site-settings', async () =>
    requireAdmin(async () => AdminLayout(await AdminSiteSettings(), { active: 'site-settings' }))
  );

  defineRoute('/admin/analytics', async () =>
    requireAdmin(async () => AdminLayout(await AdminAnalyticsPage(), { active: 'analytics' }))
  );

  defineRoute('/admin/categories', async () =>
    requireAdmin(async () => AdminLayout(await AdminCategoriesPage(), { active: 'categories' }))
  );
  defineRoute('/admin/reviews', async () =>
    requireAdmin(async () => AdminLayout(await AdminReviewsPage(), { active: 'reviews' }))
  );
  defineRoute('/admin/questions', async () =>
    requireAdmin(async () => AdminLayout(await AdminQuestionsPage(), { active: 'questions' }))
  );
  defineRoute('/admin/branding', async () =>
    requireAdmin(async () => AdminLayout(await AdminBrandingPage(), { active: 'branding' }))
  );

  defineRoute('/admin/orders', async (params) =>
    requireAdmin(async () => AdminLayout(await AdminOrdersListPage(params), { active: 'orders' }))
  );
  defineRoute('/admin/orders/new', async () =>
    requireAdmin(async () => AdminLayout(await AdminOrderCreatePage(), { active: 'orders' }))
  );
  defineRoute('/admin/orders/:id/edit', async (params) =>
    requireAdmin(async () => AdminLayout(await AdminOrderEditPage(params), { active: 'orders' }))
  );
  defineRoute('/admin/orders/:id', async (params) =>
    requireAdmin(async () => AdminLayout(await AdminOrderDetailPage(params), { active: 'orders' }))
  );

  defineRoute('/admin/notifications', async () =>
    requireAdmin(async () => AdminLayout(await AdminNotificationsPage(), { active: 'notifications' }))
  );

  defineRoute('/admin/banners', async () =>
    requireAdmin(async () => AdminLayout(await AdminBannersPage(), { active: 'banners' }))
  );

  defineRoute('/admin/customers', async (params) =>
    requireAdmin(async () => AdminLayout(await AdminCustomersPage(params), { active: 'customers' }))
  );

  defineRoute('/admin/discounts', async () =>
    requireAdmin(async () => AdminLayout(await AdminDiscountsPage(), { active: 'discounts' }))
  );

  defineRoute('/admin/notices', async () =>
    requireAdmin(async () => AdminLayout(await AdminNoticesPage(), { active: 'notices' }))
  );

  defineRoute('/admin/about', async () =>
    requireAdmin(async () => AdminLayout(await AdminAboutPage(), { active: 'about' }))
  );
  defineRoute('/admin/contact', async () =>
    requireAdmin(async () => AdminLayout(await AdminContactPage(), { active: 'contact' }))
  );
  defineRoute('/admin/footer', async () =>
    requireAdmin(async () => AdminLayout(await AdminFooterPage(), { active: 'footer' }))
  );

  // Friendly 404 wrapped in the public Layout so it gets the header + footer.
  // Admin paths starting with /admin/ also flow through here if no admin route
  // matched — that's fine, the public layout still renders.
  setNotFoundHandler(async (path) => Layout(NotFoundPage(path)));

  startRouter(document.getElementById('app'));
}

boot();
