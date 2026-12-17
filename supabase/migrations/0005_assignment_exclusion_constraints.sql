-- 0005 — Assignment exclusion constraints (ADM-010).
-- Prerequisites: 0004 (trip_assignments with the 'during' tstzrange column), 0001 (btree_gist).
-- Partial constraints exclude cancelled assignments so a cancelled trip releases its window.

-- vehicle: no two active assignments overlap
alter table public.trip_assignments
  add constraint trip_assignments_vehicle_no_overlap
  exclude using gist (vehicle_id with =, during with &&)
  where (status = 'active');

-- driver: no two active assignments overlap
alter table public.trip_assignments
  add constraint trip_assignments_driver_no_overlap
  exclude using gist (driver_id with =, during with &&)
  where (status = 'active');

-- helper function: check vehicle eligibility at assignment time (called from application or Edge Function)
create or replace function public.check_assignment_eligibility(
  p_vehicle_id uuid,
  p_driver_id uuid,
  p_company_id uuid
)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_vehicle public.vehicles;
  v_driver public.drivers;
begin
  select * into v_vehicle from public.vehicles
    where id = p_vehicle_id and company_id = p_company_id;
  if v_vehicle.id is null then
    return jsonb_build_object('ok', false, 'reason', 'vehicle_not_found_in_company');
  end if;
  if v_vehicle.status <> 'active' then
    return jsonb_build_object('ok', false, 'reason', 'vehicle_not_active', 'status', v_vehicle.status);
  end if;

  select * into v_driver from public.drivers
    where id = p_driver_id and company_id = p_company_id;
  if v_driver.id is null then
    return jsonb_build_object('ok', false, 'reason', 'driver_not_found_in_company');
  end if;
  if v_driver.status <> 'active' then
    return jsonb_build_object('ok', false, 'reason', 'driver_not_active', 'status', v_driver.status);
  end if;

  return jsonb_build_object('ok', true);
end $$;

revoke execute on function public.check_assignment_eligibility(uuid, uuid, uuid) from public, anon;
grant execute on function public.check_assignment_eligibility(uuid, uuid, uuid) to authenticated, service_role;
