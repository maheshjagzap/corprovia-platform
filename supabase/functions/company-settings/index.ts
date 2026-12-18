// company-settings — securely updates company profile and operational GPS thresholds.
// Clients are read-only on `companies` and `company_settings` (0002b); all mutations
// go through this Edge Function with explicit permission checks and audit logging.

import { createClient } from "jsr:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

function readSecretKey(): string | null {
  const keysJson = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (keysJson) {
    try {
      const k = JSON.parse(keysJson) as Record<string, string>;
      if (k?.default) return k.default;
    } catch { /* fall through */ }
  }
  return Deno.env.get("SUPABASE_SECRET_KEY") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? null;
}

function isValidTimeZone(tz: string): boolean {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json(405, { error: "method_not_allowed" });

  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) return json(401, { error: "missing_token" });

  const url = Deno.env.get("SUPABASE_URL");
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

  const action = body.action;
  const companyId = typeof body.company_id === "string" ? body.company_id : "";
  if (!/^[0-9a-fA-F-]{36}$/.test(companyId)) {
    return json(400, { error: "company_required" });
  }

  const { data: allowed, error: permErr } = await admin.rpc("has_company_permission_for", {
    p_user: userId,
    p_company: companyId,
    p_area: "company_settings",
    p_action: "manage",
  });
  if (permErr) return json(500, { error: "permission_check_failed", detail: permErr.message });
  if (!allowed) return json(403, { error: "permission_denied" });

  if (action === "update_company") {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const timezone = typeof body.timezone === "string" ? body.timezone.trim() : "";
    if (!name) return json(400, { error: "company_name_required" });
    if (!timezone || !isValidTimeZone(timezone)) return json(400, { error: "invalid_timezone" });

    const { data: before } = await admin
      .from("companies")
      .select("id, name, timezone, status")
      .eq("id", companyId)
      .maybeSingle();
    if (!before) return json(404, { error: "company_not_found" });

    const { data: updated, error: updErr } = await admin
      .from("companies")
      .update({ name, timezone })
      .eq("id", companyId)
      .select("*")
      .single();
    if (updErr) return json(500, { error: "update_failed", detail: updErr.message });

    await admin.from("audit_log").insert({
      actor: userId,
      company_id: companyId,
      action: "company.updated",
      entity: "companies",
      entity_id: companyId,
      details: { before: { name: before.name, timezone: before.timezone }, after: { name, timezone } },
    });

    return json(200, { company: updated });
  }

  if (action === "update_settings") {
    const fields = {
      gps_live_tolerance_seconds: Number(body.gps_live_tolerance_seconds),
      gps_delayed_grace_seconds: Number(body.gps_delayed_grace_seconds),
      gps_stale_threshold_seconds: Number(body.gps_stale_threshold_seconds),
      route_corridor_meters: Number(body.route_corridor_meters),
      stop_geofence_radius_meters: Number(body.stop_geofence_radius_meters),
      stop_dwell_seconds: Number(body.stop_dwell_seconds),
      departure_overdue_grace_minutes: Number(body.departure_overdue_grace_minutes),
      arrival_overdue_threshold_minutes: Number(body.arrival_overdue_threshold_minutes),
    };

    for (const [key, value] of Object.entries(fields)) {
      if (!Number.isInteger(value) || value < 0) {
        return json(400, { error: "invalid_threshold", field: key });
      }
    }
    if (fields.gps_live_tolerance_seconds < 10) {
      return json(400, { error: "live_tolerance_too_low", message: "Live tolerance must be at least 10 seconds." });
    }
    if (fields.gps_stale_threshold_seconds < fields.gps_live_tolerance_seconds + fields.gps_delayed_grace_seconds) {
      return json(400, {
        error: "invalid_threshold_order",
        message: "Stale threshold must be greater than or equal to Live tolerance + Delayed grace.",
      });
    }
    if (fields.route_corridor_meters < 25 || fields.stop_geofence_radius_meters < 15) {
      return json(400, { error: "invalid_geofence_radius", message: "Corridor/geofence radii are too small." });
    }

    const { data: before } = await admin
      .from("company_settings")
      .select("*")
      .eq("company_id", companyId)
      .maybeSingle();

    const { data: updated, error: updErr } = await admin
      .from("company_settings")
      .upsert({ company_id: companyId, ...fields }, { onConflict: "company_id" })
      .select("*")
      .single();
    if (updErr) return json(500, { error: "update_failed", detail: updErr.message });

    await admin.from("audit_log").insert({
      actor: userId,
      company_id: companyId,
      action: "company_settings.updated",
      entity: "company_settings",
      entity_id: companyId,
      details: { before, after: updated },
    });

    return json(200, { settings: updated });
  }

  return json(400, { error: "unknown_action" });
});
