import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const url = Deno.env.get("SUPABASE_URL")!;
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const adminDb = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const validEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);

type IncomingMember = { name?: string; email?: string; initial_password?: string; username?: string };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "method_not_allowed" }, 405);

  const bearer = req.headers.get("Authorization") || "";
  const token = bearer.replace(/^Bearer\s+/i, "");
  if (!token) return reply({ error: "sign_in_required" }, 401);
  const { data: authData, error: authError } = await adminDb.auth.getUser(token);
  if (authError || !authData.user) return reply({ error: "invalid_session" }, 401);

  const { data: caller, error: callerError } = await adminDb.from("members")
    .select("role, is_active").eq("auth_user_id", authData.user.id).maybeSingle();
  if (callerError || !caller?.is_active || caller.role !== "admin") {
    return reply({ error: "admin_required" }, 403);
  }

  let body: { members?: IncomingMember[] };
  try { body = await req.json(); } catch { return reply({ error: "invalid_json" }, 400); }
  const incoming = body.members;
  if (!Array.isArray(incoming) || incoming.length < 1 || incoming.length > 20) {
    return reply({ error: "send_between_1_and_20_members_per_request" }, 400);
  }

  // One bounded account listing makes retries safe: existing member accounts are skipped,
  // and unrelated existing Auth accounts are never silently attached to a roster row.
  const { data: usersPage, error: listError } = await adminDb.auth.admin.listUsers({ page: 1, perPage: 1000 });
  if (listError) return reply({ error: "could_not_check_existing_accounts" }, 500);
  const usersByEmail = new Map((usersPage.users || []).map((u) => [u.email?.toLowerCase(), u]));
  const seen = new Set<string>();
  const failures: Array<{ email: string; reason: string }> = [];
  let created = 0;
  let skipped = 0;

  for (const item of incoming) {
    const name = String(item.name || "").trim();
    const email = String(item.email || "").trim().toLowerCase();
    const initialPassword = String(item.initial_password || "");
    const username = String(item.username || "").trim() || null;

    if (!name || !validEmail(email) || initialPassword.length < 8) {
      failures.push({ email: email || "(missing email)", reason: "name_email_or_initial_password_invalid" });
      continue;
    }
    if (seen.has(email)) {
      failures.push({ email, reason: "duplicate_email_in_this_batch" });
      continue;
    }
    seen.add(email);
    if (username && !/^[A-Za-z0-9_-]{1,50}$/.test(username)) {
      failures.push({ email, reason: "invalid_leetcode_username" });
      continue;
    }

    const existing = usersByEmail.get(email);
    if (existing) {
      const { data: mapped } = await adminDb.from("members").select("id, role")
        .eq("auth_user_id", existing.id).maybeSingle();
      if (mapped?.role === "member") {
        skipped++;
      } else {
        failures.push({ email, reason: "auth_account_exists_and_needs_admin_review" });
      }
      continue;
    }

    const { data: createdAuth, error: createError } = await adminDb.auth.admin.createUser({
      email, password: initialPassword, email_confirm: true,
    });
    if (createError || !createdAuth.user) {
      failures.push({ email, reason: "auth_account_creation_failed" });
      continue;
    }

    const { error: insertError } = await adminDb.from("members").insert({
      auth_user_id: createdAuth.user.id,
      name,
      username,
      role: "member",
      must_change_password: true,
      is_active: true,
    });
    if (insertError) {
      await adminDb.auth.admin.deleteUser(createdAuth.user.id);
      failures.push({ email, reason: "member_record_creation_failed_account_rolled_back" });
      continue;
    }
    usersByEmail.set(email, createdAuth.user);
    created++;
  }

  // Never return or log the initial password values.
  return reply({ created, skipped, failures });
});
