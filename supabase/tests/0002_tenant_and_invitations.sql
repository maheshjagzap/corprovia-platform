-- Executable pgTAP suite for migrations 0001 / 0002 / 0002b / 0002c.
-- Run with: supabase test db   (CI db-tests job does exactly this after `supabase db reset`).
-- The Supabase CLI wraps every test file in its own transaction and rolls it back, so
-- fixtures and the temporary grants below never persist. Do NOT add begin;/rollback; here.
-- Assertions always execute as postgres. Tenant impersonation is done inside DO blocks via
-- set_config('role','authenticated',true) plus request.jwt.claims; that way pgTAP functions
-- are never invoked under the authenticated role, which lacks execute rights on extensions.

select plan(58);

-- Temporary, transaction-scoped rights so assertions can call pgTAP regardless of stack grants.
grant usage on schema extensions to authenticated;
grant execute on all functions in schema extensions to authenticated;

-- ================================================================ fixtures
create temp table fix(k text primary key, v text);

create or replace function pg_temp.jwt(p uuid) returns text
language sql as $$ select jsonb_build_object('sub', p::text, 'role', 'authenticated')::text $$;

create or replace function pg_temp.as_user(p uuid) returns void
language plpgsql as $$ begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', pg_temp.jwt(p), true);
end $$;

create or replace function pg_temp.as_postgres() returns void
language plpgsql as $$ begin
  perform set_config('role', 'postgres', true);
end $$;

do $fixtures$
declare
  c_a uuid; c_b uuid;
  u_owner_a uuid; u_ops uuid; u_tm uuid; u_admin2 uuid; u_susp uuid;
  u_none uuid; u_owner_b uuid; u_verified uuid; u_unverified uuid; u_phone uuid;
  r_owner uuid; r_tm uuid; r_ops uuid;
  m_owner_a uuid; m_admin2 uuid;
begin
  insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at)
  values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'owner-a@corp.test', now())
  returning id into u_owner_a;
  insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at)
  values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ops@corp.test', now())
  returning id into u_ops;
  insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at)
  values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'tm@corp.test', now())
  returning id into u_tm;
  insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at)
  values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'admin2@corp.test', now())
  returning id into u_admin2;
  insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at)
  values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'suspended@corp.test', now())
  returning id into u_susp;
  insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at)
  values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'outsider@corp.test', now())
  returning id into u_none;
  insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at)
  values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'owner-b@corp.test', now())
  returning id into u_owner_b;
  insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at)
  values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'target@corp.test', now())
  returning id into u_verified;
  insert into auth.users (id, instance_id, aud, role, email)
  values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'unverified@corp.test')
  returning id into u_unverified;
  insert into auth.users (id, instance_id, aud, role, phone, phone_confirmed_at)
  values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', '919999999999', now())
  returning id into u_phone;

  insert into public.companies (name) values ('Company A') returning id into c_a;
  insert into public.companies (name) values ('Company B') returning id into c_b;
  insert into public.company_settings (company_id) values (c_a), (c_b);

  select id into r_owner from public.roles where key = 'company_owner';
  select id into r_tm from public.roles where key = 'transport_manager';
  select id into r_ops from public.roles where key = 'operations_staff';

  insert into public.company_members (company_id, user_id, role_id)
  values (c_a, u_owner_a, r_owner) returning id into m_owner_a;
  insert into public.company_members (company_id, user_id, role_id)
  values (c_a, u_ops, r_ops);
  insert into public.company_members (company_id, user_id, role_id)
  values (c_a, u_tm, r_tm);
  insert into public.company_members (company_id, user_id, role_id, extra_permissions)
  values (c_a, u_admin2, r_tm, '{admin_users}') returning id into m_admin2;
  insert into public.company_members (company_id, user_id, role_id, status)
  values (c_a, u_susp, r_tm, 'suspended');
  insert into public.company_members (company_id, user_id, role_id)
  values (c_b, u_owner_b, r_owner);

  insert into public.invitations
    (company_id, email, role_id, token_hash, expires_at, created_by)
  values
    (c_a, 'dup-target@corp.test', r_tm, encode(digest('tok_open', 'sha256'), 'hex'), now() + interval '1 day', m_owner_a),
    (c_a, 'expired@corp.test',     r_tm, encode(digest('tok_expired', 'sha256'), 'hex'), now() - interval '1 day', m_owner_a),
    (c_a, 'revoked@corp.test',     r_tm, encode(digest('tok_revoked', 'sha256'), 'hex'), now() + interval '1 day', m_owner_a),
    (c_a, 'accepted@corp.test',    r_tm, encode(digest('tok_accepted', 'sha256'), 'hex'), now() + interval '1 day', m_owner_a),
    (c_a, 'target@corp.test',      r_tm, encode(digest('tok_pending', 'sha256'), 'hex'), now() + interval '1 day', m_owner_a),
    (c_a, 'unverified@corp.test',  r_tm, encode(digest('tok_pending_unv', 'sha256'), 'hex'), now() + interval '1 day', m_owner_a);
  update public.invitations
     set revoked_at = now()
   where token_hash = encode(digest('tok_revoked', 'sha256'), 'hex');
  update public.invitations
     set accepted_at = now(), accepted_by = u_owner_a
   where token_hash = encode(digest('tok_accepted', 'sha256'), 'hex');

  insert into public.invitations
    (company_id, mobile, role_id, token_hash, expires_at, created_by)
  values
    (c_a, '+91 9999999999', r_ops, encode(digest('tok_mobile', 'sha256'), 'hex'), now() + interval '1 day', m_owner_a);

  insert into public.invitations
    (company_id, email, role_id, token_hash, expires_at, created_by)
  values
    (c_b, 'b-target@corp.test', r_tm, encode(digest('tok_b', 'sha256'), 'hex'), now() + interval '1 day', null);

  insert into fix values
    ('c_a', c_a::text), ('c_b', c_b::text),
    ('u_owner_a', u_owner_a::text), ('u_ops', u_ops::text), ('u_tm', u_tm::text),
    ('u_admin2', u_admin2::text), ('u_susp', u_susp::text), ('u_none', u_none::text),
    ('u_owner_b', u_owner_b::text), ('u_verified', u_verified::text),
    ('u_unverified', u_unverified::text), ('u_phone', u_phone::text),
    ('m_owner_a', m_owner_a::text), ('m_admin2', m_admin2::text);
