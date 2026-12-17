-- 0002 — Row Level Security: tenant isolation and permission enforcement.
-- Every tenant-owned table gets RLS; clients can only ever see their own company.
-- Privileged operations run through Edge Functions with the service role, which bypasses RLS.

alter table public.companies            enable row level security;
alter table public.company_settings      enable row level security;
alter table public.roles                 enable row level security;
alter table public.permission_areas      enable row level security;
alter table public.role_permissions      enable row level security;
alter table public.company_members       enable row level security;
alter table public.invitations           enable row level security;

-- ---------------------------------------------------------------- helpers (security definer)
-- Wrapped in security definer so policies do not recurse into company_members RLS.
create or replace function public.active_member_company_ids()
returns setof uuid
language sql stable security definer set search_path = public
as $$
  select company_id from public.company_members
  where user_id = auth.uid() and status = 'active';
$$;

create or replace function public.has_company_permission(
  p_company uuid,
  p_area text,
  p_action text default 'manage'
)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1
    from public.company_members m
    join public.roles r on r.id = m.role_id
    left join public.role_permissions rp
      on rp.role_id = r.id and rp.area_code = p_area
    where m.company_id = p_company
      and m.user_id = auth.uid()
      and m.status = 'active'
      and not (p_area = any (m.revoked_permissions))
      and (
        p_area = any (m.extra_permissions)
        or (rp.area_code is not null and p_action = any (rp.actions))
      )
  );
$$;

grant execute on function public.active_member_company_ids() to authenticated;
grant execute on function public.has_company_permission(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------- companies
create policy companies_select on public.companies
  for select to authenticated
  using (id in (select public.active_member_company_ids()));

create policy companies_update on public.companies
  for update to authenticated
  using (public.has_company_permission(id, 'company_settings'))
  with check (public.has_company_permission(id, 'company_settings'));
-- no insert/delete policies: tenant creation is a Platform Owner / seed operation.

-- ---------------------------------------------------------------- company settings
create policy company_settings_select on public.company_settings
  for select to authenticated
  using (company_id in (select public.active_member_company_ids()));

create policy company_settings_update on public.company_settings
  for update to authenticated
  using (public.has_company_permission(company_id, 'company_settings'))
  with check (public.has_company_permission(company_id, 'company_settings'));

-- ---------------------------------------------------------------- role templates (read-only reference data)
create policy roles_select on public.roles
  for select to authenticated using (true);
create policy permission_areas_select on public.permission_areas
  for select to authenticated using (true);
create policy role_permissions_select on public.role_permissions
  for select to authenticated using (true);
-- no write policies: role templates change only through migrations/service role.

-- ---------------------------------------------------------------- membership
create policy company_members_select on public.company_members
  for select to authenticated
  using (company_id in (select public.active_member_company_ids()));

create policy company_members_insert on public.company_members
  for insert to authenticated
  with check (public.has_company_permission(company_id, 'admin_users'));

create policy company_members_update on public.company_members
  for update to authenticated
  using (public.has_company_permission(company_id, 'admin_users'))
  with check (public.has_company_permission(company_id, 'admin_users'));

create policy company_members_delete on public.company_members
  for delete to authenticated
  using (public.has_company_permission(company_id, 'admin_users'));
-- Membership creation in practice flows through invitation acceptance (Edge Function).

-- ---------------------------------------------------------------- invitations
create policy invitations_select on public.invitations
  for select to authenticated
  using (company_id in (select public.active_member_company_ids()));

create policy invitations_insert on public.invitations
  for insert to authenticated
  with check (public.has_company_permission(company_id, 'admin_users'));

create policy invitations_update on public.invitations
  for update to authenticated
  using (public.has_company_permission(company_id, 'admin_users'))
  with check (public.has_company_permission(company_id, 'admin_users'));
-- Revocation is an update (revoked_at/reason); history rows are never deleted.
-- Acceptance is validated by the admin-invitations Edge Function (service role).

-- Hide the token hash from client roles entirely.
revoke select (token_hash) on public.invitations from anon, authenticated;

-- ---------------------------------------------------------------- defense in depth
-- RLS already blocks client writes where no policy exists; also revoke write grants
-- so nothing is writable through PostgREST by grant alone.
revoke insert, update, delete, truncate on
  public.companies, public.company_settings, public.roles,
  public.permission_areas, public.role_permissions,
  public.company_members, public.invitations
from anon, authenticated;
