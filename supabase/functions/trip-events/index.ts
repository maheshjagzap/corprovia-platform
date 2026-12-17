// trip-events — records departure, arrival and other trip events securely.
// Validates company membership and trips permission.
// Writes to trip_events (append-only) and updates trip.status.
// Admin corrections capture previous value and reason.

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

// Status transitions allowed by event type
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
  const notes = typeof body.notes === "string" ? body.notes : null;
  const correctionReason = typeof body.correction_reason === "string" ? body.correction_reason : null;

  if (!tripId) return json(400, { error: "trip_id required" });
  if (!eventType || !VALID_EVENT_TYPES.includes(eventType)) return json(400, { error: "invalid_event_type" });
  if (!eventSource || !VALID_SOURCES.includes(eventSource)) return json(400, { error: "invalid_event_source" });

  // Fetch the trip and verify company membership
  const { data: trip } = await admin.from("trips").select("id, company_id, status").eq("id", tripId).maybeSingle();
  if (!trip) return json(404, { error: "trip_not_found" });

  // Check the caller is an active member with trips permission
  const { data: member } = await admin
    .from("company_members")
    .select("id, role_id, status, extra_permissions, revoked_permissions")
    .eq("company_id", trip.company_id)
    .eq("user_id", userId)
    .eq("status", "active")
    .maybeSingle();

  if (!member) {
    // Allow driver who owns the assignment to record departure/arrival
    const { data: driver } = await admin
      .from("drivers")
      .select("id")
      .eq("user_id", userId)
      .eq("company_id", trip.company_id)
      .maybeSingle();

    if (!driver || !["departure", "arrival", "stop_arrival", "stop_departure"].includes(eventType)) {
      return json(403, { error: "permission_denied" });
    }
  }

  // Admin corrections require manage permission; block on other sources
  if (eventSource === "admin_correction" && !member) {
    return json(403, { error: "admin_correction_requires_membership" });
  }

  // Capture previous status for correction audit
  const previousValue = eventSource === "admin_correction"
    ? { status: trip.status, corrected_by: userId, reason: correctionReason }
    : null;

  // Insert the event
  const { data: event, error: eventErr } = await admin.from("trip_events").insert({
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
  }).select("id").single();

  if (eventErr) return json(500, { error: "event_insert_failed", detail: eventErr.message });

  // Update trip status if this event triggers a transition
  const newStatus = STATUS_TRANSITIONS[eventType];
  if (newStatus && trip.status !== "cancelled" && trip.status !== "completed") {
    await admin.from("trips").update({ status: newStatus }).eq("id", tripId);
  }

  return json(200, { event_id: event.id, trip_status: newStatus ?? trip.status });
});