end
$fixtures$;

-- ================================================================ schema guarantees (postgres role)
select is(
  (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity),
  (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r')::bigint,
  'every public table has relrowsecurity = true');

select is(
  (select o from pg_class c
     join pg_namespace n on n.oid = c.relnamespace
     cross join lateral unnest(c.reloptions) as o
    where n.nspname = 'public' and c.relname = 'invitations_with_status'
      and o like 'security_invoker=%'),
  'security_invoker=true',
  'invitations_with_status is a security_invoker view');

select is(
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('active_member_company_ids', 'has_company_permission',
                        'has_company_permission_for', 'rpc_create_invitation',
                        'rpc_revoke_invitation', 'rpc_accept_invitation')
      and p.proconfig::text like '%search_path%'),
  6::bigint,
  'all security-definer helpers/RPCs pin search_path');

-- ================================================================ visibility matrix
-- Rows are captured under the impersonated role inside a DO block, then asserted as postgres.
create temp table vis(role_user text, companies bigint, settings bigint, members bigint,
                      invitations bigint, statuses bigint, audit_denied boolean,
                      tokenhash_denied boolean);

do $vis$
declare
  v_companies bigint; v_settings bigint; v_members bigint;
  v_inv bigint; v_stat bigint; v_audit boolean; v_hash boolean;
