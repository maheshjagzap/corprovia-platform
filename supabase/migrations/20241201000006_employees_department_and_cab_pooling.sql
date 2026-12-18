-- 20241201000006 — Add employee department and extend cab_requests / pooling_proposals for Admin Smart Cab Pooling.
-- Why:
--   1. employees needs a `department` field for Company Admin roster filtering & visibility.
--   2. cab_requests needs admin SELECT/INSERT/UPDATE policies for employees/trips managers and
--      `employee_acceptance_status` to track employee ride-share confirmation.
--   3. pooling_proposals needs `trip_id` nullable until an Admin confirms final assignment, plus
--      `proposed_vehicle_id`, `proposed_pickup_sequence`, and `matching_explanation`.

alter table public.employees
  add column if not exists department text;

alter table public.cab_requests
  add column if not exists employee_acceptance_status text not null default 'not_required'
    check (employee_acceptance_status in ('not_required', 'pending', 'accepted', 'declined'));

-- Allow admins with employees or trips manage permission to view and manage company cab requests
drop policy if exists cab_requests_admin_select on public.cab_requests;
create policy cab_requests_admin_select on public.cab_requests
  for select to authenticated
  using (
    company_id in (select public.active_member_company_ids())
    and (
      public.has_company_permission(company_id, 'trips', 'view')
      or public.has_company_permission(company_id, 'trips', 'manage')
      or public.has_company_permission(company_id, 'employees', 'view')
      or public.has_company_permission(company_id, 'employees', 'manage')
    )
  );

create policy cab_requests_admin_insert on public.cab_requests
  for insert to authenticated
  with check (
    company_id in (select public.active_member_company_ids())
    and (
      public.has_company_permission(company_id, 'trips', 'manage')
      or public.has_company_permission(company_id, 'employees', 'manage')
    )
  );

drop policy if exists cab_requests_admin_update on public.cab_requests;
create policy cab_requests_admin_update on public.cab_requests
  for update to authenticated
  using (
    company_id in (select public.active_member_company_ids())
    and (
      public.has_company_permission(company_id, 'trips', 'manage')
      or public.has_company_permission(company_id, 'employees', 'manage')
    )
  )
  with check (
    company_id in (select public.active_member_company_ids())
    and (
      public.has_company_permission(company_id, 'trips', 'manage')
      or public.has_company_permission(company_id, 'employees', 'manage')
    )
  );

-- Extend pooling_proposals so proposals can exist before final trip creation
alter table public.pooling_proposals
  alter column trip_id drop not null;

alter table public.pooling_proposals
  add column if not exists proposed_vehicle_id uuid references public.vehicles(id) on delete set null,
  add column if not exists proposed_pickup_sequence jsonb not null default '[]'::jsonb,
  add column if not exists matching_explanation jsonb not null default '{}'::jsonb;
