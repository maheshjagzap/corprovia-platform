// assignment-checks — application-level pre-validation before the DB
// exclusion constraint fires. Returns clear errors instead of a 409 PG error.
// Used by the trips UI to show friendly conflict messages.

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

  const vehicleId = typeof body.vehicle_id === "string" ? body.vehicle_id : null;
  const driverId = typeof body.driver_id === "string" ? body.driver_id : null;
  const startTime = typeof body.start_time === "string" ? body.start_time : null;
  const endTime = typeof body.end_time === "string" ? body.end_time : null;
  const excludeTripId = typeof body.exclude_trip_id === "string" ? body.exclude_trip_id : null;
  const requestedCompanyId = typeof body.company_id === "string" ? body.company_id : null;

  if (!vehicleId || !driverId || !startTime || !endTime) {
    return json(400, { error: "vehicle_id, driver_id, start_time and end_time required" });
  }

  const reqStart = Date.parse(startTime);
  const reqEnd = Date.parse(endTime);
  if (Number.isNaN(reqStart) || Number.isNaN(reqEnd) || reqEnd <= reqStart) {
    return json(400, {
      error: "invalid_time_window",
      message: "Scheduled arrival must be after scheduled departure.",
    });
  }

  let companyId = requestedCompanyId;
  if (!companyId && excludeTripId) {
    const { data: tripRow } = await admin.from("trips").select("company_id").eq("id", excludeTripId).maybeSingle();
    companyId = tripRow?.company_id ?? null;
  }
  if (!companyId) {
    const { data: member } = await admin
      .from("company_members")
      .select("company_id")
      .eq("user_id", userId)
      .eq("status", "active")
      .limit(1)
      .maybeSingle();
    companyId = member?.company_id ?? null;
  }

  if (!companyId) return json(403, { error: "no_active_membership" });

  const { data: canManageTrips } = await admin.rpc("has_company_permission_for", {
    p_user: userId,
    p_company: companyId,
    p_area: "trips",
    p_action: "manage",
  });
  if (!canManageTrips) return json(403, { error: "permission_denied" });

  const conflicts: Array<{ resource: string; conflict_trip_id: string; during: string }> = [];

  const { data: vehicleConflicts } = await admin
    .from("trip_assignments")
    .select("trip_id, during")
    .eq("company_id", companyId)
    .eq("vehicle_id", vehicleId)
    .eq("status", "active")
    .neq("trip_id", excludeTripId ?? "00000000-0000-0000-0000-000000000000");

  for (const a of vehicleConflicts ?? []) {
    const during = a.during as string;
    const match = during.match(/[\[\(](.+),(.+)[\]\)]/);
    if (match) {
      const aStart = new Date(match[1].replace(/"/g, "").trim()).getTime();
      const aEnd = new Date(match[2].replace(/"/g, "").trim()).getTime();
      if (reqStart < aEnd && reqEnd > aStart) {
        conflicts.push({ resource: "vehicle", conflict_trip_id: a.trip_id, during: a.during as string });
      }
    }
  }

  const { data: driverConflicts } = await admin
    .from("trip_assignments")
    .select("trip_id, during")
    .eq("company_id", companyId)
    .eq("driver_id", driverId)
    .eq("status", "active")
    .neq("trip_id", excludeTripId ?? "00000000-0000-0000-0000-000000000000");

  for (const a of driverConflicts ?? []) {
    const during = a.during as string;
    const match = during.match(/[\[\(](.+),(.+)[\]\)]/);
    if (match) {
      const aStart = new Date(match[1].replace(/"/g, "").trim()).getTime();
      const aEnd = new Date(match[2].replace(/"/g, "").trim()).getTime();
      if (reqStart < aEnd && reqEnd > aStart) {
        conflicts.push({ resource: "driver", conflict_trip_id: a.trip_id, during: a.during as string });
      }
    }
  }

  const { data: vehicle } = await admin
    .from("vehicles")
    .select("status, registration")
    .eq("id", vehicleId)
    .eq("company_id", companyId)
    .maybeSingle();
  const { data: driver } = await admin
    .from("drivers")
    .select("status, name")
    .eq("id", driverId)
    .eq("company_id", companyId)
    .maybeSingle();

  if (!vehicle) return json(404, { error: "vehicle_not_found_in_company" });
  if (!driver) return json(404, { error: "driver_not_found_in_company" });
  if (vehicle.status !== "active") {
    return json(409, { error: "vehicle_not_active", message: `Vehicle is ${vehicle.status}, not active.` });
  }
  if (driver.status !== "active") {
    return json(409, { error: "driver_not_active", message: `Driver is ${driver.status}, not active.` });
  }

  if (conflicts.length > 0) {
    return json(409, {
      error: "assignment_conflict",
      conflicts,
      message: `${conflicts.map(c => c.resource).join(" and ")} already assigned to another trip in this time window.`,
    });
  }

  return json(200, {
    ok: true,
    vehicle: { id: vehicleId, registration: vehicle.registration, status: vehicle.status },
    driver: { id: driverId, name: driver.name, status: driver.status },
  });
});