begin
  -- owner of company A
  perform pg_temp.as_user((select v::uuid from fix where k = 'u_owner_a'));
  select count(*) into v_companies from public.companies;
  select count(*) into v_settings from public.company_settings;
  select count(*) into v_members from public.company_members;
  select count(*) into v_inv from public.invitations;
  select count(*) into v_stat from public.invitations_with_status;
  begin
    perform count(*) from public.audit_log;
    v_audit := false;
  exception when insufficient_privilege then
    v_audit := true;
  end;
  begin
    perform token_hash from public.invitations limit 1;
    v_hash := false;
  exception when insufficient_privilege then
    v_hash := true;
  end;
  insert into vis values ('owner_a', v_companies, v_settings, v_members, v_inv, v_stat, v_audit, v_hash);

  -- owner of company B
  perform pg_temp.as_user((select v::uuid from fix where k = 'u_owner_b'));
  select count(*) into v_companies from public.companies;
  select count(*) into v_settings from public.company_settings;
  select count(*) into v_members from public.company_members;
  select count(*) into v_inv from public.invitations;
  select count(*) into v_stat from public.invitations_with_status;
  insert into vis values ('owner_b', v_companies, v_settings, v_members, v_inv, v_stat, null, null);

  -- membership-less user
  perform pg_temp.as_user((select v::uuid from fix where k = 'u_none'));
  select count(*) into v_companies from public.companies;
  select count(*) into v_settings from public.company_settings;
  select count(*) into v_members from public.company_members;
  select count(*) into v_inv from public.invitations;
  select count(*) into v_stat from public.invitations_with_status;
  insert into vis values ('no_membership', v_companies, v_settings, v_members, v_inv, v_stat, null, null);

  -- suspended member
  perform pg_temp.as_user((select v::uuid from fix where k = 'u_susp'));
  select count(*) into v_companies from public.companies;
  select count(*) into v_settings from public.company_settings;
  select count(*) into v_members from public.company_members;
  select count(*) into v_inv from public.invitations;
  select count(*) into v_stat from public.invitations_with_status;
  insert into vis values ('suspended', v_companies, v_settings, v_members, v_inv, v_stat, null, null);

  perform pg_temp.as_postgres();
end
$vis$;

select is((select companies from vis where role_user = 'owner_a'), 1::bigint, 'owner A sees exactly one company');
select is((select settings  from vis where role_user = 'owner_a'), 1::bigint, 'owner A sees only own settings');
select is((select members   from vis where role_user = 'owner_a'), 5::bigint, 'owner A sees all own-company memberships');
select is((select invitations from vis where role_user = 'owner_a'), 7::bigint, 'owner A sees only own invitations');
select is((select statuses   from vis where role_user = 'owner_a'), 7::bigint, 'status view is RLS-scoped for owner A');
select is((select audit_denied from vis where role_user = 'owner_a'), true, 'audit_log unreadable by authenticated clients');
select is((select tokenhash_denied from vis where role_user = 'owner_a'), true, 'token_hash column revoked from clients');

select is((select companies from vis where role_user = 'owner_b'), 1::bigint, 'owner B sees exactly one company');
select is((select statuses  from vis where role_user = 'owner_b'), 1::bigint, 'status view shows only company B rows to owner B');

select is((select companies from vis where role_user = 'no_membership'), 0::bigint, 'membership-less user sees no companies');
select is((select settings  from vis where role_user = 'no_membership'), 0::bigint, 'membership-less user sees no settings');
select is((select members   from vis where role_user = 'no_membership'), 0::bigint, 'membership-less user sees no members');
select is((select invitations from vis where role_user = 'no_membership'), 0::bigint, 'membership-less user sees no invitations');
select is((select statuses   from vis where role_user = 'no_membership'), 0::bigint, 'membership-less user sees no invitation statuses');

select is((select companies from vis where role_user = 'suspended'), 0::bigint, 'suspended member sees no companies');
select is((select statuses  from vis where role_user = 'suspended'), 0::bigint, 'suspended member sees no invitations');

create temp table tmpl(roles bigint, areas bigint, grants bigint);

do $tmpl$
declare r bigint; a bigint; g bigint;
begin
  perform pg_temp.as_user((select v::uuid from fix where k = 'u_owner_a'));
  select count(*) into r from public.roles;
  select count(*) into a from public.permission_areas;
  select count(*) into g from public.role_permissions;
  insert into tmpl values (r, a, g);
  perform pg_temp.as_postgres();
end
$tmpl$;

select is((select roles  from tmpl), 5::bigint, 'role templates readable');
select is((select areas  from tmpl), 10::bigint, 'permission areas readable');
select is((select grants from tmpl), 37::bigint, 'role permission grants readable');

-- ================================================================ client write/execute denials
create temp table denies(kind text, sqlstate text);

do $denies$
declare
  v_state text;
