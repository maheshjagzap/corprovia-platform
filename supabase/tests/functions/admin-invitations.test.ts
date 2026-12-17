// Deno tests for admin-invitations pure logic.
// Run from the repo root with Deno installed:
//   deno test --allow-net supabase/tests/functions/admin-invitations.test.ts
// (jsr:@supabase/supabase-js is only imported by index.ts; these tests exercise logic.ts,
//  so no network or secrets are required.)

import {
  clampTtlMinutes,
  emailMatches,
  generateInviteToken,
  hashToken,
  mobileMatches,
  normalizeMobile,
  validateCreateBody,
} from "../../functions/admin-invitations/logic.ts";
import { assert, assertEquals, assertNotEquals } from "jsr:@std/assert@1";

Deno.test("invite tokens are URL-safe, 43 chars, and never repeat across 200 draws", () => {
  const seen = new Set<string>();
  for (let i = 0; i < 200; i++) {
    const t = generateInviteToken();
    assertEquals(t.length, 43); // 32 bytes -> base64url without padding
    assert(!/[+/=]/.test(t));
    seen.add(t);
  }
  assertEquals(seen.size, 200);
});

Deno.test("hashToken produces the known sha256 hex digest of 'abc'", async () => {
  const hex = await hashToken("abc");
  assertEquals(hex, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  assertEquals(hex.length, 64);
});

Deno.test("emailMatches is case- and whitespace-insensitive but never matches null", () => {
  assert(emailMatches(" Admin@Example.COM ", "admin@example.com"));
  assert(!emailMatches(null, "admin@example.com"));
  assert(!emailMatches("other@example.com", "admin@example.com"));
});

Deno.test("normalizeMobile and mobileMatches compare digits only and reject empty user values", () => {
  assertEquals(normalizeMobile("+91 98765-43210"), "919876543210");
  assert(mobileMatches("+91 98765-43210", "919876543210"));
  assert(!mobileMatches(null, "919876543210"));
  assert(!mobileMatches("", "919876543210"));
  assert(!mobileMatches("919876543210", "919876543211"));
});

Deno.test("clampTtlMinutes bounds out-of-range and garbage values", () => {
  assertEquals(clampTtlMinutes(5), 15);
  assertEquals(clampTtlMinutes(999999), 43200);
  assertEquals(clampTtlMinutes("240"), 240);
  assertEquals(clampTtlMinutes(undefined), 10080);
  assertEquals(clampTtlMinutes("garbage"), 10080);
});

Deno.test("validateCreateBody enforces selector formats and contact presence", () => {
  const ok = validateCreateBody({
    company_id: "11111111-1111-1111-1111-111111111111",
    role_key: "transport_manager",
    email: "New.Admin@Example.com",
    extra_permissions: ["reports"],
    ttl_minutes: 60,
  });
  assertEquals(ok.error, undefined);
  assertEquals(ok.role_key, "transport_manager");
  assertEquals(ok.extra_permissions, ["reports"]);

  assertEquals(validateCreateBody({ role_key: "transport_manager", email: "a@b.c" }).error, "company_required");
  assertEquals(
    validateCreateBody({ company_id: "11111111-1111-1111-1111-111111111111", email: "a@b.c" }).error,
    "invalid_role",
  );
  assertEquals(
    validateCreateBody({ company_id: "11111111-1111-1111-1111-111111111111", role_key: "transport_manager" }).error,
    "contact_required",
  );
  assertEquals(
    validateCreateBody({
      company_id: "11111111-1111-1111-1111-111111111111",
      role_key: "transport_manager",
      email: "a@b.c",
      extra_permissions: ["not a code!"],
    }).error,
    "invalid_permission_area",
  );
});

Deno.test("two different tokens hash to different digests", async () => {
  const a = await hashToken(generateInviteToken());
  const b = await hashToken(generateInviteToken());
  assertNotEquals(a, b);
});
