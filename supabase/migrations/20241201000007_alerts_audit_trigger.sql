-- 20241201000007 — Audit trigger on public.alerts.
-- Why: 0009 attached audit_log_trigger() to vehicles, drivers, trips, trip_assignments,
-- and trip_events. Attaching it to alerts ensures every admin acknowledgement and
-- resolution (with resolution_note and actor) is recorded in audit_log.

drop trigger if exists alerts_audit on public.alerts;
create trigger alerts_audit
  after insert or update on public.alerts
  for each row execute function public.audit_log_trigger();
