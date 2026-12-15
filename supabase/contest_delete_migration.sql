-- Apply after contest_link_migration.sql. A tombstone stops sync from recreating a deleted contest.
create table if not exists public.contest_event_exclusions (
  title text primary key,
  deleted_at timestamptz not null default now(),
  deleted_by uuid
);
alter table public.contest_event_exclusions enable row level security;
revoke all on public.contest_event_exclusions from anon, authenticated;
grant all on public.contest_event_exclusions to service_role;

create or replace function public.admin_delete_contest_event(p_title text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (
    coalesce((select public.is_portal_admin()), false)
    or exists (
      select 1 from public.admins as a
      where lower(a.email) = lower((select auth.jwt() ->> 'email'))
    )
  ) then
    raise exception 'admin_required' using errcode = '42501';
  end if;
  if p_title is null or length(trim(p_title)) = 0 or length(trim(p_title)) > 120 then
    raise exception 'invalid_contest_title' using errcode = '22023';
  end if;

  insert into public.contest_event_exclusions (title, deleted_at, deleted_by)
  values (trim(p_title), now(), (select auth.uid()))
  on conflict (title) do update set deleted_at = excluded.deleted_at, deleted_by = excluded.deleted_by;

  delete from public.contests where title = trim(p_title);
  delete from public.contest_events where title = trim(p_title);
end;
$$;

revoke all on function public.admin_delete_contest_event(text) from public, anon;
grant execute on function public.admin_delete_contest_event(text) to authenticated;

notify pgrst, 'reload schema';
