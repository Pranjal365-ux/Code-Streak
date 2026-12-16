-- Adds all-time contest-solve totals to authenticated leaderboard responses.
-- The existing get_member_portal RPC returns daily leaderboard rows, but its
-- per-member contest totals are limited by row-level security for other members.
drop function if exists public.get_leaderboard_contest_totals();

create or replace function public.get_leaderboard_contest_totals()
returns table (
  member_name text,
  contest_problems bigint
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    m.name::text,
    coalesce(sum(c.solved), 0)::bigint as contest_problems
  from public.members as m
  left join public.contests as c on c.member_id = m.id
  where m.is_active = true and m.role = 'member'
  group by m.id, m.name;
$$;

revoke all on function public.get_leaderboard_contest_totals() from public, anon;
grant execute on function public.get_leaderboard_contest_totals() to authenticated;
