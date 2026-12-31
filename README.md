# Serverless Product Admin — Lightweight E-Commerce Storefront & Merchant Admin

An open-source, fast, compact, and production-hardened online storefront and merchant administration panel built with **Vanilla JavaScript, Vite, Tailwind CSS, PostgreSQL, and Supabase** — designed for small merchants and Facebook-commerce sellers who want to launch a reliable store quickly without heavy framework overhead or monthly platform lock-in.

> **Note on architecture:** This project is a static Vite SPA deployed on Vercel (with one tiny serverless function for social-link OpenGraph previews) backed directly by **Supabase** (PostgreSQL + RLS + RPCs + Auth + Storage). It does **not** require AWS or a custom Node/Laravel backend server.

---

## Key Features (v1 Production Release)

### Storefront (Guest-First & Mobile-First)
- **Fast Guest Checkout** — Zero forced registration. Customers browse, pick Inside/Outside Dhaka delivery zones, and confirm orders in seconds.
- **Single-Product Quick Order Funnel** — 1-click **Order Now** drawer right on any product page for high-converting Facebook ad campaigns.
- **Manual Advance Payment (bKash / Nagad / Rocket)** — Optional advance/delivery-charge collection with TrxID submission (always held as *Pending Verification* until manually approved by the merchant).
- **WhatsApp Direct CTA** — One-tap prefilled WhatsApp product inquiry/order button and graceful outage fallback.
- **Bangla (`বাংলা`) & English Localization** — Instant `বাং / EN` switcher in the header + configurable default storefront language.
- **Clean Shareable URLs & Social Previews** — `/product/:slug` links with server-rendered OpenGraph metadata (`api/og.js`) so Facebook, WhatsApp, and Messenger display rich product images, titles, and ৳ prices.
- **Privacy-Safe Order Tracking** — High-entropy tracking links + Order # & phone lookup showing status progress without exposing full home addresses.
- **Printable Customer Invoices** — Clean `@media print` invoice view on order confirmation/tracking pages.
- **Optional Facebook Pixel & Server-Side CAPI** — Add your Meta Pixel ID in Site Settings and optional Conversions API token in **Integrations & AI** for deduplicated browser + server `Purchase` tracking (`/api/capi`).
- **Product Variants (Size / Color / Option)** — Optional per-variant SKU, price/discount override, image, stock, and atomic reservations while keeping simple products zero-friction.

### Merchant Admin Panel
- **Atomic Inventory Reservation** — Checkout atomically reserves stock (`stock - reserved_quantity`) with a configurable expiry window (default **24 hours**) so concurrent buyers cannot oversell the last item.
- **Full Order Lifecycle & Payment Verification** — Pending → Approved → Shipped → Delivered / Cancelled / Returned (with optional restock control), payment TrxID verification, and printable packing slips.
- **Direct Courier API Dispatch (Steadfast & Pathao)** — Book parcels in 1 click from Admin Order Detail (`/api/courier`), auto-save consignment/tracking IDs, and check live courier delivery status — alongside bulk CSV export.
- **Built-In AI Assistant (`/api/ai`)** — Server-proxied Google Gemini (default), OpenAI, and OpenRouter support for Bangla/English product descriptions, Facebook captions, polite WhatsApp/Messenger reply drafts, and zero-PII plain-language sales summaries with daily usage quotas.
- **Repeat-Cancel Risk Indicator** — Deterministic order-history badges (`Trusted`, `Caution`, `High Risk`) on Admin Orders to spot repeat-cancel/return phone numbers before dispatch.
- **Courier Bulk CSV Export** — One-click preview and export formatted for **Steadfast**, **Pathao**, and **Generic CSV** (with formula-injection protection and accurate verified-advance COD calculation).
- **Catalog, Banners, Promo Codes & Notices** — Rich-text product descriptions (Quill), featured/draft controls, categories, moderated customer reviews & Q&A, homepage banner carousel, promo codes, and sitewide announcements.
- **System Health & Diagnostics** — Built-in admin dashboard card showing DB connectivity/latency, notification delivery log, pending moderation queues, and browser error diagnostics.
- **Instant Telegram & Email Alerts** — Push order/review/question alerts with write-only secret storage (`private.notification_secrets`) and outbox delivery tracking.
- **Themes & Branding** — Customizable Light & Dark palettes, logo/favicon uploads, and 4 storefront product-card layouts.

