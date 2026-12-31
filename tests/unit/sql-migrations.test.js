import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const MIGRATIONS_DIR = path.resolve(process.cwd(), 'supabase/migrations');

function readMigration(name) {
  return fs.readFileSync(path.join(MIGRATIONS_DIR, name), 'utf8');
}

describe('Gate 1 & Gate 2 SQL Migrations Static Security Contract', () => {
  const m30 = readMigration('20260601000030_security_lockdown.sql');
  const m31 = readMigration('20260601000031_secure_order_tracking_and_notifications.sql');
  const m32 = readMigration('20260601000032_order_payment_inventory_integrity.sql');
  const m33 = readMigration('20260601000033_analytics_hardening_and_indexes.sql');

  it('revokes PUBLIC execute globally and isolates private schema', () => {
    expect(m30).toMatch(/create schema if not exists private/i);
    expect(m30).toMatch(/revoke all on schema private from public, anon, authenticated/i);
    expect(m30).toMatch(/revoke execute on function %s from public/i);
  });

  it('drops dangerous legacy unauthenticated PII and internal RPCs', () => {
    expect(m30).toMatch(/drop function if exists public\._record_discount_redemption/i);
    expect(m30).toMatch(/drop function if exists public\._resolve_discount_code/i);
    expect(m31).toMatch(/drop function if exists public\.get_order_view\(text\)/i);
    expect(m31).toMatch(/drop function if exists public\.find_order_lookup\(text\)/i);
    expect(m31).toMatch(/drop function if exists public\.send_telegram\(text\)/i);
    expect(m31).toMatch(/drop function if exists public\.send_email\(text, text\)/i);
    expect(m31).toMatch(/drop function if exists public\.notify_admins\(text, text\)/i);
  });

  it('fixes login_customer lockout rollback by returning JSON instead of RAISE EXCEPTION', () => {
    const loginBlock = m30.slice(m30.indexOf('function public.login_customer'), m30.indexOf('function public.logout_customer'));
    expect(loginBlock).toContain("return jsonb_build_object('ok', false, 'error', 'invalid_credentials')");
    expect(loginBlock).not.toMatch(/raise exception 'invalid_credentials'/i);
  });

  it('hardens storage buckets without SVG and requires moderated review/question RPCs', () => {
    expect(m30).toMatch(/file_size_limit\s*=\s*5242880/i);
    expect(m30).not.toContain('image/svg+xml');
    expect(m30).toMatch(/revoke insert on public\.reviews, public\.questions from anon/i);
    expect(m30).toMatch(/function public\.submit_review/i);
    expect(m30).toMatch(/function public\.submit_question/i);
  });

  it('implements atomic reservation, idempotency, manual payment verification, and customer_id restoration', () => {
    expect(m32).toMatch(/create table if not exists public\.inventory_movements/i);
    expect(m32).toMatch(/add column if not exists reserved_quantity/i);
    expect(m32).toMatch(/add column if not exists idempotency_key/i);
    expect(m32).toMatch(/function public\.verify_order_payment/i);
    expect(m32).toMatch(/private\.release_expired_reservations/i);
    // Verify create_admin_order & update_order_pending both restore customer_id!
    const createAdmin = m32.slice(m32.indexOf('function public.create_admin_order'), m32.indexOf('function public.update_order_pending'));
    expect(createAdmin).toContain("payload->>'customer_id'");
    expect(createAdmin).toContain('customer_id,');
  });

  it('protects analytics RPCs against 22P02 invalid numeric casts', () => {
    expect(m33).toMatch(/function private\.safe_numeric/i);
    expect(m33).toContain("private.safe_numeric(meta->>'duration_ms')");
    expect(m33).toContain("private.safe_numeric(meta->>'results')");
  });

  it('contains no invalid pg_catalog SQL keyword prefixes or LEFT JOIN FOR UPDATE clauses', () => {
    const m34 = readMigration('20260601000034_merchant_mvp_features.sql');
    for (const sql of [m30, m31, m32, m33, m34]) {
      expect(sql).not.toMatch(/pg_catalog\.(nullif|greatest|least|coalesce|substring|position|trim|extract)\s*\(/i);
      expect(sql).not.toMatch(/left\s+join\s+public\.products\s+p[\s\S]{0,120}for\s+update\s+of\s+p/i);
    }
  });
});
