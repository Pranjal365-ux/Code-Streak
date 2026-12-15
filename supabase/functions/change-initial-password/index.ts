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

  const bearer = req.headers.get("Authorization") || "";
  const token = bearer.replace(/^Bearer\s+/i, "");
  if (!token) return reply({ error: "sign_in_required" }, 401);
  const { data: authData, error: authError } = await adminDb.auth.getUser(token);
  if (authError || !authData.user) return reply({ error: "invalid_session" }, 401);

  const { data: member, error: memberError } = await adminDb.from("members")
    .select("id, role, must_change_password, is_active")
    .eq("auth_user_id", authData.user.id).maybeSingle();
  if (memberError || !member || !member.is_active) return reply({ error: "member_account_not_found" }, 403);
  if (member.role !== "member" || !member.must_change_password) {
    return reply({ error: "initial_password_change_not_required" }, 409);
  }

  let body: { new_password?: string };
  try { body = await req.json(); } catch { return reply({ error: "invalid_json" }, 400); }
  const password = body.new_password || "";
  if (password.length < 12 || /^\d+$/.test(password)) {
    return reply({ error: "password_must_be_at_least_12_characters_and_not_only_digits" }, 400);
  }

  const { error: passwordError } = await adminDb.auth.admin.updateUserById(authData.user.id, { password });
  if (passwordError) return reply({ error: "password_update_failed" }, 400);
  const { error: flagError } = await adminDb.from("members")
    .update({ must_change_password: false }).eq("id", member.id);
  if (flagError) return reply({ error: "password_updated_but_account_flag_failed_contact_admin" }, 500);

  return reply({ ok: true });
});
