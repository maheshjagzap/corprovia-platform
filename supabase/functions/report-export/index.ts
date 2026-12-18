// report-export — generates authorized operational reports (JSON preview & CSV export).
// Checks reports view/manage permission via has_company_permission_for (respecting
// extra_permissions and revoked_permissions), formats dates in the company timezone,
// and audits every CSV export.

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

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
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

function fmt(iso: string | null, timeZone: string): string {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleString("en-GB", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  } catch {
    return iso;
  }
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

  const reportType = typeof body.report_type === "string" ? body.report_type : "";
  const format = body.format === "json" ? "json" : "csv";
  const dateFrom = typeof body.date_from === "string" && body.date_from ? body.date_from : null;
  const dateTo = typeof body.date_to === "string" && body.date_to ? `${body.date_to}T23:59:59.999Z` : null;
  const statusFilter = typeof body.status === "string" && body.status ? body.status : null;
  const requestedCompanyId = typeof body.company_id === "string" && body.company_id ? body.company_id : null;

  if (!["trips", "gps_sessions", "alerts", "utilization"].includes(reportType)) {
    return json(400, { error: "invalid_report_type: use trips, gps_sessions, alerts or utilization" });
  }

  let companyId = requestedCompanyId;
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

  // Preview requires 'view' (or 'manage'); CSV export requires 'manage'.
  const requiredAction = format === "csv" ? "manage" : "view";
  const { data: hasPerm } = await admin.rpc("has_company_permission_for", {
    p_user: userId,
    p_company: companyId,
    p_area: "reports",
    p_action: requiredAction,
  });
  const { data: hasManage } = requiredAction === "view"
    ? await admin.rpc("has_company_permission_for", {
        p_user: userId,
        p_company: companyId,
        p_area: "reports",
        p_action: "manage",
      })
    : { data: hasPerm };

  if (!hasPerm && !hasManage) {
    return json(403, {
      error: format === "csv" ? "reports_manage_permission_required" : "permission_denied",
    });
  }

  const { data: company } = await admin
    .from("companies")
    .select("timezone")
    .eq("id", companyId)
    .maybeSingle();
  const timeZone = company?.timezone || "UTC";

  let rows: Record<string, unknown>[] = [];
  let filename = `corprovia-${reportType}`;

  if (reportType === "trips") {
    let q = admin
      .from("trips")
      .select(`
        id, status, trip_type, shift_name, is_delayed,
        scheduled_departure_at, scheduled_arrival_at,
        routes(name),
        trip_assignments(vehicles(registration), drivers(name)),
        trip_events(event_type, occurred_at, event_source)
      `)
      .eq("company_id", companyId)
      .order("scheduled_departure_at", { ascending: false })
      .limit(10000);
    if (dateFrom) q = q.gte("scheduled_departure_at", dateFrom);
    if (dateTo) q = q.lte("scheduled_departure_at", dateTo);
    if (statusFilter) q = q.eq("status", statusFilter);
    const { data, error } = await q;
    if (error) return json(500, { error: error.message });

    rows = (data ?? []).map((r: any) => {
      const assignment = Array.isArray(r.trip_assignments) ? r.trip_assignments[0] : r.trip_assignments;
      const events = Array.isArray(r.trip_events) ? r.trip_events : [];
      const depEvent = events.find((e: any) => e.event_type === "departure");
      const arrEvent = events.find((e: any) => e.event_type === "arrival");
      const depDelayMin =
        depEvent?.occurred_at && r.scheduled_departure_at
          ? Math.round((new Date(depEvent.occurred_at).getTime() - new Date(r.scheduled_departure_at).getTime()) / 60000)
          : null;

      return {
        "Route": r.routes?.name ?? "—",
        "Vehicle": assignment?.vehicles?.registration ?? "Unassigned",
        "Driver": assignment?.drivers?.name ?? "Unassigned",
        "Type": r.trip_type,
        "Shift": r.shift_name ?? "—",
        "Status": r.status.replace(/_/g, " "),
        "Delayed": r.is_delayed ? "Yes" : "No",
        "Scheduled Departure": fmt(r.scheduled_departure_at, timeZone),
        "Actual Departure": fmt(depEvent?.occurred_at ?? null, timeZone),
        "Dep. Variance (min)": depDelayMin !== null ? String(depDelayMin) : "—",
        "Scheduled Arrival": fmt(r.scheduled_arrival_at, timeZone),
        "Actual Arrival": fmt(arrEvent?.occurred_at ?? null, timeZone),
      };
    });
    filename = `corprovia-trips-${dateFrom ?? "all"}`;
  }

  if (reportType === "gps_sessions") {
    let q = admin
      .from("gps_sessions")
      .select("id, status, started_at, ended_at, vehicles(registration), drivers(name)")
      .eq("company_id", companyId)
      .order("started_at", { ascending: false })
      .limit(10000);
    if (dateFrom) q = q.gte("started_at", dateFrom);
    if (dateTo) q = q.lte("started_at", dateTo);
    if (statusFilter) q = q.eq("status", statusFilter);
    const { data, error } = await q;
    if (error) return json(500, { error: error.message });

    rows = (data ?? []).map((r: any) => {
      const durationMin = r.ended_at
        ? Math.max(0, Math.round((new Date(r.ended_at).getTime() - new Date(r.started_at).getTime()) / 60000))
        : null;
      return {
        "Vehicle": (r.vehicles as any)?.registration ?? "—",
        "Driver": (r.drivers as any)?.name ?? "—",
        "Status": r.status,
        "Started": fmt(r.started_at, timeZone),
        "Ended": fmt(r.ended_at, timeZone),
        "Duration (min)": durationMin !== null ? String(durationMin) : "Active",
      };
    });
    filename = `corprovia-gps-${dateFrom ?? "all"}`;
  }

  if (reportType === "alerts") {
    let q = admin
      .from("alerts")
      .select("alert_type, severity, status, title, description, resolution_note, created_at, acknowledged_at, resolved_at")
      .eq("company_id", companyId)
      .order("created_at", { ascending: false })
      .limit(10000);
    if (dateFrom) q = q.gte("created_at", dateFrom);
    if (dateTo) q = q.lte("created_at", dateTo);
    if (statusFilter) q = q.eq("status", statusFilter);
    const { data, error } = await q;
    if (error) return json(500, { error: error.message });

    rows = (data ?? []).map((r) => ({
      "Type": r.alert_type.replace(/_/g, " "),
      "Severity": r.severity,
      "Status": r.status.replace(/_/g, " "),
      "Title": r.title,
      "Description": r.description ?? "",
      "Resolution Note": r.resolution_note ?? "",
      "Created": fmt(r.created_at, timeZone),
      "Acknowledged": fmt(r.acknowledged_at, timeZone),
      "Resolved": fmt(r.resolved_at, timeZone),
    }));
    filename = `corprovia-alerts-${dateFrom ?? "all"}`;
  }

  if (reportType === "utilization") {
    const { data: vehicles, error: vErr } = await admin
      .from("vehicles")
      .select("id, registration, fleet_number, vehicle_type, capacity, status")
      .eq("company_id", companyId)
      .order("registration");
    if (vErr) return json(500, { error: vErr.message });

    let aQuery = admin
      .from("trip_assignments")
      .select("vehicle_id, trips!inner(id, status, is_delayed, scheduled_departure_at)")
      .eq("company_id", companyId)
      .eq("status", "active");
    if (dateFrom) aQuery = aQuery.gte("trips.scheduled_departure_at", dateFrom);
    if (dateTo) aQuery = aQuery.lte("trips.scheduled_departure_at", dateTo);
    const { data: assignments, error: aErr } = await aQuery;
    if (aErr) return json(500, { error: aErr.message });

    const counts = new Map<string, { total: number; completed: number; delayed: number }>();
    for (const a of assignments ?? []) {
      const t = (a as any).trips;
      const cur = counts.get(a.vehicle_id) ?? { total: 0, completed: 0, delayed: 0 };
      cur.total += 1;
      if (t?.status === "completed") cur.completed += 1;
      if (t?.is_delayed) cur.delayed += 1;
      counts.set(a.vehicle_id, cur);
    }

    rows = (vehicles ?? []).map((v) => {
      const c = counts.get(v.id) ?? { total: 0, completed: 0, delayed: 0 };
      return {
        "Registration": v.registration,
        "Fleet No.": v.fleet_number ?? "—",
        "Type": v.vehicle_type,
        "Capacity": v.capacity != null ? String(v.capacity) : "—",
        "Vehicle Status": v.status,
        "Assigned Trips": String(c.total),
        "Completed Trips": String(c.completed),
        "Delayed Trips": String(c.delayed),
      };
    });
    filename = `corprovia-utilization-${dateFrom ?? "all"}`;
  }

  if (format === "json") {
    return json(200, { rows, timezone: timeZone, count: rows.length });
  }

  await admin.from("audit_log").insert({
    actor: userId,
    company_id: companyId,
    action: "report.exported",
    entity: "reports",
    details: {
      report_type: reportType,
      date_from: dateFrom,
      date_to: dateTo,
      status_filter: statusFilter,
      row_count: rows.length,
    },
  });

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
