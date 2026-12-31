# AGENTS.md

Architectural invariants, security rules, and coding conventions for AI agents and human contributors working on this repository.

## 1. Tech Stack & Scope Boundaries

- **Frontend:** Vite 5 + Vanilla JavaScript (ES Modules) + Tailwind CSS 3 + DOMPurify + Quill (admin-only, lazy-loaded).
- **Backend / Database:** Supabase (PostgreSQL + RLS + RPCs + Auth + Storage + `pg_net`).
- **Hosting:** Static SPA on Vercel + lightweight Vercel Serverless Functions (`api/og.js`, `api/ai.js`, `api/courier.js`, `api/capi.js`).
- **Do NOT migrate to React/Svelte/Next.js** or introduce full-app SSR. Keep the bundle lightweight, dependency-minimal, and route-split via dynamic `import()`.
- **Do NOT introduce premature generic adapters** (e.g. generic DB/payment/courier interfaces before multiple real implementations exist). Keep external integrations concrete under `src/integrations/`.
- **Single-merchant-per-deployment** model for v1. Do not add multi-tenant complexity unless explicitly scoped.

## 2. Folder Map

```text
api/                        Vercel Serverless Functions (e.g. og.js for Facebook/WhatsApp previews)
docs/                       Architecture, setup, backup/recovery guides + archive/phases/
scripts/                    CLI setup wizard (setup.mjs) and SQL security audit (audit-sql-privileges.sql)
src/
  main.js                   Bootstrapping, unconfigured setup guard, lazy-loaded route table
  components/               Persistent shells (layout.js, admin-layout.js) and reusable UI widgets
  integrations/             Concrete external integrations (whatsapp.js, pixel.js, courier-csv.js)
  lib/                      Pure utilities (dom.js, safe-url.js, sanitize.js, bd-phone.js, datetime.js, error-service.js)
  pages/                    Storefront pages + admin/ pages
  services/                 Supabase data/RPC access, caching, router, auth, i18n, cart
  styles/                   Tailwind entrypoint, theme CSS variables, print invoice/packing slip styles
supabase/migrations/        Canonical sequential SQL migrations (NEVER edit applied migrations!)
tests/unit/                 Vitest unit & static SQL security tests
```

## 3. Non-Negotiable Security Invariants

1. **Migrations are append-only:** Never edit already-applied migrations (`001`–`036`). Always add a new timestamped forward migration.
2. **`SECURITY DEFINER` checklist:** Every `SECURITY DEFINER` SQL function MUST:
   - Specify `SET search_path = ''` and schema-qualify every table/function (`public.*`, `private.*`).
   - Run `REVOKE ALL ON FUNCTION ... FROM PUBLIC;` and grant `EXECUTE` only to the exact required role (`anon`, `authenticated`).
   - Keep internal/trigger helpers in the non-exposed `private` schema.
   - Enforce `public.is_admin()` inside every administrative RPC (never rely on frontend route guards).
3. **Never expose raw PII or secrets:**
   - Never return full street addresses, internal UUIDs, password hashes, or admin notes from public/anonymous tracking RPCs.
   - Never return Telegram bot tokens, Resend API keys, AI provider keys, Steadfast/Pathao credentials, or FB CAPI tokens to the browser; keep them write-only in `private.notification_secrets` and `private.integration_secrets`.
   - `server_*` RPCs (`server_get_integration_config`, `server_consume_ai_quota`, `server_verify_order_for_capi`) must ONLY be granted to `service_role` (never `PUBLIC`, `anon`, or `authenticated`).
   - Never put service-role keys or third-party API secrets in `VITE_*` env vars.
4. **Frontend XSS & CSV hygiene:**
   - Always use `escapeHtml()` for untrusted strings interpolated into HTML.
   - Always sanitize rich HTML through `sanitizeHtml()` (`src/lib/sanitize.js`).
   - Validate dynamic URLs (`safeHref`, `safeImageSrc`, `safeTelHref` in `src/lib/safe-url.js`).
   - Escape CSV cells with `escapeCsvCell()` (`src/integrations/courier-csv.js`) to prevent spreadsheet formula injection.
5. **Error boundaries:** Storefront customers must NEVER see raw `TypeError: Failed to fetch` or Postgres/PostgREST errors. Route user-facing errors through `userFriendlyError()` (`src/lib/error-service.js`) and log actionable diagnostics for admins.

## 4. Order, Inventory & Payment Invariants

- **Atomic stock reservation:** `place_order` atomically reserves `products.reserved_quantity` in one transaction with consistent row-lock ordering (`ORDER BY product_id`), aggregated duplicate product quantities, idempotency protection (`orders.idempotency_key`), and a configurable reservation window (`settings.order_reservation_hours`, default 24h).
- **Available stock formula:** `available = stock - reserved_quantity` (use `availableStock(product)` in UI).
- **Separate payment verification:** Manual advance payments (bKash/Nagad/Rocket TrxID) ALWAYS start as `pending_verification` and must never auto-verify. COD due is calculated strictly from `total_amount - (payment_status === 'verified' ? advance_amount : 0)`.
- **Guest-first checkout:** Customer accounts are optional and disabled by default (`settings.flags.enable_customer_accounts = false`). Never block guest checkout.

## 5. Frontend Lifecycle & Coding Conventions

- **Persistent layouts:** `Layout` (`src/components/layout.js`) and `AdminLayout` (`src/components/admin-layout.js`) stay mounted across navigations and swap only `<main>`.
- **Resource cleanup contract:** Any page or component that attaches `document`/`window` listeners, timers, `requestAnimationFrame` loops, or observers MUST expose cleanup via `root._unmount = () => { ... }` or `{ node, unmount }`.
- **Clean URLs:** Always author internal links with clean paths (`/products`, `/product/:slug`, `/admin/orders`). The router (`src/services/router.js`) automatically intercepts both `/...` and legacy `#/...` links.
- **Dates & timezones:** Use `toLocalDatetimeInput()` / `fromLocalDatetimeInput()` (`src/lib/datetime.js`) for `<input type="datetime-local">` so Bangladesh (UTC+06:00) and other non-UTC timezones never shift.
- **Quill safety:** When lazy-loading Quill, guard saves against submitting before Quill finishes initializing so existing HTML descriptions are never overwritten with `""`.

## 6. Verification Checklist Before Merging

1. `npm test` (Vitest unit + SQL migration security assertions) passes 100%.
2. `npm run build` succeeds cleanly with **0 `.map` files** in `dist/assets/`.
3. Any SQL change is checked against `scripts/audit-sql-privileges.sql` on both fresh and upgraded schemas.
