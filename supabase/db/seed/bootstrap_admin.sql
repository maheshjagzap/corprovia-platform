-- One-time bootstrap: creates the first company and first Company Owner.
-- Run via: npx supabase db query --remote --file supabase/db/seed/bootstrap_admin.sql
-- This file is NOT idempotent — run it once only.
-- After this runs, delete or rename this file so it is not run again accidentally.

do $$
declare
  v_company_id   uuid;
  v_user_id      uuid := gen_random_uuid();
  v_role_id      uuid;
  v_member_id    uuid;
  v_now          timestamptz := now();
begin
  -- 1. Create company
  insert into public.companies (name, timezone, status)
  values ('CorpRovia Demo', 'Asia/Kolkata', 'active')
  returning id into v_company_id;

  -- 2. Company settings row (required for GPS freshness)
  insert into public.company_settings (company_id)
  values (v_company_id)
  on conflict (company_id) do nothing;

  -- 3. Create auth user with confirmed email
  insert into auth.users (
    id, instance_id, aud, role,
    email, encrypted_password,
    email_confirmed_at,
    created_at, updated_at,
    raw_app_meta_data, raw_user_meta_data,
    is_super_admin, is_sso_user, deleted_at
  ) values (
    v_user_id,
    '00000000-0000-0000-0000-000000000000',
    'authenticated', 'authenticated',
    'admin@corprovia.demo',
    crypt('Admin@1234', gen_salt('bf')),
    v_now,
    v_now, v_now,
    '{"provider":"email","providers":["email"]}',
    '{"name":"CorpRovia Admin"}',
    false, false, null
  );

  -- Also insert into auth.identities (required for Supabase auth to work)
  insert into auth.identities (
    id, user_id, provider_id, provider,
    identity_data, last_sign_in_at,
    created_at, updated_at
  ) values (
    gen_random_uuid(),
    v_user_id,
    'admin@corprovia.demo',
    'email',
    jsonb_build_object('sub', v_user_id::text, 'email', 'admin@corprovia.demo', 'email_verified', true),
    v_now, v_now, v_now
  );

  -- 4. Create company_owner membership
  select id into v_role_id from public.roles where key = 'company_owner';

  insert into public.company_members (company_id, user_id, role_id, status)
  values (v_company_id, v_user_id, v_role_id, 'active')
  returning id into v_member_id;

  -- 5. Audit row
  insert into public.audit_log (actor, company_id, action, entity, entity_id, details)
  values (v_user_id, v_company_id, 'bootstrap', 'company', v_company_id,
    jsonb_build_object(
      'email', 'admin@corprovia.demo',
      'role', 'company_owner',
      'note', 'First admin created via bootstrap SQL'
    ));

  raise notice 'Bootstrap complete:';
  raise notice '  company_id:  %', v_company_id;
  raise notice '  user_id:     %', v_user_id;
  raise notice '  member_id:   %', v_member_id;
  raise notice '  email:       admin@corprovia.demo';
  raise notice '  password:    Admin@1234';
end $$;
