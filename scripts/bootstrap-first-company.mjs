#!/usr/bin/env node
// scripts/bootstrap-first-company — MANUAL first-tenant bootstrap (Company Admin module only).
//
// Purpose: creates the FIRST company and its FIRST Company Owner without the Platform Owner
// console (not built yet) and without the invitation flow. Every additional admin joins
// through admin-invitations afterwards. This bypass exists only for the first owner.
//
// Usage (run from the repo root, Node 20+):
//   node scripts/bootstrap-first-company.mjs --company "Acme Transport" --tz "Asia/Kolkata" --email owner@acme.test --password "<dev password>"
// Missing arguments are prompted interactively; the password prompt hides input.
// Credentials are read from the git-ignored .env at the repo root:
//   SUPABASE_URL=https://<ref>.supabase.co
//   SUPABASE_SECRET_KEY=sb_secret_...        (or legacy SUPABASE_SERVICE_ROLE_KEY=...)
// Never put secrets in chat or commit .env.
//
// Idempotency: re-running resolves the existing company (by name), existing auth user (by
// email) and existing membership row instead of duplicating anything; company_settings uses
// an upsert. A 'bootstrap' audit row is written only when something was created.
// Output prints created/resolved ids only — never keys or passwords.

import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";

function fail(msg) {
  console.error(`ERROR: ${msg}`);
  process.exit(1);
}

function loadEnvFile(file) {
  const map = {};
  if (!fs.existsSync(file)) return map;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const i = t.indexOf("=");
    if (i > 0) map[t.slice(0, i).trim()] = t.slice(i + 1).trim();
  }
  return map;
}

const envFile = loadEnvFile(path.resolve(process.cwd(), ".env"));
const SUPABASE_URL = process.env.SUPABASE_URL ?? envFile.SUPABASE_URL;
const SECRET =
  process.env.SUPABASE_SECRET_KEY ??
  process.env.SUPABASE_SERVICE_ROLE_KEY ??
  envFile.SUPABASE_SECRET_KEY ??
  envFile.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL) fail("SUPABASE_URL missing: put it in the git-ignored .env at the repo root.");
if (!SECRET) fail("secret key missing: set SUPABASE_SECRET_KEY (or legacy SUPABASE_SERVICE_ROLE_KEY) in .env.");
if (!/^https:\/\/.+\.supabase\.co\/?$/.test(SUPABASE_URL)) fail("SUPABASE_URL must be a hosted project URL (https://<ref>.supabase.co).");

const HEADERS = {
  apikey: SECRET,
  Authorization: `Bearer ${SECRET}`,
  "Content-Type": "application/json",
  Prefer: "return=representation",
};

