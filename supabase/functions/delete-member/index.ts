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

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "method_not_allowed" }, 405);

  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return reply({ error: "sign_in_required" }, 401);
  const { data: authData, error: authError } = await adminDb.auth.getUser(token);
  if (authError || !authData.user) return reply({ error: "invalid_session" }, 401);

  const { data: caller, error: callerError } = await adminDb.from("members")
    .select("id,role,is_active").eq("auth_user_id", authData.user.id).maybeSingle();
  if (callerError || !caller?.is_active || caller.role !== "admin") return reply({ error: "admin_required" }, 403);

  let body: { member_id?: number };
  try { body = await req.json(); } catch { return reply({ error: "invalid_json" }, 400); }
  const memberId = Number(body.member_id);
  if (!Number.isSafeInteger(memberId) || memberId < 1) return reply({ error: "valid_member_id_required" }, 400);

  const { data: target, error: targetError } = await adminDb.from("members")
    .select("id,role,auth_user_id").eq("id", memberId).maybeSingle();
  if (targetError) return reply({ error: "could_not_load_member" }, 500);
  if (!target) return reply({ error: "member_not_found" }, 404);
  if (target.role !== "member") return reply({ error: "only_member_accounts_can_be_deleted" }, 403);
  if (target.auth_user_id === authData.user.id) return reply({ error: "cannot_delete_signed_in_admin" }, 403);

  // Delete the Auth login first; then remove the member record if the project's FK
  // does not cascade. Deleting the member row cascades its solves and contest rows.
  if (target.auth_user_id) {
    const { error: authDeleteError } = await adminDb.auth.admin.deleteUser(target.auth_user_id);
    if (authDeleteError) return reply({ error: "auth_account_delete_failed" }, 500);
  }
  const { error: rowDeleteError } = await adminDb.from("members").delete().eq("id", memberId);
  if (rowDeleteError) return reply({ error: "login_deleted_but_member_data_cleanup_failed_contact_admin" }, 500);
  return reply({ deleted: true });
});
