// report-export — generates authorized CSV reports.
// Requires authenticated user with reports manage permission.
// Never exposes data from other companies.

import { createClient } from "jsr:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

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

function errorJson(status: number, message: string): Response {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

function toCsv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return "";
  const headers = Object.keys(rows[0]);
  const lines = [
    headers.join(","),
    ...rows.map((r) =>
      headers.map((h) => {
        const v = r[h] ?? "";
        const s = String(v).replace(/"/g, '""');
        return s.includes(",") || s.includes("\n") || s.includes('"') ? `"${s}"` : s;
      }).join(",")
    ),
  ];
  return lines.join("\n");
}

function fmt(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return errorJson(405, "method_not_allowed");

  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) return errorJson(401, "missing_token");

  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const secret = readSecretKey();
  if (!url || !secret) return errorJson(500, "server_misconfigured");

  const admin = createClient(url, secret, { auth: { persistSession: false } });

  const { data: userData, error: userErr } = await admin.auth.getUser(authHeader.slice(7));
  if (userErr || !userData?.user) return errorJson(401, "invalid_token");

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return errorJson(400, "invalid_body");
  }

  const reportType = typeof body.report_type === "string" ? body.report_type : "";
  const dateFrom = typeof body.date_from === "string" ? body.date_from : null;
  const dateTo = typeof body.date_to === "string" ? body.date_to + "T23:59:59" : null;

  if (!["trips", "gps_sessions", "alerts"].includes(reportType)) {
    return errorJson(400, "invalid_report_type: use trips, gps_sessions or alerts");
  }

  // Resolve caller's company via membership
  const { data: member } = await admin
    .from("company_members")
    .select("company_id, roles!inner(key)")
    .eq("user_id", userData.user.id)
    .eq("status", "active")
    .maybeSingle();

  if (!member) return errorJson(403, "no_active_membership");

  // Check reports manage permission
  const { data: perm } = await admin
    .from("role_permissions")
    .select("actions")
    .eq("area_code", "reports")
    .eq("role_id", (await admin.from("company_members").select("role_id").eq("user_id", userData.user.id).eq("company_id", (member as any).company_id).single()).data?.role_id ?? "")
    .maybeSingle();

  if (!perm || !(perm.actions as string[]).includes("manage")) {
    return errorJson(403, "reports_manage_permission_required");
  }

  const companyId = (member as any).company_id as string;
  let rows: Record<string, unknown>[] = [];
  let filename = `corprovia-${reportType}`;

  if (reportType === "trips") {
    let q = admin.from("trips")
      .select("id, status, trip_type, shift_name, is_delayed, scheduled_departure_at, scheduled_arrival_at, routes(name)")
      .eq("company_id", companyId)
      .order("scheduled_departure_at", { ascending: false })
      .limit(10000);
    if (dateFrom) q = q.gte("scheduled_departure_at", dateFrom);
    if (dateTo) q = q.lte("scheduled_departure_at", dateTo);
    const { data, error } = await q;
    if (error) return errorJson(500, error.message);
    rows = (data ?? []).map((r: any) => ({
      "Route": r.routes?.name ?? "",
      "Type": r.trip_type,
      "Shift": r.shift_name ?? "",
      "Status": r.status,
      "Delayed": r.is_delayed ? "Yes" : "No",
      "Scheduled Departure": fmt(r.scheduled_departure_at),
      "Scheduled Arrival": fmt(r.scheduled_arrival_at),
    }));
    filename = `corprovia-trips-${dateFrom ?? "all"}`;
  }

  if (reportType === "gps_sessions") {
    let q = admin.from("gps_sessions")
      .select("id, status, started_at, ended_at, vehicles(registration), drivers(name)")
      .eq("company_id", companyId)
      .order("started_at", { ascending: false })
      .limit(10000);
    if (dateFrom) q = q.gte("started_at", dateFrom);
    if (dateTo) q = q.lte("started_at", dateTo);
    const { data, error } = await q;
    if (error) return errorJson(500, error.message);
    rows = (data ?? []).map((r: any) => ({
      "Vehicle": (r.vehicles as any)?.registration ?? "",
      "Driver": (r.drivers as any)?.name ?? "",
      "Status": r.status,
      "Started": fmt(r.started_at),
      "Ended": fmt(r.ended_at),
    }));
    filename = `corprovia-gps-${dateFrom ?? "all"}`;
  }

  if (reportType === "alerts") {
    let q = admin.from("alerts")
      .select("alert_type, severity, status, title, description, created_at, resolved_at")
      .eq("company_id", companyId)
      .order("created_at", { ascending: false })
      .limit(10000);
    if (dateFrom) q = q.gte("created_at", dateFrom);
    if (dateTo) q = q.lte("created_at", dateTo);
    const { data, error } = await q;
    if (error) return errorJson(500, error.message);
    rows = (data ?? []).map((r) => ({
      "Type": r.alert_type.replace(/_/g, " "),
      "Severity": r.severity,
      "Status": r.status,
      "Title": r.title,
      "Description": r.description ?? "",
      "Created": fmt(r.created_at),
      "Resolved": fmt(r.resolved_at),
    }));
    filename = `corprovia-alerts-${dateFrom ?? "all"}`;
  }

  const csv = toCsv(rows);
  const csvDate = new Date().toISOString().slice(0, 10);

  return new Response(csv, {
    status: 200,
    headers: {
      ...CORS,
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}-${csvDate}.csv"`,
    },
  });
});
