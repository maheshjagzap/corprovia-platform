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

  const { data: companies } = await admin
    .from("companies")
    .select("id, company_settings(departure_overdue_grace_minutes, arrival_overdue_threshold_minutes, gps_stale_threshold_seconds)");

  for (const company of companies ?? []) {
    const cs = Array.isArray((company as any).company_settings)
      ? (company as any).company_settings[0]
      : (company as any).company_settings;

    // ── 1. Departure overdue ──────────────────────────────────────────────
    const depGrace = cs?.departure_overdue_grace_minutes ?? 10;
    const depCutoff = new Date(now.getTime() - depGrace * 60_000).toISOString();

    const { data: overdueDepTrips } = await admin
      .from("trips")
      .select("id, company_id")
      .eq("company_id", company.id)
      .in("status", ["scheduled", "assigned", "awaiting_departure"])
      .lt("scheduled_departure_at", depCutoff)
      .not("scheduled_departure_at", "is", null);

    for (const trip of overdueDepTrips ?? []) {
      await upsertAlert({
        company_id: trip.company_id,
        alert_type: "departure_overdue",
        severity: "warning",
        title: "Departure Overdue",
        description: `Trip has not departed ${depGrace} minutes past scheduled time.`,
        trip_id: trip.id,
        dedupe_key: `departure_overdue:${trip.id}`,
      });
    }

    // ── 2. Arrival overdue ────────────────────────────────────────────────
    const arrThreshold = cs?.arrival_overdue_threshold_minutes ?? 15;
    const arrCutoff = new Date(now.getTime() - arrThreshold * 60_000).toISOString();

    const { data: overdueArrTrips } = await admin
      .from("trips")
      .select("id, company_id")
      .eq("company_id", company.id)
      .eq("status", "in_progress")
      .lt("scheduled_arrival_at", arrCutoff)
      .not("scheduled_arrival_at", "is", null);

    for (const trip of overdueArrTrips ?? []) {
      await upsertAlert({
        company_id: trip.company_id,
        alert_type: "arrival_overdue",
        severity: "critical",
        title: "Arrival Overdue",
        description: `In-progress trip has exceeded expected arrival by ${arrThreshold} minutes.`,
        trip_id: trip.id,
        dedupe_key: `arrival_overdue:${trip.id}`,
      });
    }

    // ── 3. GPS stale — active sessions with no recent position ────────────
    const staleThreshold = cs?.gps_stale_threshold_seconds ?? 300;
    const staleCutoff = new Date(now.getTime() - staleThreshold * 1000).toISOString();

    const { data: activeSessions } = await admin
      .from("gps_sessions")
      .select("id, vehicle_id, driver_id, trip_id")
      .eq("company_id", company.id)
      .eq("status", "active");

    for (const session of activeSessions ?? []) {
      const { data: pos } = await admin
        .from("vehicle_positions")
        .select("captured_at, is_backfilled")
        .eq("vehicle_id", session.vehicle_id)
        .maybeSingle();

      const isStale = !pos || pos.is_backfilled || new Date(pos.captured_at).toISOString() < staleCutoff;
      if (isStale) {
        await upsertAlert({
          company_id: company.id,
          alert_type: "gps_stale",
          severity: "warning",
          title: "GPS Signal Stale",
          description: `No live GPS update received for more than ${Math.round(staleThreshold / 60)} minutes.`,
          vehicle_id: session.vehicle_id,
          driver_id: session.driver_id ?? null,
          trip_id: session.trip_id ?? null,
          dedupe_key: `gps_stale:${session.vehicle_id}`,
        });
      } else {
        await admin
          .from("alerts")
          .update({ status: "auto_resolved", resolved_at: now.toISOString() })
          .eq("company_id", company.id)
          .eq("dedupe_key", `gps_stale:${session.vehicle_id}`)
          .eq("status", "open");
      }
    }

    // ── 4. Unassigned trips approaching departure ─────────────────────────
    const soon = new Date(now.getTime() + 30 * 60_000).toISOString();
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

  // Auto-resolve departure_overdue / unassigned_trip for departed or cancelled trips
  const { data: departedTrips } = await admin
    .from("trips")
    .select("id")
    .in("status", ["in_progress", "arrived", "completed", "cancelled"]);

  for (const trip of departedTrips ?? []) {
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

  // Auto-resolve arrival_overdue for arrived / completed / cancelled trips
  const { data: finishedTrips } = await admin
    .from("trips")
    .select("id")
    .in("status", ["arrived", "completed", "cancelled"]);

  for (const trip of finishedTrips ?? []) {
    await admin
      .from("alerts")
      .update({ status: "auto_resolved", resolved_at: now.toISOString() })
      .eq("dedupe_key", `arrival_overdue:${trip.id}`)
      .eq("status", "open");
  }

  return json(200, {
    created: created.length,
    skipped: skipped.length,
    created_keys: created,
  });
});
