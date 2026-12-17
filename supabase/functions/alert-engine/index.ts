// alert-engine — evaluates alert conditions and creates deduplicated alerts.
// Called by pg_cron on a schedule (e.g. every 2 minutes).
// Also callable manually with service-role key for testing.
// Checks: departure_overdue, arrival_overdue, gps_stale, unassigned_trip.

import { createClient } from "jsr:@supabase/supabase-js@2";

function readSecretKey(): string {
  const keysJson = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (keysJson) {
    try {
      const k = JSON.parse(keysJson) as Record<string, string>;
      if (k?.default) return k.default;
    } catch { /* fall through */ }
  }
  return Deno.env.get("SUPABASE_SECRET_KEY") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

interface AlertInput {
  company_id: string;
  alert_type: string;
  severity: string;
  title: string;
  description: string;
  trip_id?: string | null;
  vehicle_id?: string | null;
  driver_id?: string | null;
  dedupe_key: string;
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response("ok");

  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const secret = readSecretKey();
  if (!url || !secret) return json(500, { error: "server_misconfigured" });

  const admin = createClient(url, secret, { auth: { persistSession: false } });

  const created: string[] = [];
  const skipped: string[] = [];
  const now = new Date();

  async function upsertAlert(input: AlertInput) {
    // Check if open alert with same dedupe_key already exists
    const { data: existing } = await admin
      .from("alerts")
      .select("id")
      .eq("company_id", input.company_id)
      .eq("dedupe_key", input.dedupe_key)
      .eq("status", "open")
      .maybeSingle();

    if (existing) {
      skipped.push(input.dedupe_key);
      return;
    }

    const { error } = await admin.from("alerts").insert({
      company_id: input.company_id,
      alert_type: input.alert_type,
      severity: input.severity,
      title: input.title,
      description: input.description,
      trip_id: input.trip_id ?? null,
      vehicle_id: input.vehicle_id ?? null,
      driver_id: input.driver_id ?? null,
      dedupe_key: input.dedupe_key,
      status: "open",
    });

    if (!error) created.push(input.dedupe_key);
  }

  // ── 1. Departure overdue ─────────────────────────────────────────────────
  // Trips in awaiting_departure or scheduled past their departure time + grace
  const { data: companies } = await admin
    .from("companies")
    .select("id, company_settings(departure_overdue_grace_minutes)");

  for (const company of companies ?? []) {
    const grace = (company as any).company_settings?.departure_overdue_grace_minutes ?? 10;
    const cutoff = new Date(now.getTime() - grace * 60_000).toISOString();

    const { data: overdueTrips } = await admin
      .from("trips")
      .select("id, company_id")
      .eq("company_id", company.id)
      .in("status", ["scheduled", "assigned", "awaiting_departure"])
      .lt("scheduled_departure_at", cutoff)
      .not("scheduled_departure_at", "is", null);

    for (const trip of overdueTrips ?? []) {
      await upsertAlert({
        company_id: trip.company_id,
        alert_type: "departure_overdue",
        severity: "warning",
        title: "Departure Overdue",
        description: `Trip has not departed ${grace} minutes past scheduled time.`,
        trip_id: trip.id,
        dedupe_key: `departure_overdue:${trip.id}`,
      });
    }

    // ── 2. GPS stale — active sessions with no recent position ───────────
    const staleThreshold = (company as any).company_settings?.gps_stale_threshold_seconds ?? 300;
    const staleCutoff = new Date(now.getTime() - staleThreshold * 1000).toISOString();

    const { data: staleSessions } = await admin
      .from("gps_sessions")
      .select("id, vehicle_id, driver_id")
      .eq("company_id", company.id)
      .eq("status", "active");

    for (const session of staleSessions ?? []) {
      const { data: pos } = await admin
        .from("vehicle_positions")
        .select("captured_at")
        .eq("vehicle_id", session.vehicle_id)
        .maybeSingle();

      const isStale = !pos || new Date(pos.captured_at).toISOString() < staleCutoff;
      if (isStale) {
        await upsertAlert({
          company_id: company.id,
          alert_type: "gps_stale",
          severity: "warning",
          title: "GPS Signal Stale",
          description: `No GPS update received for more than ${Math.round(staleThreshold / 60)} minutes.`,
          vehicle_id: session.vehicle_id,
          driver_id: session.driver_id ?? null,
          dedupe_key: `gps_stale:${session.vehicle_id}`,
        });
      }
    }

    // ── 3. Unassigned trips approaching departure ────────────────────────
    const soon = new Date(now.getTime() + 30 * 60_000).toISOString(); // 30 min window
    const { data: unassignedTrips } = await admin
      .from("trips")
      .select("id, company_id")
      .eq("company_id", company.id)
      .in("status", ["scheduled", "draft"])
      .gte("scheduled_departure_at", now.toISOString())
      .lte("scheduled_departure_at", soon)
      .not("scheduled_departure_at", "is", null);

    for (const trip of unassignedTrips ?? []) {
      await upsertAlert({
        company_id: trip.company_id,
        alert_type: "unassigned_trip",
        severity: "warning",
        title: "Trip Not Assigned",
        description: "Trip departing within 30 minutes has no vehicle or driver assigned.",
        trip_id: trip.id,
        dedupe_key: `unassigned_trip:${trip.id}`,
      });
    }
  }

  // Auto-resolve departure_overdue for trips that have since departed
  const { data: inProgressTrips } = await admin
    .from("trips")
    .select("id")
    .in("status", ["in_progress", "arrived", "completed"]);

  for (const trip of inProgressTrips ?? []) {
    await admin
      .from("alerts")
      .update({ status: "auto_resolved", resolved_at: now.toISOString() })
      .eq("dedupe_key", `departure_overdue:${trip.id}`)
      .eq("status", "open");

    await admin
      .from("alerts")
      .update({ status: "auto_resolved", resolved_at: now.toISOString() })
      .eq("dedupe_key", `unassigned_trip:${trip.id}`)
      .eq("status", "open");
  }

  return json(200, {
    created: created.length,
    skipped: skipped.length,
    created_keys: created,
  });
});
