// trip-events — records departure, arrival and other trip events securely.
// Validates company membership and trips manage permission (or assigned driver).
// Writes to trip_events (append-only) and updates trip.status.
// Admin corrections capture previous value, reason and write to audit_log.

import { createClient } from "jsr:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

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

const VALID_EVENT_TYPES = ["departure", "arrival", "stop_arrival", "stop_departure", "note", "admin_correction"];
const VALID_SOURCES = ["driver", "geofence", "admin_correction", "system"];

const STATUS_TRANSITIONS: Record<string, string> = {
  departure: "in_progress",
  arrival: "arrived",
};

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json(405, { error: "method_not_allowed" });

  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) return json(401, { error: "missing_token" });

  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const secret = readSecretKey();
  if (!url || !secret) return json(500, { error: "server_misconfigured" });

  const admin = createClient(url, secret, { auth: { persistSession: false } });

  const { data: userData, error: userErr } = await admin.auth.getUser(authHeader.slice(7));
  if (userErr || !userData?.user) return json(401, { error: "invalid_token" });
  const userId = userData.user.id;

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json(400, { error: "invalid_body" });
  }

  const tripId = typeof body.trip_id === "string" ? body.trip_id : null;
  const eventType = typeof body.event_type === "string" ? body.event_type : null;
  const eventSource = typeof body.event_source === "string" ? body.event_source : null;
  const occurredAt = typeof body.occurred_at === "string" ? body.occurred_at : new Date().toISOString();
  const stopId = typeof body.stop_id === "string" ? body.stop_id : null;
  const latitude = typeof body.latitude === "number" ? body.latitude : null;
  const longitude = typeof body.longitude === "number" ? body.longitude : null;
  const notes = typeof body.notes === "string" ? body.notes.trim() || null : null;
  const correctionReason = typeof body.correction_reason === "string" ? body.correction_reason.trim() || null : null;

  if (!tripId) return json(400, { error: "trip_id required" });
  if (!eventType || !VALID_EVENT_TYPES.includes(eventType)) return json(400, { error: "invalid_event_type" });
  if (!eventSource || !VALID_SOURCES.includes(eventSource)) return json(400, { error: "invalid_event_source" });
  if (Number.isNaN(Date.parse(occurredAt))) return json(400, { error: "invalid_occurred_at" });

  const { data: trip } = await admin
    .from("trips")
    .select("id, company_id, status")
    .eq("id", tripId)
    .maybeSingle();
  if (!trip) return json(404, { error: "trip_not_found" });

  // Verify either an active member with trips manage permission, or the assigned driver.
  const { data: canManageTrips } = await admin.rpc("has_company_permission_for", {
    p_user: userId,
    p_company: trip.company_id,
    p_area: "trips",
    p_action: "manage",
  });

  if (!canManageTrips) {
    if (eventSource === "admin_correction") {
      return json(403, { error: "permission_denied" });
    }
    const { data: driver } = await admin
      .from("drivers")
      .select("id")
      .eq("user_id", userId)
      .eq("company_id", trip.company_id)
      .eq("status", "active")
      .maybeSingle();

    if (!driver || !["departure", "arrival", "stop_arrival", "stop_departure"].includes(eventType)) {
      return json(403, { error: "permission_denied" });
    }

    const { data: assignment } = await admin
      .from("trip_assignments")
      .select("id")
      .eq("trip_id", tripId)
      .eq("driver_id", driver.id)
      .eq("status", "active")
      .maybeSingle();

    if (!assignment) {
      return json(403, { error: "driver_not_assigned_to_trip" });
    }
  }

  if (trip.status === "cancelled") {
    return json(409, { error: "trip_cancelled", message: "Cannot record events on a cancelled trip." });
  }

  if (trip.status === "completed" && eventSource !== "admin_correction") {
    return json(409, {
      error: "trip_completed",
      message: "Completed trips require an authorized admin correction with a reason.",
    });
  }

  if (eventSource === "admin_correction" && (eventType === "admin_correction" || trip.status === "completed") && !correctionReason) {
    return json(400, {
      error: "correction_reason_required",
      message: "A reason is required for admin corrections.",
    });
  }

  let previousValue: Record<string, unknown> | null = null;
  if (eventSource === "admin_correction") {
    const { data: priorEvent } = await admin
      .from("trip_events")
      .select("id, event_type, occurred_at, event_source")
      .eq("trip_id", tripId)
      .eq("event_type", eventType)
      .order("occurred_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    previousValue = {
      trip_status: trip.status,
      prior_event: priorEvent ?? null,
      corrected_by: userId,
      reason: correctionReason,
    };
  }

  const { data: event, error: eventErr } = await admin
    .from("trip_events")
    .insert({
      company_id: trip.company_id,
      trip_id: tripId,
      stop_id: stopId,
      event_type: eventType,
      event_source: eventSource,
      occurred_at: occurredAt,
      latitude,
      longitude,
      actor: userId,
      previous_value: previousValue,
      correction_reason: correctionReason,
      notes,
    })
    .select("id")
    .single();

  if (eventErr) return json(500, { error: "event_insert_failed", detail: eventErr.message });

  const newStatus = STATUS_TRANSITIONS[eventType];
  if (newStatus && trip.status !== "cancelled" && trip.status !== "completed") {
    await admin.from("trips").update({ status: newStatus }).eq("id", tripId);
  }

  if (eventSource === "admin_correction") {
    await admin.from("audit_log").insert({
      actor: userId,
      company_id: trip.company_id,
      action: `trip_event.${eventType}`,
      entity: "trip_events",
      entity_id: event.id,
      details: {
        trip_id: tripId,
        event_type: eventType,
        occurred_at: occurredAt,
        correction_reason: correctionReason,
        previous_value: previousValue,
      },
    });
  }

  return json(200, { event_id: event.id, trip_status: newStatus ?? trip.status });
});