begin
  perform pg_temp.as_user((select v::uuid from fix where k = 'u_owner_a'));

  begin
    insert into public.company_members (company_id, user_id, role_id)
    values ((select v::uuid from fix where k = 'c_b'), gen_random_uuid(),
            (select id from public.roles limit 1));
    v_state := '00000';
  exception when insufficient_privilege then v_state := '42501';
              when others then v_state := sqlstate;
  end;
  insert into denies values ('insert_member', v_state);

  begin
    update public.companies set name = 'x';
    v_state := '00000';
  exception when insufficient_privilege then v_state := '42501';
              when others then v_state := sqlstate;
  end;
  insert into denies values ('update_companies', v_state);

  begin
    update public.company_settings set gps_stale_threshold_seconds = 1;
    v_state := '00000';
  exception when insufficient_privilege then v_state := '42501';
              when others then v_state := sqlstate;
  end;
  insert into denies values ('update_settings', v_state);

  begin
    insert into public.invitations (company_id, role_id, token_hash, expires_at)
    values ((select v::uuid from fix where k = 'c_b'), (select id from public.roles limit 1),
            '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef', now());
    v_state := '00000';
  exception when insufficient_privilege then v_state := '42501';
              when others then v_state := sqlstate;
  end;
  insert into denies values ('insert_invitation', v_state);

  begin
    delete from public.invitations where company_id = (select v::uuid from fix where k = 'c_a');
    v_state := '00000';
  exception when insufficient_privilege then v_state := '42501';
              when others then v_state := sqlstate;
  end;
  insert into denies values ('delete_invitation', v_state);

  begin
    update public.roles set name = 'x';
    v_state := '00000';
  exception when insufficient_privilege then v_state := '42501';
              when others then v_state := sqlstate;
  end;
  insert into denies values ('update_roles', v_state);

  begin
    perform public.has_company_permission_for(gen_random_uuid(), gen_random_uuid(), 'admin_users');
    v_state := '00000';
  exception when insufficient_privilege then v_state := '42501';
              when others then v_state := sqlstate;
  end;
  insert into denies values ('exec_permission_for', v_state);

  begin
    perform public.rpc_create_invitation(null, null, null, null, null, null, null, null);
    v_state := '00000';
  exception when insufficient_privilege then v_state := '42501';
              when others then v_state := sqlstate;
  end;
  insert into denies values ('exec_rpc_create', v_state);

  begin
    perform public.rpc_revoke_invitation(null, null, null);
    v_state := '00000';
  exception when insufficient_privilege then v_state := '42501';
              when others then v_state := sqlstate;
  end;
  insert into denies values ('exec_rpc_revoke', v_state);

  begin
    perform public.rpc_accept_invitation(null, null);
    v_state := '00000';
  exception when insufficient_privilege then v_state := '42501';
              when others then v_state := sqlstate;
  end;
  insert into denies values ('exec_rpc_accept_auth', v_state);

  perform set_config('role', 'anon', true);
  begin
    perform public.rpc_accept_invitation(null, null);
    v_state := '00000';
  exception when insufficient_privilege then v_state := '42501';
              when others then v_state := sqlstate;
  end;
  insert into denies values ('exec_rpc_accept_anon', v_state);

  perform pg_temp.as_postgres();
end
$denies$;

select is((select sqlstate from denies where kind = 'insert_member'), '42501', 'client cannot insert memberships');
select is((select sqlstate from denies where kind = 'update_companies'), '42501', 'client cannot update companies');
select is((select sqlstate from denies where kind = 'update_settings'), '42501', 'client cannot update company settings');
select is((select sqlstate from denies where kind = 'insert_invitation'), '42501', 'client cannot insert invitations');
select is((select sqlstate from denies where kind = 'delete_invitation'), '42501', 'client cannot delete invitations');
select is((select sqlstate from denies where kind = 'update_roles'), '42501', 'client cannot update role templates');
select is((select sqlstate from denies where kind = 'exec_permission_for'), '42501', 'authenticated cannot execute has_company_permission_for');
select is((select sqlstate from denies where kind = 'exec_rpc_create'), '42501', 'authenticated cannot execute rpc_create_invitation');
select is((select sqlstate from denies where kind = 'exec_rpc_revoke'), '42501', 'authenticated cannot execute rpc_revoke_invitation');
select is((select sqlstate from denies where kind = 'exec_rpc_accept_auth'), '42501', 'authenticated cannot execute rpc_accept_invitation');
select is((select sqlstate from denies where kind = 'exec_rpc_accept_anon'), '42501', 'anon cannot execute rpc_accept_invitation');

