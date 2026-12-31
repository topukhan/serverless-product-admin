# Security Policy

## Reporting a Vulnerability

This project handles customer Personally Identifiable Information (PII) including names, phone numbers, delivery addresses, and order records.

**Please do not report security vulnerabilities through public GitHub issues.**

Instead, please report them privately via GitHub Security Advisories (`Security → Advisories → Report a vulnerability`) or by contacting the repository maintainer directly. Include:

- A clear description of the issue and potential impact
- Steps to reproduce (SQL query, HTTP request, or UI steps)
- Affected files, migrations, or RPCs

We aim to acknowledge reports within 48 hours and release a fix promptly.

## Security Architecture Highlights

- **PostgreSQL RLS & RPC Privilege Discipline**: Every `SECURITY DEFINER` function fixes `SET search_path = ''`, qualifies all schema references, revokes `PUBLIC` execute privileges, and enforces explicit `anon` / `authenticated` / `public.is_admin()` checks. Internal helpers live in the non-exposed `private` schema.
- **No Unauthenticated Order PII**: Public order lookups require either a high-entropy tracking token (`track_order_by_token`) or matching order number + phone (`lookup_order_status`), returning only a minimal privacy-safe projection (no full street address, internal UUID, or admin notes).
- **Write-Only Notification Secrets**: Telegram bot tokens and Resend API keys are stored in `private.notification_secrets` and never returned to the browser.
- **XSS & URL Hardening**: All rich-text HTML is sanitized through DOMPurify (`src/lib/sanitize.js`), dynamic DOM text is escaped (`escapeHtml`), and user-supplied links/images are protocol-validated (`src/lib/safe-url.js`).
- **One-Time Admin Claim**: First-run administrator claiming requires a cryptographically random, single-use hashed secret (`private.setup_state`) and closes permanently once claimed.
- **Zero Production Source Maps & No Client Secrets**: Production Vite builds set `sourcemap: false`, and only `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` are exposed to the browser bundle.

## Auditing Database Privileges

After applying migrations to any Supabase environment, run [`scripts/audit-sql-privileges.sql`](./scripts/audit-sql-privileges.sql) in the SQL Editor to verify that zero `PUBLIC` or unintended `anon` execute grants exist on administrative or internal functions.
