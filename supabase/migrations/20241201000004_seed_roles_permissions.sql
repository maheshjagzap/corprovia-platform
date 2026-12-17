-- 20241201000004 — Seed roles and permission areas.
-- The CREATE TABLE in 0001 succeeded but the INSERTs were not committed.
-- This migration is idempotent: it only inserts rows that do not already exist.

insert into public.roles (key, name, description)
values
  ('company_owner',     'Company Owner',     'Company configuration, admin access and operational oversight.'),
  ('transport_manager', 'Transport Manager', 'Daily transport operations, schedules, routes and performance.'),
  ('fleet_manager',     'Fleet Manager',     'Vehicle and driver operational records and availability.'),
  ('hr_admin',          'HR Admin',          'Employee transport information and employee-related assignments.'),
  ('operations_staff',  'Operations Staff',  'Monitor daily movements and handle exceptions.')
on conflict (key) do nothing;

insert into public.permission_areas (code, name)
values
  ('live_tracking',   'Live tracking'),
  ('vehicles',        'Vehicles'),
  ('drivers',         'Drivers'),
  ('routes_stops',    'Routes and stops'),
  ('trips',           'Trips and schedules'),
  ('employees',       'Employees'),
  ('reports',         'Reports'),
  ('alerts',          'Alerts'),
  ('admin_users',     'Admin users'),
  ('company_settings','Company settings')
on conflict (code) do nothing;

-- company_owner: manage every area
insert into public.role_permissions (role_id, area_code, actions)
select r.id, p.code, '{manage}'::text[]
from public.roles r cross join public.permission_areas p
where r.key = 'company_owner'
on conflict (role_id, area_code) do nothing;

-- transport_manager: manage operations, view supporting areas
insert into public.role_permissions (role_id, area_code, actions)
select r.id, a, '{manage}'::text[]
from public.roles r, unnest(array['live_tracking','trips','routes_stops','vehicles','drivers','reports','alerts']) as a
where r.key = 'transport_manager'
on conflict (role_id, area_code) do nothing;

insert into public.role_permissions (role_id, area_code, actions)
select r.id, a, '{view}'::text[]
from public.roles r, unnest(array['employees','company_settings']) as a
where r.key = 'transport_manager'
on conflict (role_id, area_code) do nothing;

-- fleet_manager
insert into public.role_permissions (role_id, area_code, actions)
select r.id, a, '{manage}'::text[]
from public.roles r, unnest(array['vehicles','drivers']) as a
where r.key = 'fleet_manager'
on conflict (role_id, area_code) do nothing;

insert into public.role_permissions (role_id, area_code, actions)
select r.id, a, '{view}'::text[]
from public.roles r, unnest(array['live_tracking','trips','routes_stops','reports','alerts']) as a
where r.key = 'fleet_manager'
on conflict (role_id, area_code) do nothing;

-- hr_admin
insert into public.role_permissions (role_id, area_code, actions)
select r.id, a, '{manage}'::text[]
from public.roles r, unnest(array['employees']) as a
where r.key = 'hr_admin'
on conflict (role_id, area_code) do nothing;

insert into public.role_permissions (role_id, area_code, actions)
select r.id, a, '{view}'::text[]
from public.roles r, unnest(array['live_tracking','trips','alerts']) as a
where r.key = 'hr_admin'
on conflict (role_id, area_code) do nothing;

-- operations_staff
insert into public.role_permissions (role_id, area_code, actions)
select r.id, a, '{view}'::text[]
from public.roles r, unnest(array['live_tracking','trips','vehicles','drivers','routes_stops','reports']) as a
where r.key = 'operations_staff'
on conflict (role_id, area_code) do nothing;

insert into public.role_permissions (role_id, area_code, actions)
select r.id, 'alerts', '{view,manage}'::text[]
from public.roles r
where r.key = 'operations_staff'
on conflict (role_id, area_code) do nothing;
