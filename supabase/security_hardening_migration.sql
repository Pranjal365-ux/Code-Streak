-- Restrict the portal data to authenticated users; members see their own private rows.
-- Admin writes stay available through the authenticated admin policies and existing admin RPCs.
create or replace function public.is_portal_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.members as m
    where m.auth_user_id = (select auth.uid())
      and m.role = 'admin'
      and m.is_active = true
  );
$$;

revoke all on function public.is_portal_admin() from public, anon;
grant execute on function public.is_portal_admin() to authenticated;

revoke all on public.members, public.questions, public.solves, public.contests,
  public.contest_events, public.admins from anon;
grant select on public.members, public.questions, public.solves,
  public.contests, public.contest_events to authenticated;

alter table public.members enable row level security;
alter table public.questions enable row level security;
alter table public.solves enable row level security;
alter table public.contests enable row level security;
alter table public.contest_events enable row level security;
alter table public.admins enable row level security;

-- Remove the legacy public-read policies installed by schema.sql, then define scoped rules.
drop policy if exists r on public.members;
drop policy if exists r on public.questions;
drop policy if exists r on public.solves;
drop policy if exists r on public.contests;
drop policy if exists r on public.contest_events;

drop policy if exists members_select_self_or_admin on public.members;
create policy members_select_self_or_admin on public.members
  for select to authenticated
  using (auth_user_id = (select auth.uid()) or (select public.is_portal_admin()));
drop policy if exists members_admin_write on public.members;
create policy members_admin_write on public.members
  for all to authenticated
  using ((select public.is_portal_admin()))
  with check ((select public.is_portal_admin()));

drop policy if exists questions_select_authenticated on public.questions;
create policy questions_select_authenticated on public.questions
  for select to authenticated using (true);
drop policy if exists questions_admin_write on public.questions;
create policy questions_admin_write on public.questions
  for all to authenticated
  using ((select public.is_portal_admin()))
  with check ((select public.is_portal_admin()));

drop policy if exists solves_select_self_or_admin on public.solves;
create policy solves_select_self_or_admin on public.solves
  for select to authenticated
  using (
    member_id in (select m.id from public.members as m where m.auth_user_id = (select auth.uid()))
    or (select public.is_portal_admin())
  );
drop policy if exists solves_admin_write on public.solves;
create policy solves_admin_write on public.solves
  for all to authenticated
  using ((select public.is_portal_admin()))
  with check ((select public.is_portal_admin()));

drop policy if exists contests_select_self_or_admin on public.contests;
create policy contests_select_self_or_admin on public.contests
  for select to authenticated
  using (
    member_id in (select m.id from public.members as m where m.auth_user_id = (select auth.uid()))
    or (select public.is_portal_admin())
  );
drop policy if exists contests_admin_write on public.contests;
create policy contests_admin_write on public.contests
  for all to authenticated
  using ((select public.is_portal_admin()))
  with check ((select public.is_portal_admin()));

drop policy if exists contest_events_select_authenticated on public.contest_events;
create policy contest_events_select_authenticated on public.contest_events
  for select to authenticated using (true);
drop policy if exists contest_events_admin_write on public.contest_events;
create policy contest_events_admin_write on public.contest_events
  for all to authenticated
  using ((select public.is_portal_admin()))
  with check ((select public.is_portal_admin()));