---

## Quick Start

### Prerequisites
- Node.js 18+
- A [Supabase](https://supabase.com) account (see **Hosting & Reliability** below)
- Optional: [Supabase CLI](https://supabase.com/docs/guides/cli) for automated migration pushes

### 1. Clone & Install

```bash
git clone https://github.com/topukhan/serverless-product-admin.git
cd serverless-product-admin
npm install
```

### 2. Guided Setup

Run the interactive setup wizard to configure `.env`, link your Supabase project, push database migrations, and prepare your one-time first-admin claim secret:

```bash
npm run setup
```

Then start the local development server:

```bash
npm run dev
```

Visit `http://localhost:5173/admin/setup` to claim your store's first administrator account using the one-time setup secret.

For full step-by-step instructions (including upgrading an existing deployment), see **[`docs/setup-supabase.md`](./docs/setup-supabase.md)**.

---

## Hosting & Reliability (Important: Supabase Free vs. Paid)

| Profile | Best For | Auto-Pause | Backups | Recommendation |
| :--- | :--- | :--- | :--- | :--- |
| **Supabase Free** | Demos, testing, initial setup | Pauses after ~7 days of inactivity | Manual exports only | Supported with warnings |
| **Supabase Pro** | Live daily sales & real customers | Never pauses | Automatic daily backups | **Recommended for production** |

> [!WARNING]
> **Do not rely on Supabase Free Tier for uninterrupted live commerce without understanding its limits.** If a Free Tier project pauses after inactivity, the storefront displays a friendly offline message with a cached catalog fallback and WhatsApp ordering button until you click **Restore project** in the Supabase Dashboard.

See **[`docs/backup-and-recovery.md`](./docs/backup-and-recovery.md)** for manual database dumps, storage backup steps, and recovery procedures.

---

## Deploy to Vercel

1. Push your fork to GitHub and import the repository in [Vercel](https://vercel.com/new).
2. Add these Environment Variables in Vercel (**Project Settings → Environment Variables**):
   - `VITE_SUPABASE_URL` — your Supabase project URL (`https://<ref>.supabase.co`)
   - `VITE_SUPABASE_ANON_KEY` — your Supabase anon public key
   - `SITE_URL` *(optional)* — your canonical domain (e.g. `https://mystore.com`) for OpenGraph URLs
   - `SUPABASE_SERVICE_ROLE_KEY` *(optional, server-only — NEVER prefix with `VITE_`)* — enables Vercel serverless functions (`/api/ai`, `/api/courier`, `/api/capi`) to read write-only keys saved in **Admin → Integrations & AI** (alternatively set provider env vars like `GEMINI_API_KEY` directly in Vercel).
3. Deploy! `vercel.json` automatically handles clean SPA routes and routes social crawlers on `/product/:slug` to `/api/og`.
4. **Separate Preview & Production:** Configure Vercel Preview deployments to point to a staging Supabase project so preview builds never touch production orders or inventory.

---

## Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Start Vite local development server |
| `npm run setup` | Interactive setup wizard (`.env`, Supabase link, migrations, admin claim) |
| `npm test` | Run Vitest unit and SQL migration security tests |
| `npm run build` | Build production bundle into `dist/` (source maps disabled) |
| `npm run preview` | Preview production build locally |

---

## Documentation

- [`AGENTS.md`](./AGENTS.md) — Architectural invariants, security rules, and AI/developer guidelines
- [`SECURITY.md`](./SECURITY.md) — Security model and vulnerability disclosure policy
- [`docs/architecture.md`](./docs/architecture.md) — System architecture, state machines, and data boundaries
- [`docs/setup-supabase.md`](./docs/setup-supabase.md) — Non-technical merchant setup & existing-install upgrade guide
- [`docs/backup-and-recovery.md`](./docs/backup-and-recovery.md) — Backup strategy, storage notes, and recovery drills

---

## License

Released under the [MIT License](./LICENSE).
