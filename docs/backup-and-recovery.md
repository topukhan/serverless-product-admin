# Backup & Recovery Guide

> A backup that has never been restored is an unverified recovery plan.

## 1. What Supabase Plans Include

| Plan | Automatic Daily DB Backups | Point-in-Time Recovery (PITR) | Storage Object Backups |
| :--- | :--- | :--- | :--- |
| **Free** | **No** (manual exports required) | No | No |
| **Pro** | Yes (7-day retention) | Optional add-on | Separate from DB backups |
| **Team / Enterprise** | Yes (14–30 days) | Optional add-on | Separate from DB backups |

**Important:** PostgreSQL database backups and **Supabase Storage** files (product images, banners, logos) are separate systems. Restoring a PostgreSQL dump restores your products, orders, and settings, **not** deleted image files in Storage buckets.

## 2. Recovery Objectives (Target)

- **Small Merchant (Free Tier + weekly manual export):** RPO up to 7 days, RTO ~30–60 minutes.
- **Production Merchant (Supabase Pro daily backups):** RPO up to 24 hours (or minutes with PITR), RTO ~15–30 minutes.

## 3. Taking a Manual Database Backup (PostgreSQL)

Use the Supabase CLI or `pg_dump` with your database connection string (**Supabase Dashboard → Project Settings → Database → Connection string (Direct / Session pooler)**):

```bash
# Export schema + data into a compressed custom-format dump
pg_dump "$SUPABASE_DB_URL" \
  --format=custom \
  --no-owner \
  --no-privileges \
  --schema=public \
  --schema=private \
  --file="backup-$(date +%Y-%m-%d).dump"
```

Store backup files **outside** Supabase (e.g. encrypted Google Drive, S3, or an offline disk). Never commit database dumps to Git.

## 4. Backing Up Storage Images

Product thumbnails, gallery photos, banners, and branding assets live in Supabase Storage buckets (`products`, `banners`, `branding`).

- Keep an original local folder of product photos, **or** periodically mirror public bucket assets using a download script / S3-compatible sync tool via Supabase Storage S3 credentials.

## 5. Restore Procedure & Verification Drill

Before relying on backups in an emergency, test restoring into a **staging** Supabase project:

```bash
pg_restore \
  --dbname="$STAGING_SUPABASE_DB_URL" \
  --clean \
  --if-exists \
  --no-owner \
  --no-privileges \
  backup-YYYY-MM-DD.dump
```

After restoring:
1. Verify row counts in `public.products`, `public.orders`, and `public.order_items`.
2. Run [`scripts/audit-sql-privileges.sql`](../scripts/audit-sql-privileges.sql) to confirm `private` schema and RPC permissions are intact.
3. Confirm an admin can sign in and view recent orders.
4. For production incidents, prefer **forward-fix migrations** over destructive rollbacks whenever possible.

## 6. Handling Supabase Free Tier Auto-Pause

If a Free Tier project pauses after ~7 days of inactivity:
1. Storefront visitors will see a friendly offline message (plus cached products if loaded previously and a direct WhatsApp contact button) — never a raw `Failed to fetch` error.
2. Open [supabase.com/dashboard](https://supabase.com/dashboard), select your paused project, and click **Restore project** (takes ~2 minutes).
3. For real business stores taking daily orders, upgrade to **Supabase Pro** so the database never pauses.
