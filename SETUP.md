# TDA Code Streak

## Website phase

The member portal front end is being rebuilt for individual member sign-in. It includes screens for sign-in, first-login password change, the daily LeetCode question, progress calendar, leaderboard, weekly contests, member profile, and admin tools.

Members must add a valid public LeetCode username on their profile before any portal section unlocks. The site checks that the username exists first; accepted submissions and contest history then sync automatically.

## Deploying the website on Vercel

Create a Vercel project from the GitHub repository and set **Root Directory** to `site`. Choose **Other** as the framework preset, with no build command and no output directory. `index.html`, `app.js`, `config.js`, and `logo.png` must all be included together in that directory. The Supabase URL and publishable key are already in `site/config.js`; this browser-safe key is public by design. Never put a service-role key or `CRON_SECRET` in `site/` or Vercel client-side variables.

The production Supabase project, its schema, auth settings, sync Edge Function, and cron are configured separately from Vercel. The current sync implementation now supports both the scheduled 20-member batch and an authenticated on-demand check limited to the signed-in member. Deploy the updated `supabase/sync.ts` to Supabase with JWT verification disabled; it validates the cron secret or the member's bearer token itself. Do not claim live sync works until a linked test account has produced a confirmed LeetCode verification.

Before publishing to members, run `supabase/security_hardening_migration.sql` in the Supabase SQL Editor. The legacy schema gave anonymous users broad read access; this migration removes that access and scopes member rows to their own account. Then run `supabase/question_delete_migration.sql` to enable the admin-only question delete action. Run the latest `supabase/contest_link_migration.sql` to install the URL lookup RPC and tombstone table; it is safe to rerun and replaces the earlier version. Then run `supabase/contest_delete_migration.sql` to enable admin contest deletion. Deleting a contest removes its schedule and saved results/points for all members, and the updated sync function keeps it deleted unless an admin adds it again. Deploy the latest `supabase/sync.ts` only after both contest migrations have run because the sync function reads the tombstone table.

Run `supabase/question_solutions_migration.sql` to add locked, per-question optimal solutions. Admins can attach multiple language-specific solutions, explanations, and optional LeetCode editorial links to a scheduled date in Admin Tools. Members see only languages with saved solutions, and can retrieve them only after a non-manual LeetCode-verified solve or after that date ends at midnight IST; the database checks this gate.

## Member account plan for database review

- Sign in with the learner ID email from the roster.
- Use the registration number only as the initial password, then require a new private password before showing member data.
- Create accounts through a server-side admin function. Never put a service-role/secret key or initial passwords in browser code.
- Store only the member name, learner email reference needed for account mapping, LeetCode username, account role, and verification state required by the application. Do not import mobile numbers or unrelated student identifiers.
- Collect each member's LeetCode username separately; the roster does not contain those usernames.
- Keep daily streaks based on LeetCode-verified accepted submissions. A manual admin note must not add verified streaks or points.

## Database and account notes

- The member portal uses the project schema and RPCs provisioned in the existing Supabase project. Check them in that project's SQL Editor before redeploying if the dashboard reports a missing function or column.
- For the admin's own LeetCode sync test, use `supabase/admin_sync_test.sql` only if the admin account is an active member. Admin submissions are stored on the admin account and excluded from member standings; the RPC only lets the signed-in user set their own username.
- Deploy `supabase/functions/provision-members/index.ts` as `provision-members` with JWT verification enabled. It uses the platform `SUPABASE_SERVICE_ROLE_KEY` only on the server and authorizes the caller by the admin member mapping.
- Deploy `supabase/functions/delete-member/index.ts` as `delete-member` with JWT verification enabled. It permits an active admin to delete member accounts only; deleting a member also removes their linked solves and contest rows. The UI requires a typed confirmation.
- Deploy `supabase/functions/change-initial-password/index.ts` as `change-initial-password` with JWT verification enabled.
- Redeploy `supabase/sync.ts` as `sync` with JWT verification disabled. Generate a new random `CRON_SECRET` locally, then enter the same value directly in Supabase Edge Function secrets and Supabase Vault under `lc_sync_cron_secret`; never paste it in chat. Use `supabase/cron.sql` to replace the existing `lc-sync` schedule, not to create a second poller. Vault keeps the cron header value out of the saved cron command.
- Create the admin Auth account first, and ensure its email matches the row in `public.admins`; the migration maps that Auth user to the admin member record.
- Admin imports use a local CSV with exactly three columns, in this order: `name,email,registration_number`. Include a header row if desired. Every email must be the member's actual learner-ID email accepted by Supabase Auth. Do not include phone numbers or other roster columns. The CSV is sent in authenticated batches of at most 20; the registration number is not written to the member table and is never returned by the function.
- Members must change the initial password before the portal loads. Share those initial credentials privately with each member; the portal does not send invitations.

The browser JavaScript syntax check passes. Live auth, deletion permissions, LeetCode GraphQL, on-demand sync, and mobile behavior still need a real account and browser test before being described as working.
