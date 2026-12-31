# Setup Guide (Supabase + Vercel)

This guide walks through setting up a brand-new store or safely upgrading an existing installation.

---

## Option A: Fresh Installation (New Merchant)

### Step 1: Create a Supabase Project
1. Sign in at [supabase.com/dashboard](https://supabase.com/dashboard) and click **New Project**.
2. Pick the closest region (for Bangladesh, **Singapore `ap-southeast-1`** gives the lowest latency).
3. Wait ~2 minutes for provisioning, then open **Project Settings → API** and copy:
   - **Project URL** (`https://<ref>.supabase.co`)
   - **anon public key**

### Step 2: Run the Setup Wizard Locally

```bash
git clone https://github.com/topukhan/serverless-product-admin.git
cd serverless-product-admin
npm install
npm run setup
```

`npm run setup` will:
1. Create your `.env` file with `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.
2. Link your Supabase project and push all migrations (`001` through `034`) if the Supabase CLI is installed.
3. Generate a **one-time first-admin claim secret** SQL snippet to run once in Supabase SQL Editor.

### Step 3: Claim Your First Admin Account
1. Start the app (`npm run dev`) or open your deployed Vercel URL.
2. Navigate to `/admin/setup`.
3. Create your store owner account (or sign in) and paste the **one-time setup secret**.
4. Once claimed, `/admin/setup` permanently closes and you are redirected straight to the Admin Dashboard.

### Step 4: Configure Your Store
Inside the Admin Panel:
1. **Branding & Themes:** Set your store name, upload your logo/favicon, and pick a color theme.
2. **Site Settings:** Configure Inside/Outside Dhaka delivery charges, default language (`English` or `বাংলা`), WhatsApp top bar, optional bKash/Nagad/Rocket numbers, and optional Facebook Pixel ID.
3. **Products:** Add your products, mark top items as **Featured**, and share `/product/<slug>` links on Facebook or WhatsApp!
4. **Notifications:** Add your Telegram bot token + chat ID (or Resend API key) to receive instant phone alerts on new orders.

---

## Option B: Upgrading an Existing Installation (Migrations 001–029 Already Applied)

All security, data-integrity, and MVP upgrades live in **incremental canonical migrations `030`–`034`**. Never edit migrations `001`–`029`.

1. **Take a manual database backup first** (see [`docs/backup-and-recovery.md`](./backup-and-recovery.md)).
2. Push migrations `030`–`034`:
   ```bash
   npx supabase link --project-ref <your-project-ref>
   npx supabase db push
   ```
   *(Or apply `supabase/migrations/20260601000030_*.sql` through `20260601000034_*.sql` in order via the Supabase SQL Editor.)*
3. Run the automated security verification query in Supabase SQL Editor:
   - Open [`scripts/audit-sql-privileges.sql`](../scripts/audit-sql-privileges.sql) and run it.
   - Confirm that zero unexpected `PUBLIC` or `anon` grants appear.
4. Deploy the updated frontend to Vercel.
5. Check **Admin → Notifications** and re-verify your Telegram/Resend test alerts (existing credentials are migrated automatically to `private.notification_secrets`).

---

## Preview vs. Production Environment Separation

If you use Vercel Preview Deployments on pull requests:
- Create a second Supabase project for **Staging / Preview**.
- In Vercel (**Project Settings → Environment Variables**), assign production `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` **only** to **Production**, and assign staging keys to **Preview** and **Development**.
- This ensures testing checkout or migrations in a preview branch never modifies live customer orders or stock.
