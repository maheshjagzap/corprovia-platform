-- Executable pgTAP suite for migrations 0001 / 0002 / 0002b / 0002c.
-- Run with: supabase test db   (local stack started via `supabase start`).
-- All fixtures are created inside this transaction and rolled back at the end:
-- nothing persists in any database. Fixtures are separate from the manual bootstrap script.

-- The Supabase CLI wraps each test file in its own transaction and rolls it back,
-- so fixtures created here never persist. Do NOT open begin;/rollback; of our own:
-- a nested BEGIN aborts the whole file before the first assertion.

select plan(60);

-- ================================================================ fixtures
create temp table fix(k text primary key, v text);

create or replace function pg_temp.jwt(p uuid) returns text
language sql as $$ select jsonb_build_object('sub', p::text, 'role', 'authenticated')::text $$;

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

-- ================================================================ company A owner reads only company A
set local role authenticated;
select set_config('request.jwt.claims',
  pg_temp.jwt((select v::uuid from fix where k = 'u_owner_a')), true);

select is((select count(*) from public.companies), 1::bigint, 'owner A sees exactly one company');
select is((select count(*) from public.companies where id = (select v::uuid from fix where k = 'c_b')), 0::bigint, 'owner A cannot see company B');
select is((select count(*) from public.company_settings), 1::bigint, 'owner A sees only own settings');
select is((select count(*) from public.company_members), 5::bigint, 'owner A sees all own-company memberships');
select is((select count(*) from public.company_members where company_id = (select v::uuid from fix where k = 'c_b')), 0::bigint, 'owner A sees no company B memberships');
select is((select count(*) from public.invitations), 7::bigint, 'owner A sees only own invitations');
select is((select count(*) from public.invitations_with_status), 7::bigint, 'status view is RLS-scoped for owner A');
select is((select count(*) from public.roles), 5::bigint, 'role templates readable');
select is((select count(*) from public.permission_areas), 10::bigint, 'permission areas readable');
select is((select count(*) from public.role_permissions), 37::bigint, 'role permission grants readable');

-- ================================================================ company B owner mirrors the isolation
select set_config('request.jwt.claims',
  pg_temp.jwt((select v::uuid from fix where k = 'u_owner_b')), true);

select is((select count(*) from public.companies), 1::bigint, 'owner B sees exactly one company');
select is((select count(*) from public.invitations_with_status), 1::bigint, 'status view shows only company B rows to owner B');

-- ================================================================ no membership sees nothing
select set_config('request.jwt.claims',
  pg_temp.jwt((select v::uuid from fix where k = 'u_none')), true);

select is((select count(*) from public.companies), 0::bigint, 'membership-less user sees no companies');
select is((select count(*) from public.company_settings), 0::bigint, 'membership-less user sees no settings');
select is((select count(*) from public.company_members), 0::bigint, 'membership-less user sees no members');
select is((select count(*) from public.invitations), 0::bigint, 'membership-less user sees no invitations');
select is((select count(*) from public.invitations_with_status), 0::bigint, 'membership-less user sees no invitation statuses');

-- ================================================================ suspended member sees nothing
select set_config('request.jwt.claims',
  pg_temp.jwt((select v::uuid from fix where k = 'u_susp')), true);

select is((select count(*) from public.companies), 0::bigint, 'suspended member sees no companies');
select is((select count(*) from public.invitations_with_status), 0::bigint, 'suspended member sees no invitations');

-- ================================================================ client-side denials (authenticated)
select set_config('request.jwt.claims',
  pg_temp.jwt((select v::uuid from fix where k = 'u_owner_a')), true);

select throws_ok('select count(*) from public.audit_log', '42501', 'audit_log unreadable by authenticated clients');
select throws_ok('select token_hash from public.invitations limit 1', '42501', 'token_hash column revoked from clients');
select throws_ok('insert into public.company_members (company_id, user_id, role_id) values ((select v::uuid from fix where k = ''c_b''), gen_random_uuid(), (select id from public.roles limit 1))', '42501', 'client cannot insert memberships');
select throws_ok('update public.companies set name = ''x''', '42501', 'client cannot update companies');
select throws_ok('update public.company_settings set gps_stale_threshold_seconds = 1', '42501', 'client cannot update company settings');
select throws_ok('insert into public.invitations (company_id, role_id, token_hash, expires_at) values ((select v::uuid from fix where k = ''c_b''), (select id from public.roles limit 1), ''0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'', now())', '42501', 'client cannot insert invitations');
select throws_ok('delete from public.invitations where company_id = (select v::uuid from fix where k = ''c_a'')', '42501', 'client cannot delete invitations');
select throws_ok('update public.roles set name = ''x''', '42501', 'client cannot update role templates');

select throws_ok('select public.has_company_permission_for(gen_random_uuid(), gen_random_uuid(), ''admin_users'')', '42501', 'authenticated cannot execute has_company_permission_for');
select throws_ok('select public.rpc_create_invitation(null, null, null, null, null, null, null, null)', '42501', 'authenticated cannot execute rpc_create_invitation');
select throws_ok('select public.rpc_revoke_invitation(null, null, null)', '42501', 'authenticated cannot execute rpc_revoke_invitation');
select throws_ok('select public.rpc_accept_invitation(null, null)', '42501', 'authenticated cannot execute rpc_accept_invitation');

-- ================================================================ anon denials
set local role anon;
select throws_ok('select public.rpc_accept_invitation(null, null)', '42501', 'anon cannot execute rpc_accept_invitation');
set local role postgres;

-- ================================================================ RPC authorization rules (service-role simulation)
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
select throws_ok(
  'update public.company_members set role_id = (select id from public.roles where key = ''transport_manager'') where id = (select v::uuid from fix where k = ''m_owner_a'')',
  'P0001',
  'demoting the only active owner is blocked');

select throws_ok(
  'delete from public.company_members where id = (select v::uuid from fix where k = ''m_owner_a'')',
  'P0001',
  'deleting the only active owner is blocked');

select throws_ok(
  'update public.company_members set status = ''suspended'' where id = (select v::uuid from fix where k = ''m_owner_a'')',
  'P0001',
  'suspending the only active owner is blocked');

-- ================================================================ finish
-- No trailing rollback: the CLI's transaction wrapper discards the fixtures.
select * from finish();


