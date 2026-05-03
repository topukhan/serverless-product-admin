-- =====================================================================
-- 26 / Allow customers to update their email from the account page.
--   Extends update_customer_profile to accept an optional `email` field.
--   Empty string clears the email (allowed only if a phone is on file —
--   the customer_identifier_required check enforces that). Lowercased
--   and uniqueness-checked against other accounts.
-- =====================================================================

create or replace function public.update_customer_profile(p_token uuid, payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id    uuid := public._resolve_customer_token(p_token);
  v_full  text := nullif(trim(coalesce(payload->>'full_name','')), '');
  v_phone text := public._normalise_phone(payload->>'phone');
  v_addr  text := nullif(trim(coalesce(payload->>'address','')), '');
  v_zone  text := nullif(lower(coalesce(payload->>'delivery_zone','')), '');
  v_has_email boolean := payload ? 'email';
  v_email text := nullif(lower(trim(coalesce(payload->>'email',''))), '');
begin
  if v_id is null then raise exception 'unauthenticated' using errcode = '42501'; end if;
  if v_zone is not null and v_zone not in ('inside_dhaka','outside_dhaka') then
    raise exception 'invalid_zone' using errcode = '22000';
  end if;
  if v_phone is not null and exists
     (select 1 from public.customer_accounts where phone = v_phone and id <> v_id) then
    raise exception 'phone_taken' using errcode = '22000';
  end if;

  if v_has_email then
    if v_email is not null and position('@' in v_email) = 0 then
      raise exception 'invalid_email' using errcode = '22000';
    end if;
    if v_email is not null and exists
       (select 1 from public.customer_accounts where email = v_email and id <> v_id) then
      raise exception 'email_taken' using errcode = '22000';
    end if;
  end if;

  update public.customer_accounts
     set full_name     = v_full,
         phone         = coalesce(v_phone, phone),
         email         = case when v_has_email then v_email else email end,
         address       = v_addr,
         delivery_zone = v_zone,
         updated_at    = now()
   where id = v_id;
  return jsonb_build_object('ok', true);
exception
  when check_violation then
    raise exception 'identifier_required' using errcode = '22000';
end $$;
grant execute on function public.update_customer_profile(uuid, jsonb) to anon, authenticated;
