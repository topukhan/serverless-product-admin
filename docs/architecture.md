# Architecture Overview

## High-Level Topology

```text
Customer Browser / Merchant Browser
  │
  ▼
Vercel Edge & Static Hosting (dist/ SPA + vercel.json rewrites)
  ├── Regular Browsers ──► index.html (Vanilla JS + Vite lazy-loaded routes)
  ├── Social Crawlers (/product/:slug) ──► /api/og.js (OpenGraph HTML metadata)
  │
  ▼
Supabase (PostgreSQL + PostgREST + Auth + Storage + pg_net)
  ├── public schema  (RLS-protected tables & hardened RPCs)
  ├── private schema (non-exposed internal helpers, rate-limit buckets, secrets, setup state)
  └── notification_outbox ──► Telegram Bot API / Resend Email API
```

## Frontend Architecture

- **Persistent Layouts:** `src/components/layout.js` (public storefront) and `src/components/admin-layout.js` (merchant admin) mount once and swap only `<main>`, eliminating chrome flicker and leaked global listeners.
- **Lazy Route Code-Splitting:** `src/main.js` dynamically imports every storefront and admin page on demand. Admin pages and Quill rich-text editor assets never download for storefront shoppers.
- **Clean History-API Router:** `src/services/router.js` supports clean paths (`/products`, `/product/blue-tshirt`, `/admin/orders`) while transparently migrating and intercepting legacy `#/...` links. Each route receives an `AbortSignal` and runs explicit `_unmount()` cleanup on navigation.
- **Resilience & Caching:**
  - `src/services/products.js` uses a 60s in-memory SWR cache plus `sessionStorage` offline fallback so temporary outages still show previously loaded products alongside a WhatsApp order CTA.
  - `src/lib/error-service.js` maps technical errors into calm bilingual customer copy while logging structured diagnostics for the Admin Dashboard.

## Database Security Boundaries

1. **`private` Schema Isolation:** All internal helper functions, rate-limit counters (`private.rate_limit_buckets`), notification credentials (`private.notification_secrets`), and first-run setup hashes (`private.setup_state`) live in `private`, which is not exposed by PostgREST.
2. **Explicit `EXECUTE` Grants:** Migration `030` revokes `EXECUTE` from `PUBLIC` on all `public` functions and grants only the minimum required role (`anon` or `authenticated`). Every administrative RPC explicitly verifies `public.is_admin()`.
3. **Order Privacy Boundary:**
   - `track_order_by_token(p_token)` verifies the SHA-256 hash of a 256-bit tracking token and returns a minimal tracking projection (status, items, totals, masked phone — never full home address or internal UUID).
   - `lookup_order_status(p_order_number, p_phone)` requires both order/tracking ID and matching normalized customer phone.

## Order, Inventory & Payment State Machine

### Order Lifecycle & Stock Movements

| Transition | Stock (`stock` / `reserved_quantity`) | Inventory Movement |
| :--- | :--- | :--- |
| `place_order` → `pending` | `reserved_quantity += qty` (atomic, sorted locks, idempotent) | `reservation` |
| `pending` → `expired` (after `order_reservation_hours`, default 24h) | `reserved_quantity -= qty` (lazy on-demand release) | `release` |
| `pending` → `approved` | `reserved_quantity -= qty`, `stock -= qty`, `sold_count += qty` | `sale` |
| `pending` → `cancelled` | `reserved_quantity -= qty` | `release` |
| `approved` → `cancelled` | `stock += qty`, `sold_count -= qty` | `release` |
| `approved` → `shipped` → `delivered` | Physical stock already deducted at approval | — |
| `shipped`/`delivered` → `returned` | Restores `stock += qty` only when `p_restock = true` | `return` |

### Payment Verification Lifecycle (Decoupled)

- Cash on Delivery orders default to `payment_method = 'cod'`, `payment_status = 'unpaid'`.
- Manual advance payments (`bKash` / `Nagad` / `Rocket`) default to `payment_method = 'manual_advance'`, `payment_status = 'pending_verification'`.
- Duplicate TrxIDs are rejected via a unique partial index (`idx_orders_unique_trx_id`).
- Merchants manually verify (`verified`), reject (`rejected`), or mark refunded (`refunded`) via `verify_order_payment()`.
- Courier CSV exports and packing slips subtract `advance_amount` from COD due **only when `payment_status = 'verified'`**.
