# GPS history retention and archival plan

Detailed GPS points are the highest-volume table in the system.

- gps_points is created partition-ready: partition key on captured_at (monthly), indexes on (tenant_id, vehicle_id, captured_at) and (session_id, captured_at).
- Retention period is an open PRD decision (ADR-004). Working assumption: detailed points retained for a bounded window, then archived to Storage as compressed JSONL per vehicle/month; summarized trip paths (simplified polylines per trip) retained longer for trip playback.
- Archival runs as a pg_cron job that detaches closed partitions, exports them, and drops them, keeping audit coverage of what was archived.
- Precise historical-location reads are permission-gated and audit-logged (ADR-008).
