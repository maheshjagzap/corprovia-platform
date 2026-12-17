-- 0002c — Invitation RPCs (service-role only) and audit log. Follows 0002b; 0001/0002 untouched.
-- Authorization model: has_company_permission() derives the actor from auth.uid(), which is
-- NULL for a service-role Edge Function call, so option (b) is used here: a variant taking the
-- user id as a parameter. The id originates exclusively from the JWT the Edge Function verifies
-- via auth.getUser; request bodies can never supply it. Every mutation runs inside one of these
-- RPCs as a single transaction with permission checks and audit writes.
-- Identity on accept is taken from auth.users itself (email/phone plus their *_confirmed_at
-- flags), so only a VERIFIED email or mobile can satisfy an invitation.

-- ---------------------------------------------------------------- audit log (pulled forward from 0009)
create table public.audit_log (
  id uuid primary key default gen_random_uuid(),
  occurred_at timestamptz not null default now(),
  actor uuid,                       -- auth.users id of the verified caller
  company_id uuid,                  -- tenant scope of the event
  action text not null,             -- e.g. invitation.created / invitation.accepted / invitation.revoked / bootstrap
  entity text not null,             -- 'invitation', later 'membership', 'trip', ...
  entity_id uuid,
  details jsonb not null default '{}'::jsonb
);
create index audit_log_company_time_idx on public.audit_log (company_id, occurred_at desc);
alter table public.audit_log enable row level security;
-- No client policies at all: writes happen only inside service-role RPCs; reads stay
-- unavailable until a permission-gated read path is defined (0009 expands this table).
revoke insert, update, delete, truncate, select on public.audit_log from anon, authenticated;

-- ---------------------------------------------------------------- permission variant for service-role calls
create or replace function public.has_company_permission_for(
  p_user uuid,
  p_company uuid,
  p_area text,
  p_action text default 'manage'
)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.company_members m
    join public.roles r on r.id = m.role_id
    left join public.role_permissions rp
      on rp.role_id = r.id
     and rp.area_code = p_area
    where m.company_id = p_company
      and m.user_id = p_user
      and m.status = 'active'
      and not (p_area = any (m.revoked_permissions))
      and (
        p_area = any (m.extra_permissions)
        or (rp.area_code is not null and p_action = any (rp.actions))
      )
  );
