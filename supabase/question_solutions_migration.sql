-- Store optimal solutions outside the public question payload. Members can only
-- retrieve one through the gated RPC after their verified solve or the IST cutoff.
create table if not exists public.question_solutions (
  day date not null references public.questions(day) on delete cascade,
  language text not null,
  code text not null,
  explanation text not null default '',
  solution_url text,
  updated_at timestamptz not null default now(),
  primary key (day, language)
);

-- Upgrade a database where the earlier version allowed only one solution per day.
do $$
declare
  v_pk_name text;
  v_pk_definition text;
begin
  select c.conname, pg_get_constraintdef(c.oid)
    into v_pk_name, v_pk_definition
  from pg_constraint as c
  where c.conrelid = 'public.question_solutions'::regclass
    and c.contype = 'p';

  if v_pk_name is not null and v_pk_definition <> 'PRIMARY KEY (day, language)' then
    execute format('alter table public.question_solutions drop constraint %I', v_pk_name);
    v_pk_name := null;
  end if;

  if v_pk_name is null then
    alter table public.question_solutions
      add constraint question_solutions_pkey primary key (day, language);
  end if;
end;
$$;

alter table public.question_solutions enable row level security;
revoke all on public.question_solutions from anon, authenticated;
grant all on public.question_solutions to service_role;

create or replace function public.clear_stale_question_solution()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.slug is distinct from old.slug then
    delete from public.question_solutions where day = old.day;
  end if;
  return new;
end;
$$;

drop trigger if exists clear_stale_solution_after_question_change on public.questions;
create trigger clear_stale_solution_after_question_change
  after update of slug on public.questions
  for each row execute function public.clear_stale_question_solution();

create or replace function public.admin_upsert_question_solution(
  p_day date,
  p_language text,
  p_code text,
  p_explanation text default '',
  p_solution_url text default null
)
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

  if p_day is null or not exists (select 1 from public.questions q where q.day = p_day) then
    raise exception 'scheduled_question_required' using errcode = '22023';
  end if;
  if p_language is null or length(trim(p_language)) = 0 or length(trim(p_language)) > 40 then
    raise exception 'invalid_solution_language' using errcode = '22023';
  end if;
  if p_code is null or length(trim(p_code)) = 0 or length(p_code) > 30000 then
    raise exception 'invalid_solution_code' using errcode = '22023';
  end if;
  if length(coalesce(p_explanation, '')) > 10000 then
    raise exception 'solution_explanation_too_long' using errcode = '22023';
  end if;
  if p_solution_url is not null and p_solution_url !~* '^https://(www\.)?leetcode\.com/' then
    raise exception 'solution_url_must_be_leetcode_https' using errcode = '22023';
  end if;

  insert into public.question_solutions(day, language, code, explanation, solution_url, updated_at)
  values (p_day, trim(p_language), p_code, coalesce(p_explanation, ''), nullif(trim(p_solution_url), ''), now())
  on conflict (day, language) do update set
    code = excluded.code,
    explanation = excluded.explanation,
    solution_url = excluded.solution_url,
    updated_at = now();
end;
$$;

revoke all on function public.admin_upsert_question_solution(date, text, text, text, text) from public, anon;
grant execute on function public.admin_upsert_question_solution(date, text, text, text, text) to authenticated;

create or replace function public.get_my_question_solution(p_day date)
returns table(language text, code text, explanation text, solution_url text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member_id bigint;
  v_is_admin boolean;
begin
  select m.id into v_member_id
  from public.members as m
  where m.auth_user_id = (select auth.uid()) and m.is_active = true;

  v_is_admin := coalesce((select public.is_portal_admin()), false)
    or exists (
      select 1 from public.admins as a
      where lower(a.email) = lower((select auth.jwt() ->> 'email'))
    );

  if v_member_id is null and not v_is_admin then
    raise exception 'active_member_required' using errcode = '42501';
  end if;

  if not v_is_admin and not exists (
    select 1 from public.solves as s
    where s.member_id = v_member_id
      and s.day = p_day
      and s.manual = false
  ) and clock_timestamp() < ((p_day + 1)::timestamp at time zone 'Asia/Kolkata') then
    raise exception 'solution_locked' using errcode = '42501';
  end if;

  return query
    select s.language, s.code, s.explanation, s.solution_url
    from public.question_solutions as s
    where s.day = p_day;
end;
$$;

revoke all on function public.get_my_question_solution(date) from public, anon;
grant execute on function public.get_my_question_solution(date) to authenticated;

notify pgrst, 'reload schema';
