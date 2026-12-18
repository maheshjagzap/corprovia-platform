// admin-members — lists and updates company admin memberships safely.
// Clients are read-only on `company_members` (0002b); role changes, custom
// permissions, and suspension/activation go through here with permission checks,
// last-active-owner enforcement, and audit logging.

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
  if (!/^[0-9a-fA-F-]{36}$/.test(companyId)) {
    return json(400, { error: "company_required" });
  }

  if (action === "list") {
    const { data: canView } = await admin.rpc("has_company_permission_for", {
      p_user: actorId,
      p_company: companyId,
      p_area: "admin_users",
      p_action: "view",
    });
    if (!canView) return json(403, { error: "permission_denied" });

    const { data: members, error: mErr } = await admin
      .from("company_members")
      .select("*, roles(*)")
      .eq("company_id", companyId)
      .order("created_at");
    if (mErr) return json(500, { error: "list_failed", detail: mErr.message });

    const enriched = await Promise.all(
      (members ?? []).map(async (m: any) => {
        try {
          const { data: authRes } = await admin.auth.admin.getUserById(m.user_id);
          return {
            ...m,
            user_email: authRes?.user?.email ?? null,
            user_phone: authRes?.user?.phone ?? null,
          };
        } catch {
          return { ...m, user_email: null, user_phone: null };
        }
      }),
    );

    return json(200, { members: enriched });
  }

  if (action === "update_member") {
    const { data: canManage } = await admin.rpc("has_company_permission_for", {
      p_user: actorId,
      p_company: companyId,
      p_area: "admin_users",
      p_action: "manage",
    });
    if (!canManage) return json(403, { error: "permission_denied" });

    const memberId = typeof body.member_id === "string" ? body.member_id : "";
    if (!/^[0-9a-fA-F-]{36}$/.test(memberId)) return json(400, { error: "member_required" });

    const { data: actorMember } = await admin
      .from("company_members")
      .select("id, role_id, roles!inner(key)")
      .eq("company_id", companyId)
      .eq("user_id", actorId)
      .eq("status", "active")
      .maybeSingle();
    if (!actorMember) return json(403, { error: "not_a_member" });

    const { data: target, error: tErr } = await admin
      .from("company_members")
      .select("*, roles!inner(id, key, name)")
      .eq("id", memberId)
      .eq("company_id", companyId)
      .maybeSingle();
    if (tErr || !target) return json(404, { error: "member_not_found" });

    const updates: Record<string, unknown> = {};
    const actorIsOwner = (actorMember as any).roles?.key === "company_owner";
    const targetIsOwner = (target as any).roles?.key === "company_owner";

    if (typeof body.status === "string") {
      if (!["active", "suspended"].includes(body.status)) {
        return json(400, { error: "invalid_status" });
      }
      if (target.user_id === actorId && body.status === "suspended") {
        return json(400, { error: "cannot_suspend_self", message: "You cannot suspend your own account." });
      }
      if (targetIsOwner && !actorIsOwner) {
        return json(403, { error: "owner_protection", message: "Only a Company Owner can modify another Company Owner." });
      }
      updates.status = body.status;
    }

    if (typeof body.role_key === "string" && body.role_key) {
      const { data: newRole } = await admin
        .from("roles")
        .select("id, key, name")
        .eq("key", body.role_key)
        .maybeSingle();
      if (!newRole) return json(400, { error: "invalid_role" });
      if ((newRole.key === "company_owner" || targetIsOwner) && !actorIsOwner) {
        return json(403, {
          error: "owner_role_not_assignable",
          message: "Only a Company Owner can assign or change the Company Owner role.",
        });
      }
      updates.role_id = newRole.id;
    }

    const { data: validAreas } = await admin.from("permission_areas").select("code");
    const areaSet = new Set((validAreas ?? []).map((a: { code: string }) => a.code));

    if (Array.isArray(body.extra_permissions)) {
      const extra = [...new Set(body.extra_permissions.filter((x): x is string => typeof x === "string"))];
      for (const area of extra) {
        if (!areaSet.has(area)) return json(400, { error: "invalid_permission_area", area });
        const { data: actorHasArea } = await admin.rpc("has_company_permission_for", {
          p_user: actorId,
          p_company: companyId,
          p_area: area,
          p_action: "manage",
        });
        if (!actorHasArea) {
          return json(403, { error: "extra_permission_not_allowed", message: `Cannot grant permission area: ${area}` });
        }
      }
      updates.extra_permissions = extra;
    }

    if (Array.isArray(body.revoked_permissions)) {
      const revoked = [...new Set(body.revoked_permissions.filter((x): x is string => typeof x === "string"))];
      for (const area of revoked) {
        if (!areaSet.has(area)) return json(400, { error: "invalid_permission_area", area });
      }
      if (target.user_id === actorId && revoked.includes("admin_users")) {
        return json(400, { error: "cannot_revoke_own_admin", message: "You cannot revoke your own admin_users access." });
      }
      updates.revoked_permissions = revoked;
    }

    if (Object.keys(updates).length === 0) {
      return json(400, { error: "no_changes" });
    }

    const { data: updated, error: updErr } = await admin
      .from("company_members")
      .update(updates)
      .eq("id", memberId)
      .eq("company_id", companyId)
      .select("*, roles(*)")
      .single();

    if (updErr) {
      if (updErr.message.includes("at least one active company owner")) {
        return json(400, {
          error: "last_owner_required",
          message: "Company must retain at least one active Company Owner.",
        });
      }
      return json(500, { error: "update_failed", detail: updErr.message });
    }

    await admin.from("audit_log").insert({
      actor: actorId,
      company_id: companyId,
      action: "member.updated",
      entity: "company_members",
      entity_id: memberId,
      details: {
        before: {
          role_id: target.role_id,
          status: target.status,
          extra_permissions: target.extra_permissions,
          revoked_permissions: target.revoked_permissions,
        },
        after: {
          role_id: updated.role_id,
          status: updated.status,
          extra_permissions: updated.extra_permissions,
          revoked_permissions: updated.revoked_permissions,
        },
      },
    });

    return json(200, { member: updated });
  }

  return json(400, { error: "unknown_action" });
});
