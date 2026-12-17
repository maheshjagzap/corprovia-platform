// Pure helpers for admin-invitations. No I/O; unit-tested in
// supabase/tests/functions/admin-invitations.test.ts.

export const TOKEN_BYTES = 32; // 256-bit invitation tokens.

/** Cryptographically random URL-safe invitation token. Raw token exists only here and in the response. */
export function generateInviteToken(): string {
  const bytes = new Uint8Array(TOKEN_BYTES);
  crypto.getRandomValues(bytes);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** sha256 hex digest — the only value persisted for an invitation. */
export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Digits-only comparison for mobile identity matches. */
export function normalizeMobile(value: string | null | undefined): string {
  return (value ?? "").replace(/[^0-9]/g, "");
}

export function emailMatches(userEmail: string | null | undefined, invitedEmail: string): boolean {
  if (!userEmail) return false;
  return userEmail.trim().toLowerCase() === invitedEmail.trim().toLowerCase();
}

export function mobileMatches(userMobile: string | null | undefined, invitedMobile: string): boolean {
  const user = normalizeMobile(userMobile);
  const invited = normalizeMobile(invitedMobile);
  return user !== "" && user === invited;
}

/** Clamp caller-supplied TTL into the bounds enforced by rpc_create_invitation. */
export function clampTtlMinutes(input: unknown): number {
  const n = typeof input === "number" ? input : Number(input);
  if (!Number.isFinite(n)) return 10080;
  return Math.min(43200, Math.max(15, Math.round(n)));
}

/** Body-level validation before any RPC call. Company and role are selectors, never trust anchors. */
export function validateCreateBody(body: Record<string, unknown>): { error?: string; role_key?: string; company_id?: string; email?: string; mobile?: string; extra_permissions?: string[]; ttl_minutes?: number } {
  const company_id = typeof body.company_id === "string" ? body.company_id : "";
  if (!/^[0-9a-fA-F-]{36}$/.test(company_id)) return { error: "company_required" };
  const role_key = typeof body.role_key === "string" ? body.role_key : "";
  if (!/^[a-z0-9_]{2,40}$/.test(role_key)) return { error: "invalid_role" };
  const email = typeof body.email === "string" ? body.email.trim() : "";
  const mobile = typeof body.mobile === "string" ? body.mobile.trim() : "";
  if (!email && !mobile) return { error: "contact_required" };
  const extra_raw = Array.isArray(body.extra_permissions) ? body.extra_permissions : [];
  const extra = extra_raw.filter((x): x is string => typeof x === "string" && /^[a-z0-9_]{2,40}$/.test(x));
  if (extra.length !== extra_raw.length) return { error: "invalid_permission_area" };
  return { role_key, company_id, email: email || undefined, mobile: mobile || undefined, extra_permissions: extra, ttl_minutes: clampTtlMinutes(body.ttl_minutes) };
}