async function api(method, restPath, body, extraHeaders = {}) {
  const res = await fetch(`${SUPABASE_URL.replace(/\/$/, "")}${restPath}`, {
    method,
    headers: { ...HEADERS, ...extraHeaders },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  if (!res.ok) {
    // Never include request bodies in errors; they may carry credentials.
    fail(`${method} ${restPath} -> HTTP ${res.status}: ${JSON.stringify(data?.message ?? data?.msg ?? data)}`);
  }
  return data;
}

async function prompt(label, { secret = false } = {}) {
  const rl = readline.createInterface({ input: process.stdin, output: secret ? mutedOut() : process.stdout });
  const value = await rl.question(`${label}: `);
  rl.close();
  process.stdout.write("\n");
  return value.trim();
}

function mutedOut() {
  return {
    write(chunk, enc, cb) {
      if (String(chunk).includes(":")) process.stdout.write(chunk); // show the label only
      cb?.();
    },
  };
}

async function args() {
  const argv = process.argv.slice(2);
  const get = (flag) => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const out = {
    company: get("--company"),
    tz: get("--tz"),
    email: get("--email"),
    password: get("--password"),
  };
  out.company ||= await prompt("Company name");
  out.tz ||= await prompt("Timezone (IANA, e.g. Asia/Kolkata)");
  out.email ||= await prompt("Owner email");
  out.password ||= await prompt("Owner password (input hidden)", { secret: true });
  if (!out.company || !out.tz || !out.email || !out.password) fail("all of company, timezone, email and password are required.");
  if (!/^[^@]+@[^@]+\.[^@]+$/.test(out.email)) fail("invalid email.");
  if (out.password.length < 8) fail("password must be at least 8 characters.");
  return out;
}

const { company, tz, email, password } = await args();

// ---- company (idempotent by name)
const existingCompanies = await api(
  "GET",
  `/rest/v1/companies?select=id,name&name=eq.${encodeURIComponent(company)}`,
);
let companyId = existingCompanies?.[0]?.id ?? null;
const companyCreated = !companyId;
if (!companyId) {
  const created = await api("POST", "/rest/v1/companies", { name: company, timezone: tz });
  companyId = created?.[0]?.id ?? fail("company creation returned no id");
}

// ---- settings row (upsert)
await api("POST", "/rest/v1/company_settings?on_conflict=company_id", {
  company_id: companyId,
}, { Prefer: "return=representation,resolution=merge-duplicates" });

// ---- auth user (create confirmed; reuse when the email already exists)
let userId = null;
let userCreated = false;
{
  const res = await fetch(`${SUPABASE_URL.replace(/\/$/, "")}/auth/v1/admin/users`, {
    method: "POST",
    headers: HEADERS,
    body: JSON.stringify({ email, password, email_confirm: true }),
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  if (res.ok) {
    userId = data?.id ?? null;
    userCreated = Boolean(userId);
  } else if (res.status === 422 || /already been registered|already exists/i.test(JSON.stringify(data))) {
    userCreated = false; // fall through to reuse-by-email below
  } else {
    fail(`POST /auth/v1/admin/users -> HTTP ${res.status}: ${JSON.stringify(data?.message ?? data?.msg ?? data)}`);
  }
}
if (!userId) {
  const listed = await api("GET", `/auth/v1/admin/users?per_page=1000`);
  const match = (listed?.users ?? []).find((u) => (u.email ?? "").toLowerCase() === email.toLowerCase());
  if (!match) fail("auth user creation returned no id and no existing user matched the email.");
  userId = match.id;
}

// ---- membership (idempotent by unique company+user)
const roleRows = await api("GET", `/rest/v1/roles?select=id&key=eq.company_owner`);
const roleId = roleRows?.[0]?.id ?? fail("company_owner role missing — apply migrations first.");
const existingMembers = await api(
  "GET",
  `/rest/v1/company_members?select=id,company_id,user_id,role_id&company_id=eq.${companyId}&user_id=eq.${userId}`,
);
let memberId = existingMembers?.[0]?.id ?? null;
const memberCreated = !memberId;
if (!memberId) {
  const created = await api("POST", "/rest/v1/company_members", {
    company_id: companyId,
    user_id: userId,
    role_id: roleId,
    status: "active",
  });
  memberId = created?.[0]?.id ?? fail("membership creation returned no id");
}

// ---- audit trail (only when this run actually created something)
if (companyCreated || userCreated || memberCreated) {
  await api("POST", "/rest/v1/audit_log", {
    actor: userId,
    company_id: companyId,
    action: "bootstrap",
    entity: "company",
    entity_id: companyId,
    details: {
      company_created: companyCreated,
      auth_user_created: userCreated,
      membership_created: memberCreated,
      role_key: "company_owner",
      timezone: tz,
    },
  });
}

console.log("Bootstrap complete (no keys or passwords printed):");
console.log(`  company:            ${companyId} ${companyCreated ? "(created)" : "(already existed)"}`);
console.log(`  timezone:           ${tz}`);
console.log(`  owner auth user:    ${userId} ${userCreated ? "(created, email confirmed)" : "(already existed)"}`);
console.log(`  owner membership:   ${memberId} ${memberCreated ? "(created, role company_owner)" : "(already existed)"}`);
console.log("Additional admins must join through the invitation flow (admin-invitations).");
