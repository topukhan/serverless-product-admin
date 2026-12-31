-- =====================================================================
-- Automated SQL Security & Privilege Audit (Single Combined Query)
-- Run against Postgres/Supabase after pushing migrations to verify all
-- Gate 1 & Gate 2 invariants hold simultaneously.
-- Expected result: 0 rows ("Success. No rows returned").
-- =====================================================================

-- 1. Any table in `public` without Row Level Security enabled
select 'RLS_DISABLED' as issue, tablename as object
  from pg_tables
 where schemaname = 'public'
   and rowsecurity = false

union all

-- 2. Any application function in `public` or `private` executable by PUBLIC
select 'PUBLIC_EXECUTE_GRANT' as issue,
       n.nspname || '.' || p.oid::regprocedure::text as object
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname in ('public', 'private')
   and has_function_privilege('public', p.oid, 'EXECUTE')
   and not exists (
     select 1 from pg_depend d
      where d.objid = p.oid and d.deptype = 'e'
   )

union all

-- 3. Any function in `private` executable by `anon` or `authenticated`
select 'PRIVATE_FUNC_EXPOSED' as issue,
       n.nspname || '.' || p.oid::regprocedure::text as object
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'private'
   and (
     has_function_privilege('anon', p.oid, 'EXECUTE')
     or has_function_privilege('authenticated', p.oid, 'EXECUTE')
   )

union all

-- 4. Any SECURITY DEFINER application function lacking an explicit SET search_path
select 'MUTABLE_SEARCH_PATH' as issue,
       n.nspname || '.' || p.oid::regprocedure::text as object
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname in ('public', 'private')
   and p.prosecdef = true
   and not exists (
     select 1 from pg_depend d
      where d.objid = p.oid and d.deptype = 'e'
   )
   and (p.proconfig is null or not exists (
     select 1 from unnest(p.proconfig) cfg where cfg like 'search_path=%'
   ))

union all

-- 5. Any legacy dangerous PII/internal RPC still present in `public`
select 'DANGEROUS_LEGACY_RPC' as issue, p.oid::regprocedure::text as object
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname in (
     'get_order_view', 'find_order_lookup',
     '_record_discount_redemption', '_resolve_discount_code',
     '_resolve_customer_token', 'send_telegram', 'send_email', 'notify_admins'
   )

union all

-- 6. Any admin-only RPC executable by `anon`
select 'ADMIN_RPC_EXPOSED_TO_ANON' as issue, p.oid::regprocedure::text as object
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and has_function_privilege('anon', p.oid, 'EXECUTE')
   and p.proname in (
     'admin_create_customer', 'admin_mark_order_messages_read',
     'admin_reset_customer_password', 'admin_send_order_message',
     'analytics_friction', 'analytics_funnel', 'analytics_overview', 'analytics_purge',
     'claim_first_admin', 'create_admin_order', 'get_admin_unread_message_count',
     'get_dashboard_stats', 'get_notification_settings', 'get_order_messages_for_admin',
     'get_pending_order_count', 'get_system_health', 'list_customers', 'search_customers',
     'send_test_email', 'send_test_notification', 'send_test_telegram',
     'update_admin_note', 'update_notification_settings', 'update_order_charges',
     'update_order_pending', 'update_order_status', 'update_order_tracking_id',
     'verify_order_payment', 'get_customer_risk_summary', 'get_integration_settings',
     'update_integration_settings', 'record_courier_booking', 'get_ai_sales_context'
   )

union all

-- 7. Any service_role-only server_* RPC executable by anon or authenticated
select 'SERVER_RPC_EXPOSED' as issue, p.oid::regprocedure::text as object
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname like 'server_%'
   and (
     has_function_privilege('anon', p.oid, 'EXECUTE')
     or has_function_privilege('authenticated', p.oid, 'EXECUTE')
   )

union all

-- 8. Any storage bucket allowing SVG or lacking file_size_limit / MIME allowlist
select 'UNHARDENED_STORAGE_BUCKET' as issue, id as object
  from storage.buckets
 where id in ('products', 'branding', 'banners')
   and (
     file_size_limit is null
     or allowed_mime_types is null
     or 'image/svg+xml' = any(allowed_mime_types)
   );
