import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
// Validate end-user JWTs using a public client; keep service-role access for
// server-side database work only.
const authDb = createClient(SUPABASE_URL, ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: CORS_HEADERS });
const FROM = "2026-12-01";
const ist = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const Q = `query($u:String!){matchedUser(username:$u){username}
 recentAcSubmissionList(username:$u,limit:20){titleSlug timestamp}
 userContestRankingHistory(username:$u){attended problemsSolved ranking contest{title startTime}}}`;
const CONTEST_QUERY = `query($contestSlug:String!){contest(titleSlug:$contestSlug){title titleSlug startTime}}`;
const USER_QUERY = `query($u:String!){matchedUser(username:$u){username}}`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });
  if (req.method !== "POST") return new Response("method not allowed", { status: 405, headers: CORS_HEADERS });
  const secret = Deno.env.get("CRON_SECRET");
  const cronRequest = Boolean(secret && req.headers.get("x-secret") === secret);
  let authUserId: string | null = null;
  if (!cronRequest) {
    const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
    if (!token) return json({ error: "authentication_required" }, 401);
    const { data: authData, error: authError } = await authDb.auth.getUser(token);
    if (authError || !authData.user) {
      console.warn("sync rejected user session", {
        message: authError?.message || "Auth returned no user",
        status: authError?.status,
        code: authError?.code,
      });
      return json({ error: "invalid_session" }, 401);
    }
    authUserId = authData.user.id;
  }

  const requestBody = await req.json().catch(() => ({}));
  if (requestBody?.action === "resolve_contest") {
    if (!authUserId) return json({ error: "authentication_required" }, 401);
    const { data: caller, error: callerError } = await db.from("members")
      .select("role,is_active").eq("auth_user_id", authUserId).maybeSingle();
    if (callerError) return json({ error: callerError.message }, 500);
    if (!caller?.is_active || caller.role !== "admin") return json({ error: "admin_required" }, 403);

    let url: URL;
    try { url = new URL(String(requestBody.url || "")); }
    catch { return json({ error: "invalid_leetcode_contest_url" }, 400); }
    const match = url.protocol === "https:" && !url.username && !url.password && ["leetcode.com", "www.leetcode.com"].includes(url.hostname.toLowerCase())
      ? url.pathname.match(/^\/contest\/([a-z0-9-]+)\/?$/i)
      : null;
    if (!match) return json({ error: "invalid_leetcode_contest_url" }, 400);

    try {
      const response = await fetch("https://leetcode.com/graphql", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Referer": "https://leetcode.com", "User-Agent": "Mozilla/5.0 (compatible; TDA-Code-Streak/1.0)" },
        body: JSON.stringify({ query: CONTEST_QUERY, variables: { contestSlug: match[1] } }),
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) throw new Error("LeetCode HTTP " + response.status);
      const payload = await response.json();
      if (payload?.errors?.length) throw new Error("LeetCode GraphQL: " + String(payload.errors[0]?.message || "query error").slice(0, 160));
      const contest = payload?.data?.contest;
      if (!contest?.title || !contest?.startTime) return json({ error: "contest_not_found_or_date_unavailable" }, 404);
      return json({ title: contest.title, title_slug: contest.titleSlug, starts_at: new Date(Number(contest.startTime) * 1000).toISOString(), url: url.href });
    } catch (error) {
      return json({ error: error instanceof Error ? error.message : String(error) }, 502);
    }
  }
  if (requestBody?.action === "verify_username") {
    if (!authUserId) return json({ error: "authentication_required" }, 401);
    const username = String(requestBody.username || "").trim();
    if (!/^[A-Za-z0-9_-]{1,50}$/.test(username)) return json({ error: "invalid_leetcode_username" }, 400);
    try {
      const response = await fetch("https://leetcode.com/graphql", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Referer": "https://leetcode.com", "User-Agent": "Mozilla/5.0 (compatible; TDA-Code-Streak/1.0)" },
        body: JSON.stringify({ query: USER_QUERY, variables: { u: username } }),
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) throw new Error("LeetCode HTTP " + response.status);
      const payload = await response.json();
      if (payload?.errors?.length) throw new Error("LeetCode GraphQL: " + String(payload.errors[0]?.message || "query error").slice(0, 160));
      const matchedUsername = payload?.data?.matchedUser?.username;
      if (!matchedUsername) return json({ error: "leetcode_username_not_found" }, 404);
      return json({ username: matchedUsername });
    } catch (error) {
      return json({ error: error instanceof Error ? error.message : String(error) }, 502);
    }
  }

  // Scheduled calls process a rotating batch. A signed-in member can request an immediate check of their own account only.
  const memberQuery = db.from("members").select("id,username,auth_user_id,is_active").eq("is_active", true).not("username", "is", null);
  const { data: members, error } = authUserId
    ? await memberQuery.eq("auth_user_id", authUserId).limit(1)
    : await memberQuery.order("synced_at", { nullsFirst: true }).limit(20);
  const { data: questions, error: questionError } = await db.from("questions").select("day,slug");
  const { data: excludedContests, error: exclusionError } = await db.from("contest_event_exclusions").select("title");
  if (error || questionError || exclusionError) return json({ error: (error || questionError || exclusionError)!.message }, 500);
  if (authUserId && !(members ?? []).length) return json({ error: "link_a_leetcode_username_first" }, 400);

  let ok = 0;
  let failed = 0;
  for (const member of members ?? []) {
    let syncError: string | null = null;
    try {
      const response = await fetch("https://leetcode.com/graphql", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Referer": "https://leetcode.com",
          "User-Agent": "Mozilla/5.0 (compatible; TDA-Code-Streak/1.0)",
        },
        body: JSON.stringify({ query: Q, variables: { u: member.username } }),
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) throw new Error("LeetCode HTTP " + response.status);
      const payload = await response.json();
      if (payload?.errors?.length) throw new Error("LeetCode GraphQL: " + String(payload.errors[0]?.message || "query error").slice(0, 160));
      const data = payload?.data;
      if (!data?.matchedUser) throw new Error("Username not found");

      const accepted = [];
      for (const submission of data.recentAcSubmissionList ?? []) {
        const at = new Date(Number(submission.timestamp) * 1000);
        const question = (questions ?? []).find((q) => q.slug === submission.titleSlug && q.day === ist(at));
        if (question) accepted.push({
          member_id: member.id,
          day: question.day,
          solved_at: at.toISOString(),
          manual: false,
        });
      }
      if (accepted.length) {
        // Verified data overrides a manual note for the same member and scheduled day.
        const { error: solveError } = await db.from("solves").upsert(accepted);
        if (solveError) throw solveError;
      }

      const excludedTitles = new Set((excludedContests ?? []).map((row: any) => row.title));
      const history = (data.userContestRankingHistory ?? [])
        .filter((c: any) => c.attended && !excludedTitles.has(c.contest.title) && ist(new Date(Number(c.contest.startTime) * 1000)) >= FROM);
      const contests = history.map((c: any) => ({
        member_id: member.id,
        title: c.contest.title,
        solved: Number(c.problemsSolved) || 0,
        rank: Number(c.ranking) || null,
        held_at: new Date(Number(c.contest.startTime) * 1000).toISOString(),
      }));
      const events = history.map((c: any) => ({
        title: c.contest.title,
        starts_at: new Date(Number(c.contest.startTime) * 1000).toISOString(),
        event_type: "LeetCode Weekly",
        url: "https://leetcode.com/contest/",
      }));
      if (contests.length) {
        const { error: contestError } = await db.from("contests").upsert(contests);
        if (contestError) throw contestError;
        // Keep a specific contest URL entered by an admin instead of replacing it with the generic contest index.
        const { error: eventError } = await db.from("contest_events").upsert(events, { onConflict: "title", ignoreDuplicates: true });
        if (eventError) throw eventError;
      }
      ok++;
    } catch (error) {
      syncError = error instanceof Error ? error.message : String(error);
      failed++;
    }
    await db.from("members").update({ synced_at: new Date().toISOString(), sync_error: syncError }).eq("id", member.id);
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  return json({ checked: (members ?? []).length, ok, failed });
});