-- ================================================================ RPC authorization rules (service-role simulation, postgres)
select is(
  public.rpc_create_invitation((select v::uuid from fix where k = 'u_ops'),
    (select v::uuid from fix where k = 'c_a'), 'newops@corp.test', null, 'operations_staff',
    '{}', encode(digest('tok_ops_denied', 'sha256'), 'hex'), 1440) ->> 'error',
  'permission_denied',
  'operations staff cannot create invitations');

select is(
  public.rpc_create_invitation((select v::uuid from fix where k = 'u_admin2'),
    (select v::uuid from fix where k = 'c_a'), 'owner-grant@corp.test', null, 'company_owner',
    '{}', encode(digest('tok_owner_denied', 'sha256'), 'hex'), 1440) ->> 'error',
  'owner_role_not_assignable',
  'only a company owner can grant the company_owner role');

select ok(
  public.rpc_create_invitation((select v::uuid from fix where k = 'u_admin2'),
    (select v::uuid from fix where k = 'c_a'), 'fresh-invitee@corp.test', null, 'transport_manager',
    '{}', encode(digest('tok_admin2_ok', 'sha256'), 'hex'), 1440) ? 'invitation_id',
  'authorized admin can create an invitation');

select is(
  (select count(*) >= 1 from public.audit_log
    where action = 'invitation.created' and entity = 'invitation'),
  true,
  'invitation creation writes an audit row');

select is(
  public.rpc_create_invitation((select v::uuid from fix where k = 'u_admin2'),
    (select v::uuid from fix where k = 'c_a'), 'fresh-invitee@corp.test', null, 'transport_manager',
    '{}', encode(digest('tok_dup', 'sha256'), 'hex'), 1440) ->> 'error',
  'open_invitation_exists',
  'duplicate open invitation for the same email is rejected');

select is(
  public.rpc_create_invitation((select v::uuid from fix where k = 'u_admin2'),
    (select v::uuid from fix where k = 'c_a'), 'employee-grant@corp.test', null, 'transport_manager',
    '{employees}', encode(digest('tok_extra_denied', 'sha256'), 'hex'), 1440) ->> 'error',
  'extra_permission_not_allowed',
  'inviter cannot grant an extra permission area they cannot manage');

select is(
  public.rpc_create_invitation((select v::uuid from fix where k = 'u_owner_a'),
    (select v::uuid from fix where k = 'c_a'), 'ops@corp.test', null, 'operations_staff',
    '{}', encode(digest('tok_already_member', 'sha256'), 'hex'), 1440) ->> 'error',
  'already_member',
  'invitation for an existing member email is rejected');

select is(
  public.rpc_create_invitation((select v::uuid from fix where k = 'u_owner_b'),
    (select v::uuid from fix where k = 'c_a'), 'cross@corp.test', null, 'transport_manager',
    '{}', encode(digest('tok_cross', 'sha256'), 'hex'), 1440) ->> 'error',
  'permission_denied',
  'admin of company B cannot create invitations in company A');

-- ================================================================ invitation acceptance rules
select is(
  public.rpc_accept_invitation(encode(digest('tok_expired', 'sha256'), 'hex'),
    (select v::uuid from fix where k = 'u_verified')) ->> 'error',
  'invitation_expired',
  'expired invitation cannot be accepted');

select is(
  public.rpc_accept_invitation(encode(digest('tok_revoked', 'sha256'), 'hex'),
    (select v::uuid from fix where k = 'u_verified')) ->> 'error',
  'invitation_revoked',
  'revoked invitation cannot be accepted');

select is(
  public.rpc_accept_invitation(encode(digest('tok_accepted', 'sha256'), 'hex'),
    (select v::uuid from fix where k = 'u_verified')) ->> 'error',
  'already_accepted',
  'accepted invitation cannot be accepted twice');