$$;
revoke execute on function public.has_company_permission_for(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.has_company_permission_for(uuid, uuid, text, text) to service_role;

-- ---------------------------------------------------------------- rpc: create invitation
-- Caller supplies company_id as a *selector only*: it is re-validated against the actor's
-- membership here; the role arrives as a role *key* that must exist; extra permissions must
-- be real areas the actor can manage. The token arrives pre-hashed; the raw token never
-- reaches the database, response payloads, logs or audit details.
create or replace function public.rpc_create_invitation(
  p_actor uuid,
  p_company uuid,
  p_email text,
  p_mobile text,
  p_role_key text,
  p_extra text[],
  p_token_hash text,
  p_ttl_minutes int default 10080
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_role public.roles;
  v_member public.company_members;
  v_extra text[];
  v_area text;
  v_inv record;
begin
  if p_company is null then return jsonb_build_object('error', 'company_required'); end if;
  if (p_email is null or btrim(p_email) = '') and (p_mobile is null or btrim(p_mobile) = '') then
    return jsonb_build_object('error', 'contact_required');
  end if;
  if p_token_hash is null or length(p_token_hash) <> 64 then
    return jsonb_build_object('error', 'invalid_token_hash');
  end if;
  if p_ttl_minutes < 15 or p_ttl_minutes > 43200 then
    return jsonb_build_object('error', 'invalid_ttl');
  end if;

  select * into v_member from public.company_members
    where user_id = p_actor and company_id = p_company and status = 'active';
  if v_member.id is null then return jsonb_build_object('error', 'not_a_member'); end if;
  if not public.has_company_permission_for(p_actor, p_company, 'admin_users', 'manage') then
    return jsonb_build_object('error', 'permission_denied');
  end if;

  select * into v_role from public.roles where key = p_role_key;
  if v_role.id is null then return jsonb_build_object('error', 'invalid_role'); end if;
  if v_role.key = 'company_owner' and v_role.id <> v_member.role_id then
    return jsonb_build_object('error', 'owner_role_not_assignable');
  end if;

  select coalesce(array_agg(distinct a), '{}'::text[]) into v_extra
    from unnest(coalesce(p_extra, '{}'::text[])) as a;
  <<areas>>
  foreach v_area in array v_extra loop
    if not exists (select 1 from public.permission_areas where code = v_area) then
      return jsonb_build_object('error', 'invalid_permission_area', 'area', v_area);
    end if;
    if not public.has_company_permission_for(p_actor, p_company, v_area, 'manage') then
      return jsonb_build_object('error', 'extra_permission_not_allowed', 'area', v_area);
    end if;
  end loop areas;

  if p_email is not null and btrim(p_email) <> '' then
    if exists (
      select 1 from public.company_members m
      join auth.users u on u.id = m.user_id
      where m.company_id = p_company and u.email = lower(btrim(p_email))
    ) then
      return jsonb_build_object('error', 'already_member');
    end if;
    if exists (
      select 1 from public.invitations i
      where i.company_id = p_company
        and lower(i.email) = lower(btrim(p_email))
        and i.accepted_at is null and i.revoked_at is null
    ) then
      return jsonb_build_object('error', 'open_invitation_exists');
    end if;
  end if;

  insert into public.invitations
    (company_id, email, mobile, role_id, extra_permissions, token_hash,
     expires_at, created_by)
  values
    (p_company,
     case when p_email is null or btrim(p_email) = '' then null else lower(btrim(p_email)) end,
     case when p_mobile is null or btrim(p_mobile) = '' then null else btrim(p_mobile) end,
     v_role.id, v_extra, p_token_hash,
     now() + make_interval(mins => p_ttl_minutes), v_member.id)
  returning * into v_inv;

  insert into public.audit_log (actor, company_id, action, entity, entity_id, details)
  values (p_actor, p_company, 'invitation.created', 'invitation', v_inv.id,
          jsonb_build_object('role_key', v_role.key, 'email', v_inv.email,
                              'mobile', v_inv.mobile, 'extra_permissions', v_extra,
                              'expires_at', v_inv.expires_at));

  return jsonb_build_object('invitation_id', v_inv.id, 'expires_at', v_inv.expires_at,
                            'status', 'pending');
exception when unique_violation then
  return jsonb_build_object('error', 'open_invitation_exists');
end $$;

-- ---------------------------------------------------------------- rpc: revoke invitation
-- Company scope comes from the invitation row itself; no client company id is consulted.
create or replace function public.rpc_revoke_invitation(
  p_actor uuid,
  p_invitation uuid,
  p_reason text default null
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_inv public.invitations;
begin
  select * into v_inv from public.invitations where id = p_invitation;
  if v_inv.id is null then return jsonb_build_object('error', 'invitation_not_found'); end if;
  if v_inv.accepted_at is not null then return jsonb_build_object('error', 'already_accepted'); end if;
  if v_inv.revoked_at is not null then return jsonb_build_object('error', 'already_revoked'); end if;
  if not public.has_company_permission_for(p_actor, v_inv.company_id, 'admin_users', 'manage') then
    return jsonb_build_object('error', 'permission_denied');
  end if;

  update public.invitations
     set revoked_at = now(), revoked_reason = p_reason
   where id = v_inv.id;

  insert into public.audit_log (actor, company_id, action, entity, entity_id, details)
  values (p_actor, v_inv.company_id, 'invitation.revoked', 'invitation', v_inv.id,
          jsonb_build_object('reason', p_reason));

  return jsonb_build_object('invitation_id', v_inv.id, 'status', 'revoked');
end $$;

-- ---------------------------------------------------------------- rpc: accept invitation
-- Identity is read from auth.users inside this function: the email/phone values AND their
-- *_confirmed_at flags. Only a confirmed email or confirmed phone can satisfy the invitation;
-- an unconfirmed match returns identity_unverified and a non-match returns identity_mismatch.
-- Membership creation and the invitation state change are one transaction.
create or replace function public.rpc_accept_invitation(
  p_token_hash text,
  p_user uuid
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_inv public.invitations;
  v_role public.roles;
  v_member public.company_members;
  v_user auth.users;
  v_norm_invite text;
  v_norm_user text;
begin
  if p_user is null then return jsonb_build_object('error', 'user_required'); end if;
  if p_token_hash is null then return jsonb_build_object('error', 'invalid_token'); end if;

  select * into v_user from auth.users where id = p_user;
  if v_user.id is null then return jsonb_build_object('error', 'user_required'); end if;

  select * into v_inv from public.invitations where token_hash = p_token_hash;
  if v_inv.id is null then return jsonb_build_object('error', 'invalid_token'); end if;
  if v_inv.revoked_at is not null then return jsonb_build_object('error', 'invitation_revoked'); end if;
  if v_inv.accepted_at is not null then return jsonb_build_object('error', 'already_accepted'); end if;
  if v_inv.expires_at <= now() then return jsonb_build_object('error', 'invitation_expired'); end if;

  if v_inv.email is not null then
    if v_user.email_confirmed_at is null then
      return jsonb_build_object('error', 'identity_unverified');
    end if;
    if lower(coalesce(v_user.email, '')) <> v_inv.email then
      return jsonb_build_object('error', 'identity_mismatch');
    end if;
  end if;
  if v_inv.mobile is not null then
    if v_user.phone_confirmed_at is null then
      return jsonb_build_object('error', 'identity_unverified');
    end if;
    v_norm_invite := regexp_replace(v_inv.mobile, '[^0-9]', '', 'g');
    v_norm_user := regexp_replace(coalesce(v_user.phone, ''), '[^0-9]', '', 'g');
    if v_norm_user = '' or v_norm_user <> v_norm_invite then
      return jsonb_build_object('error', 'identity_mismatch');
    end if;
  end if;

  if exists (select 1 from public.company_members m
              where m.company_id = v_inv.company_id and m.user_id = p_user) then
    return jsonb_build_object('error', 'already_member');
  end if;

  select * into v_role from public.roles where id = v_inv.role_id;

  insert into public.company_members (company_id, user_id, role_id, extra_permissions, status)
  values (v_inv.company_id, p_user, v_inv.role_id, v_inv.extra_permissions, 'active')
  returning * into v_member;

  update public.invitations
     set accepted_at = now(), accepted_by = p_user
   where id = v_inv.id;

  insert into public.audit_log (actor, company_id, action, entity, entity_id, details)
  values (p_user, v_inv.company_id, 'invitation.accepted', 'invitation', v_inv.id,
          jsonb_build_object('member_id', v_member.id, 'role_key', v_role.key));

  return jsonb_build_object('member_id', v_member.id, 'company_id', v_inv.company_id,
                            'role_key', v_role.key);
exception when unique_violation then
  return jsonb_build_object('error', 'already_member');
end $$;

-- RPCs are callable by the service role only.
revoke execute on function public.rpc_create_invitation(uuid, uuid, text, text, text, text[], text, int) from public, anon, authenticated;
revoke execute on function public.rpc_revoke_invitation(uuid, uuid, text) from public, anon, authenticated;
revoke execute on function public.rpc_accept_invitation(text, uuid) from public, anon, authenticated;
grant execute on function public.rpc_create_invitation(uuid, uuid, text, text, text, text[], text, int) to service_role;
grant execute on function public.rpc_revoke_invitation(uuid, uuid, text) to service_role;
grant execute on function public.rpc_accept_invitation(text, uuid) to service_role;
