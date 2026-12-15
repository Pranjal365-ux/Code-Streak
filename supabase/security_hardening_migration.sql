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

-- Replace every old policy on these tables so no permissive legacy policy can widen access.
do $$
declare
  p record;
begin
  for p in
    select schemaname, tablename, policyname
    from pg_policies
    where schemaname = 'public'
      and tablename = any (array['members','questions','solves','contests','contest_events'])
  loop
    execute format('drop policy %I on %I.%I', p.policyname, p.schemaname, p.tablename);
  end loop;
end;
$$;

create policy members_select_self_or_admin on public.members
  for select to authenticated
  using (auth_user_id = (select auth.uid()) or (select public.is_portal_admin()));
create policy members_admin_write on public.members
  for all to authenticated
  using ((select public.is_portal_admin()))
  with check ((select public.is_portal_admin()));

create policy questions_select_authenticated on public.questions
  for select to authenticated using (true);
create policy questions_admin_write on public.questions
  for all to authenticated
  using ((select public.is_portal_admin()))
  with check ((select public.is_portal_admin()));

create policy solves_select_self_or_admin on public.solves
  for select to authenticated
  using (
    member_id in (select m.id from public.members as m where m.auth_user_id = (select auth.uid()))
    or (select public.is_portal_admin())
  );
create policy solves_admin_write on public.solves
  for all to authenticated
  using ((select public.is_portal_admin()))
  with check ((select public.is_portal_admin()));

create policy contests_select_self_or_admin on public.contests
  for select to authenticated
  using (
    member_id in (select m.id from public.members as m where m.auth_user_id = (select auth.uid()))
    or (select public.is_portal_admin())
  );
create policy contests_admin_write on public.contests
  for all to authenticated
  using ((select public.is_portal_admin()))
  with check ((select public.is_portal_admin()));

create policy contest_events_select_authenticated on public.contest_events
  for select to authenticated using (true);
create policy contest_events_admin_write on public.contest_events
  for all to authenticated
  using ((select public.is_portal_admin()))
  with check ((select public.is_portal_admin()));
