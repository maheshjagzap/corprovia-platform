// Edge Function: admin-invitations
// Actions (POST):
//   { action: "create",  company_id, role_key, email?, mobile?, extra_permissions?, ttl_minutes? }
//   { action: "revoke",  invitation_id, reason? }
//   { action: "accept",  token }
// Security model:
//   - verify_jwt stays true in config.toml: the platform rejects requests whose Authorization
//     header is not a valid user JWT before this handler runs. Publishable keys travel on the
//     apikey header, which verify_jwt does not inspect, so keeping it true adds a free first
//     gate and conflicts with nothing. The handler still performs its own auth.getUser check,
//     so the platform gate is defense in depth, never the only check.
//   - SUPABASE_URL and the secret keys are injected by the platform; secrets named SUPABASE_*
//     cannot be set manually (reserved prefix). We read the new-style SUPABASE_SECRET_KEYS map
//     and fall back to legacy SUPABASE_SECRET_KEY / SUPABASE_SERVICE_ROLE_KEY.
//   - The verified user id/email/phone are the ONLY trusted identity inputs and are passed to
//     RPCs as parameters; nothing identity-related is read from the request body.
//   - company_id and role_key are selectors re-validated inside rpc_create_invitation against
//     the actor's membership, admin_users permission and manageable permission areas.
//   - Accept identity matching (including email/phone *_confirmed_at enforcement) happens in
//     rpc_accept_invitation against auth.users; this handler passes only the token hash and the
//     verified user id.
//   - Audit rows for create/revoke/accept are written inside the RPC transactions.
//   - The raw invitation token appears exactly once, in the create response. It is never
//     stored, logged, echoed in errors, or written to audit details.

import { createClient } from "jsr:@supabase/supabase-js@2";
import { generateInviteToken, hashToken, validateCreateBody } from "./logic.ts";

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

/** Resolve the privileged key from platform-injected variables (new key regime first, legacy fallback). */
function readSecretKey(): string | null {
  const keysJson = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (keysJson) {
    try {
      const keys = JSON.parse(keysJson) as Record<string, string>;
      if (keys?.default) return keys.default;
    } catch {
      // fall through to legacy names
    }
  }
  return Deno.env.get("SUPABASE_SECRET_KEY") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? null;
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json(405, { error: "method_not_allowed" });

  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) return json(401, { error: "missing_token" });

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const secretKey = readSecretKey();
  if (!supabaseUrl || !secretKey) return json(500, { error: "server_misconfigured" });

  const admin = createClient(supabaseUrl, secretKey, { auth: { persistSession: false } });

  // Verified identity — the single trust anchor for every path below.
  const { data: userData, error: userError } = await admin.auth.getUser(authHeader.slice(7));
  if (userError || !userData?.user) return json(401, { error: "invalid_token" });
  const user = userData.user;

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json(400, { error: "invalid_body" });
  }

  const action = body?.action;

  if (action === "create") {
    const parsed = validateCreateBody(body ?? {});
    if (parsed.error) return json(400, { error: parsed.error });

    const rawToken = generateInviteToken();
    const tokenHash = await hashToken(rawToken);

    const { data, error } = await admin.rpc("rpc_create_invitation", {
      p_actor: user.id,
      p_company: parsed.company_id,
      p_email: parsed.email ?? null,
      p_mobile: parsed.mobile ?? null,
      p_role_key: parsed.role_key,
      p_extra: parsed.extra_permissions ?? [],
      p_token_hash: tokenHash,
      p_ttl_minutes: parsed.ttl_minutes ?? 10080,
    });
    if (error) return json(500, { error: "rpc_failed", detail: error.message });
    const result = data as Record<string, unknown> | null;
    if (!result || result.error) return json(400, { error: result?.error ?? "rpc_failed" });

    // Raw token returned exactly once; never logged or persisted.
    return json(200, {
      invitation_id: result.invitation_id,
      expires_at: result.expires_at,
      invite_token: rawToken,
    });
  }

  if (action === "revoke") {
    const invitation_id = typeof body.invitation_id === "string" ? body.invitation_id : "";
    if (!/^[0-9a-fA-F-]{36}$/.test(invitation_id)) return json(400, { error: "invitation_required" });
    const reason = typeof body.reason === "string" ? body.reason : null;

    const { data, error } = await admin.rpc("rpc_revoke_invitation", {
      p_actor: user.id,
      p_invitation: invitation_id,
      p_reason: reason,
    });
    if (error) return json(500, { error: "rpc_failed", detail: error.message });
    const result = data as Record<string, unknown> | null;
    if (!result || result.error) return json(400, { error: result?.error ?? "rpc_failed" });
    return json(200, { invitation_id: result.invitation_id, status: result.status });
  }

  if (action === "accept") {
    const token = typeof body.token === "string" ? body.token : "";
    if (!token) return json(400, { error: "token_required" });
    const tokenHash = await hashToken(token);

    // Identity (email/phone and their confirmation flags) is resolved inside the RPC from
    // auth.users; only the verified user id travels with the call.
    const { data, error } = await admin.rpc("rpc_accept_invitation", {
      p_token_hash: tokenHash,
      p_user: user.id,
    });
    if (error) return json(500, { error: "rpc_failed", detail: error.message });
    const result = data as Record<string, unknown> | null;
    if (!result || result.error) return json(400, { error: result?.error ?? "rpc_failed" });
    return json(200, {
      member_id: result.member_id,
      company_id: result.company_id,
      role_key: result.role_key,
    });
  }

  return json(400, { error: "unknown_action" });
});
