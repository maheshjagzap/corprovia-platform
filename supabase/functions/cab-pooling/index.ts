// cab-pooling — Smart Cab Pooling matching engine & Admin assignment confirmation.
// Actions:
//   - generate_proposals: finds compatible pending cab_requests and writes pooling_proposals.
//   - approve_proposal: Admin confirms vehicle (+ optional driver), validates capacity & overlaps,
//     creates trip + trip_employees (+ trip_assignments if driver selected), updates cab_requests & audit_log.
//   - reject_proposal: rejects proposal and restores pending cab_requests.

import { createClient } from "jsr:@supabase/supabase-js@2";
import { buildPoolingProposals, type EligibleCab, type PoolableRequest } from "./logic.ts";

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
  const actorId = userData.user.id;

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json(400, { error: "invalid_body" });
  }

  const action = body.action;
  const companyId = typeof body.company_id === "string" ? body.company_id : "";
  if (!/^[0-9a-fA-F-]{36}$/.test(companyId)) return json(400, { error: "company_required" });

  const [{ data: canManageTrips }, { data: canManageEmployees }] = await Promise.all([
    admin.rpc("has_company_permission_for", {
      p_user: actorId,
      p_company: companyId,
      p_area: "trips",
      p_action: "manage",
    }),
    admin.rpc("has_company_permission_for", {
      p_user: actorId,
      p_company: companyId,
      p_area: "employees",
      p_action: "manage",
    }),
  ]);

  if (!canManageTrips && !canManageEmployees) {
    return json(403, { error: "permission_denied" });
  }

  if (action === "generate_proposals") {
    const [{ data: reqRows, error: reqErr }, { data: cabRows, error: cabErr }] = await Promise.all([
      admin
        .from("cab_requests")
        .select("*, employees!inner(name)")
        .eq("company_id", companyId)
        .eq("status", "pending")
        .order("requested_departure_at", { ascending: true })
        .limit(200),
      admin
        .from("vehicles")
        .select("id, registration, capacity")
        .eq("company_id", companyId)
        .eq("vehicle_type", "cab")
        .eq("status", "active"),
    ]);

    if (reqErr || cabErr) {
      return json(500, { error: (reqErr || cabErr)!.message });
    }

    const poolable: PoolableRequest[] = (reqRows ?? []).map((r: any) => ({
      id: r.id,
      employee_id: r.employee_id,
      employee_name: r.employees?.name ?? "Employee",
      pickup_latitude: r.pickup_latitude,
      pickup_longitude: r.pickup_longitude,
      pickup_address: r.pickup_address,
      destination_latitude: r.destination_latitude,
      destination_longitude: r.destination_longitude,
      destination_address: r.destination_address,
      requested_departure_at: r.requested_departure_at,
      latest_arrival_at: r.latest_arrival_at,
      passenger_count: r.passenger_count,
      shared_ride_preference: r.shared_ride_preference,
      max_detour_minutes: r.max_detour_minutes,
      status: r.status,
    }));

    const cabs: EligibleCab[] = (cabRows ?? []).map((c: any) => ({
      id: c.id,
      registration: c.registration,
      capacity: c.capacity ?? 4,
    }));

    const groups = buildPoolingProposals(poolable, cabs);
    const createdIds: string[] = [];

    for (const g of groups) {
      const { data: inserted, error: insErr } = await admin
        .from("pooling_proposals")
        .insert({
          company_id: companyId,
          trip_id: null,
          request_ids: g.request_ids,
          total_passengers: g.total_passengers,
          estimated_detour_minutes: g.estimated_detour_minutes,
          estimated_arrival_at: g.estimated_arrival_at,
          proposed_vehicle_id: g.proposed_vehicle_id,
          proposed_pickup_sequence: g.proposed_pickup_sequence,
          matching_explanation: g.matching_explanation,
          status: "pending",
          expires_at: new Date(Date.now() + 2 * 3_600_000).toISOString(),
        })
        .select("id")
        .single();

      if (insErr || !inserted) continue;
      createdIds.push(inserted.id);

      await admin
        .from("cab_requests")
        .update({ status: "matched", employee_acceptance_status: "pending" })
        .eq("company_id", companyId)
        .in("id", g.request_ids);
    }

    await admin.from("audit_log").insert({
      actor: actorId,
      company_id: companyId,
      action: "cab_pooling.generated",
      entity: "pooling_proposals",
      details: { proposals_created: createdIds.length },
    });

    return json(200, { proposals_created: createdIds.length, proposal_ids: createdIds });
  }

  if (action === "approve_proposal") {
    if (!canManageTrips) {
      return json(403, { error: "trips_manage_permission_required", message: "Approving final trip assignments requires trips manage permission." });
    }
    const proposalId = typeof body.proposal_id === "string" ? body.proposal_id : "";
    const vehicleId = typeof body.vehicle_id === "string" ? body.vehicle_id : "";
    const driverId = typeof body.driver_id === "string" && body.driver_id ? body.driver_id : null;
    const adminNotes = typeof body.admin_notes === "string" ? body.admin_notes.trim() || null : null;

    if (!proposalId || !vehicleId) {
      return json(400, { error: "proposal_id and vehicle_id required" });
    }

    const { data: proposal } = await admin
      .from("pooling_proposals")
      .select("*")
      .eq("id", proposalId)
      .eq("company_id", companyId)
      .maybeSingle();

    if (!proposal) return json(404, { error: "proposal_not_found" });
    if (!["pending", "partial"].includes(proposal.status)) {
      return json(409, { error: "proposal_not_pending", message: "Proposal has already been processed." });
    }

    const { data: vehicle } = await admin
      .from("vehicles")
      .select("id, registration, capacity, status")
      .eq("id", vehicleId)
      .eq("company_id", companyId)
      .maybeSingle();

    if (!vehicle) return json(404, { error: "vehicle_not_found" });
    if (vehicle.status !== "active") {
      return json(409, { error: "vehicle_not_active", message: `Vehicle ${vehicle.registration} is ${vehicle.status}.` });
    }
    if (vehicle.capacity != null && proposal.total_passengers > vehicle.capacity) {
      return json(409, {
        error: "capacity_exceeded",
        message: `Vehicle ${vehicle.registration} has ${vehicle.capacity} seats, cannot fit ${proposal.total_passengers} passengers.`,
      });
    }

    const { data: reqRows } = await admin
      .from("cab_requests")
      .select("*")
      .eq("company_id", companyId)
      .in("id", proposal.request_ids);

    const reqList = reqRows ?? [];
    if (reqList.length === 0) return json(400, { error: "no_requests_in_proposal" });

    // Never combine declined or private_only requests
    if (reqList.some((r: any) => r.shared_ride_preference === "private_only" || r.employee_acceptance_status === "declined")) {
      return json(409, {
        error: "incompatible_request",
        message: "Proposal contains a private_only or employee-declined request.",
      });
    }

    const depIso = reqList
      .map((r: any) => r.requested_departure_at)
      .sort()[0];
    const arrIso = proposal.estimated_arrival_at ?? new Date(Date.parse(depIso) + 3_600_000).toISOString();

    if (driverId) {
      const { data: driver } = await admin
        .from("drivers")
        .select("id, status, name")
        .eq("id", driverId)
        .eq("company_id", companyId)
        .maybeSingle();
      if (!driver || driver.status !== "active") {
        return json(409, { error: "driver_not_active", message: "Selected driver is not active." });
      }
    }

    const firstReq = reqList[0] as any;
    const { data: createdTrip, error: tripErr } = await admin
      .from("trips")
      .insert({
        company_id: companyId,
        trip_type: "ad_hoc",
        shift_name: "Pooled Cab",
        status: driverId ? "assigned" : "scheduled",
        scheduled_departure_at: depIso,
        scheduled_arrival_at: arrIso,
        origin_label: firstReq.pickup_address ?? "Shared Pickup",
        destination_label: firstReq.destination_address ?? "Shared Destination",
        notes: adminNotes ?? `Smart Cab Pooling (${reqList.length} requests, ${proposal.total_passengers} pax)`,
      })
      .select("id")
      .single();

    if (tripErr || !createdTrip) {
      return json(500, { error: "trip_create_failed", detail: tripErr?.message });
    }

    if (driverId) {
      const { error: assignErr } = await admin.from("trip_assignments").insert({
        company_id: companyId,
        trip_id: createdTrip.id,
        vehicle_id: vehicleId,
        driver_id: driverId,
        during: `[${depIso},${arrIso})`,
        status: "active",
        assigned_by: actorId,
      });

      if (assignErr) {
        await admin.from("trips").delete().eq("id", createdTrip.id);
        return json(409, {
          error: "assignment_conflict",
          message:
            assignErr.code === "23P01"
              ? "Vehicle or driver already has an overlapping active assignment in this time window."
              : assignErr.message,
        });
      }
    }

    const employeeRows = reqList.map((r: any) => ({
      company_id: companyId,
      trip_id: createdTrip.id,
      employee_id: r.employee_id,
      pickup_stop_id: r.pickup_stop_id ?? null,
      dropoff_stop_id: r.destination_stop_id ?? null,
      status: "assigned",
    }));
    await admin.from("trip_employees").insert(employeeRows);

    await admin
      .from("cab_requests")
      .update({
        status: "confirmed",
        allocated_trip_id: createdTrip.id,
        allocated_at: new Date().toISOString(),
        admin_notes: adminNotes,
      })
      .eq("company_id", companyId)
      .in("id", proposal.request_ids);

    await admin
      .from("pooling_proposals")
      .update({
        status: "accepted",
        trip_id: createdTrip.id,
        proposed_vehicle_id: vehicleId,
        reviewed_by: actorId,
        reviewed_at: new Date().toISOString(),
        admin_notes: adminNotes,
      })
      .eq("id", proposalId);

    await admin.from("audit_log").insert({
      actor: actorId,
      company_id: companyId,
      action: "cab_pooling.approved",
      entity: "pooling_proposals",
      entity_id: proposalId,
      details: { trip_id: createdTrip.id, vehicle_id: vehicleId, driver_id: driverId, request_ids: proposal.request_ids },
    });

    return json(200, { trip_id: createdTrip.id, status: driverId ? "assigned" : "scheduled" });
  }

  if (action === "reject_proposal") {
    const proposalId = typeof body.proposal_id === "string" ? body.proposal_id : "";
    const reason = typeof body.reason === "string" ? body.reason.trim() || null : null;
    if (!proposalId) return json(400, { error: "proposal_id_required" });

    const { data: proposal } = await admin
      .from("pooling_proposals")
      .select("*")
      .eq("id", proposalId)
      .eq("company_id", companyId)
      .maybeSingle();
    if (!proposal) return json(404, { error: "proposal_not_found" });

    await admin
      .from("pooling_proposals")
      .update({
        status: "rejected",
        reviewed_by: actorId,
        reviewed_at: new Date().toISOString(),
        admin_notes: reason,
      })
      .eq("id", proposalId);

    await admin
      .from("cab_requests")
      .update({ status: "pending", employee_acceptance_status: "not_required" })
      .eq("company_id", companyId)
      .in("id", proposal.request_ids)
      .eq("status", "matched");

    await admin.from("audit_log").insert({
      actor: actorId,
      company_id: companyId,
      action: "cab_pooling.rejected",
      entity: "pooling_proposals",
      entity_id: proposalId,
      details: { reason },
    });

    return json(200, { status: "rejected" });
  }

  return json(400, { error: "unknown_action" });
});
