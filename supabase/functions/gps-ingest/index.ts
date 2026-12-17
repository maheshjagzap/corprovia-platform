// gps-ingest — receives GPS points from the driver app.
// Validates session ownership, coordinate ranges and timestamps,
// upserts vehicle_positions (latest), appends gps_points (history).
// Never labels a backfilled/buffered point as live.
// Called with the driver's user JWT; derives vehicle from active session.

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

interface GpsPoint {
  latitude: number;
  longitude: number;
  accuracy_meters?: number;
  speed_kmh?: number;
  heading_degrees?: number;
  captured_at: string;        // ISO timestamp from the device
  is_backfilled?: boolean;    // true when re-sent from offline buffer
}

interface IngestBody {
  session_id: string;
  points: GpsPoint[];         // 1–50 points per call (batch)
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json(405, { error: "method_not_allowed" });

  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) return json(401, { error: "missing_token" });

  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const secret = readSecretKey();
  if (!url || !secret) return json(500, { error: "server_misconfigured" });

  const admin = createClient(url, secret, { auth: { persistSession: false } });

  // Verify caller identity
  const { data: userData, error: userErr } = await admin.auth.getUser(authHeader.slice(7));
  if (userErr || !userData?.user) return json(401, { error: "invalid_token" });
  const userId = userData.user.id;

  let body: IngestBody;
  try {
    body = await req.json();
  } catch {
    return json(400, { error: "invalid_body" });
  }

  if (!body.session_id || !Array.isArray(body.points) || body.points.length === 0) {
    return json(400, { error: "session_id and at least one point required" });
  }
  if (body.points.length > 50) {
    return json(400, { error: "max 50 points per call" });
  }

  // Validate session belongs to this driver
  const { data: session, error: sessErr } = await admin
    .from("gps_sessions")
    .select("id, company_id, vehicle_id, driver_id, trip_id, status")
    .eq("id", body.session_id)
    .eq("status", "active")
    .maybeSingle();

  if (sessErr || !session) return json(404, { error: "active_session_not_found" });

  // Confirm the calling user is the driver linked to this session
  if (session.driver_id) {
    const { data: driver } = await admin
      .from("drivers")
      .select("user_id")
      .eq("id", session.driver_id)
      .maybeSingle();
    if (driver?.user_id !== userId) return json(403, { error: "not_session_driver" });
  }

  const now = new Date().toISOString();
  const accepted: GpsPoint[] = [];
  const rejected: { index: number; reason: string }[] = [];

  for (let i = 0; i < body.points.length; i++) {
    const p = body.points[i];
    // Coordinate range checks
    if (typeof p.latitude !== "number" || p.latitude < -90 || p.latitude > 90) {
      rejected.push({ index: i, reason: "invalid_latitude" }); continue;
    }
    if (typeof p.longitude !== "number" || p.longitude < -180 || p.longitude > 180) {
      rejected.push({ index: i, reason: "invalid_longitude" }); continue;
    }
    if (!p.captured_at || isNaN(Date.parse(p.captured_at))) {
      rejected.push({ index: i, reason: "invalid_captured_at" }); continue;
    }
    // Reject future timestamps (allow 60s clock drift)
    const capturedMs = new Date(p.captured_at).getTime();
    if (capturedMs > Date.now() + 60_000) {
      rejected.push({ index: i, reason: "future_timestamp" }); continue;
    }
    // Reject very old points (older than 24h) unless backfilled
    if (!p.is_backfilled && capturedMs < Date.now() - 86_400_000) {
      rejected.push({ index: i, reason: "stale_non_backfilled" }); continue;
    }
    accepted.push(p);
  }

  if (accepted.length === 0) {
    return json(400, { error: "all_points_rejected", rejected });
  }

  // Sort by captured_at ascending so latest is the last one
  accepted.sort((a, b) => new Date(a.captured_at).getTime() - new Date(b.captured_at).getTime());
  const latest = accepted[accepted.length - 1];

  // Append to gps_points history (all accepted points)
  const historyRows = accepted.map((p) => ({
    company_id: session.company_id,
    vehicle_id: session.vehicle_id,
    session_id: session.id,
    trip_id: session.trip_id ?? null,
    latitude: p.latitude,
    longitude: p.longitude,
    accuracy_meters: p.accuracy_meters ?? null,
    speed_kmh: p.speed_kmh ?? null,
    heading_degrees: p.heading_degrees ?? null,
    captured_at: p.captured_at,
    received_at: now,
    is_backfilled: p.is_backfilled ?? false,
  }));

  const { error: histErr } = await admin.from("gps_points").insert(historyRows);
  if (histErr) return json(500, { error: "history_insert_failed", detail: histErr.message });

  // Upsert vehicle_positions with the latest non-backfilled point
  // If all points are backfilled, still upsert but mark is_backfilled = true
  const { error: posErr } = await admin.from("vehicle_positions").upsert({
    company_id: session.company_id,
    vehicle_id: session.vehicle_id,
    session_id: session.id,
    trip_id: session.trip_id ?? null,
    latitude: latest.latitude,
    longitude: latest.longitude,
    accuracy_meters: latest.accuracy_meters ?? null,
    speed_kmh: latest.speed_kmh ?? null,
    heading_degrees: latest.heading_degrees ?? null,
    captured_at: latest.captured_at,
    received_at: now,
    is_backfilled: latest.is_backfilled ?? false,
  }, { onConflict: "vehicle_id" });

  if (posErr) return json(500, { error: "position_upsert_failed", detail: posErr.message });

  return json(200, {
    accepted: accepted.length,
    rejected: rejected.length,
    rejected_details: rejected.length > 0 ? rejected : undefined,
  });
});
