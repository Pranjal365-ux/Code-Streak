-- Run once before using the admin contest link field.
-- The title must match LeetCode's contest-history title so sync data appears on this event.
create table if not exists public.contest_event_exclusions (
  title text primary key,
  deleted_at timestamptz not null default now(),
  deleted_by uuid
);
alter table public.contest_event_exclusions enable row level security;
revoke all on public.contest_event_exclusions from anon, authenticated;
grant all on public.contest_event_exclusions to service_role;

create or replace function public.admin_upsert_contest_event(
  p_title text,
  p_starts_at timestamptz,
  p_url text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not coalesce((select public.is_portal_admin()), false) then
    raise exception 'admin_required' using errcode = '42501';
  end if;

  if p_title is null or length(trim(p_title)) = 0 or length(trim(p_title)) > 120 then
    raise exception 'invalid_contest_title' using errcode = '22023';
  end if;
  if p_starts_at is null then
    raise exception 'contest_start_required' using errcode = '22023';
  end if;
  if p_url is null or p_url !~* '^https://(www\.)?leetcode\.com/contest/[a-z0-9-]+/?([?#].*)?$' then
    raise exception 'invalid_leetcode_contest_url' using errcode = '22023';
  end if;

  delete from public.contest_event_exclusions where title = trim(p_title);

  insert into public.contest_events (title, starts_at, event_type, url)
  values (trim(p_title), p_starts_at, 'LeetCode Weekly', trim(p_url))
  on conflict (title) do update set
    starts_at = excluded.starts_at,
    event_type = excluded.event_type,
    url = excluded.url;
end;
$$;

revoke all on function public.admin_upsert_contest_event(text, timestamptz, text) from public, anon;
grant execute on function public.admin_upsert_contest_event(text, timestamptz, text) to authenticated;