select is(
  public.rpc_accept_invitation(encode(digest('tok_unknown', 'sha256'), 'hex'),
    (select v::uuid from fix where k = 'u_verified')) ->> 'error',
  'invalid_token',
  'unknown token hash is rejected');

select is(
  public.rpc_accept_invitation(encode(digest('tok_pending', 'sha256'), 'hex'),
    (select v::uuid from fix where k = 'u_none')) ->> 'error',
  'identity_mismatch',
  'verified email that does not match the invitation is rejected');

select is(
  public.rpc_accept_invitation(encode(digest('tok_pending_unv', 'sha256'), 'hex'),
    (select v::uuid from fix where k = 'u_unverified')) ->> 'error',
  'identity_unverified',
  'matching but unconfirmed email cannot accept an invitation');

select ok(
  public.rpc_accept_invitation(encode(digest('tok_pending', 'sha256'), 'hex'),
    (select v::uuid from fix where k = 'u_verified')) ? 'member_id',
  'verified matching email accepts and gains membership');

select is(
  (select count(*) from public.company_members m
    where m.company_id = (select v::uuid from fix where k = 'c_a')
      and m.user_id = (select v::uuid from fix where k = 'u_verified')),
  1::bigint,
  'acceptance created exactly one membership row');

select is(
  (select i.accepted_at is not null from public.invitations i
    where i.token_hash = encode(digest('tok_pending', 'sha256'), 'hex')),
  true,
  'acceptance stamped accepted_at on the invitation');

select is(
  (select count(*) >= 1 from public.audit_log
    where action = 'invitation.accepted' and entity = 'invitation'),
  true,
  'acceptance writes an audit row');

select ok(
  public.rpc_accept_invitation(encode(digest('tok_mobile', 'sha256'), 'hex'),
    (select v::uuid from fix where k = 'u_phone')) ? 'member_id',
  'confirmed phone with formatting differences accepts a mobile invitation');

select is(
  (select count(*) from public.company_members m
    where m.company_id = (select v::uuid from fix where k = 'c_a')
      and m.user_id = (select v::uuid from fix where k = 'u_phone')),
  1::bigint,
  'mobile acceptance created exactly one membership row');

-- ================================================================ revoke path writes audit
select is(
  public.rpc_revoke_invitation((select v::uuid from fix where k = 'u_owner_a'),
    (select id from public.invitations where token_hash = encode(digest('tok_open', 'sha256'), 'hex')),
    'superseded') ->> 'status',
  'revoked',
  'owner can revoke a pending invitation');

select is(
  (select count(*) >= 1 from public.audit_log
    where action = 'invitation.revoked' and entity = 'invitation'),
  true,
  'revocation writes an audit row');

-- ================================================================ last-owner guard
create temp table guards(step text, sqlstate text);

do $guards$
declare v_state text;
begin
  begin
    update public.company_members set role_id = (select id from public.roles where key = 'transport_manager')
     where id = (select v::uuid from fix where k = 'm_owner_a');
    v_state := '00000';
  exception when raise_exception then v_state := 'P0001';
              when others then v_state := sqlstate;
  end;
  insert into guards values ('demote', v_state);

  begin
    delete from public.company_members where id = (select v::uuid from fix where k = 'm_owner_a');
    v_state := '00000';
  exception when raise_exception then v_state := 'P0001';
              when others then v_state := sqlstate;
  end;
  insert into guards values ('delete', v_state);

  begin
    update public.company_members set status = 'suspended'
     where id = (select v::uuid from fix where k = 'm_owner_a');
    v_state := '00000';
  exception when raise_exception then v_state := 'P0001';
              when others then v_state := sqlstate;
  end;
  insert into guards values ('suspend', v_state);
end
$guards$;

select is((select sqlstate from guards where step = 'demote'), 'P0001', 'demoting the only active owner is blocked');
select is((select sqlstate from guards where step = 'delete'), 'P0001', 'deleting the only active owner is blocked');
select is((select sqlstate from guards where step = 'suspend'), 'P0001', 'suspending the only active owner is blocked');

-- ================================================================ finish
-- No trailing rollback: the CLI's transaction wrapper discards the fixtures.
select * from finish();

