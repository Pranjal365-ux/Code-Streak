-- Apply this once in Supabase SQL Editor before using the admin question delete button.
-- Deleting a question also removes its linked solve rows; streaks and points are recomputed from remaining questions.
create or replace function public.admin_delete_question(p_day date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text;
begin
  select m.role into v_role
  from public.members as m
  where m.auth_user_id = (select auth.uid())
    and m.is_active = true;

  if v_role is distinct from 'admin' then
    raise exception 'admin_required' using errcode = '42501';
  end if;

  delete from public.solves where day = p_day;
  delete from public.questions where day = p_day;
end;
$$;

revoke all on function public.admin_delete_question(date) from public, anon;
grant execute on function public.admin_delete_question(date) to authenticated;
