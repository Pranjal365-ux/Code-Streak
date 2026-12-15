-- Optional admin self-test: let an admin link their own LeetCode username.
-- Admin solves stay out of all member leaderboard calculations.
create or replace function public.set_my_leetcode_username(p_username text)
returns void language plpgsql security definer set search_path=''
as $$
declare v_member public.members%rowtype; v_username text;
begin
  select * into v_member from public.members m
  where m.auth_user_id=(select auth.uid()) and m.is_active;
  if not found then raise exception 'member_account_not_found'; end if;
  if v_member.must_change_password then raise exception 'password_change_required'; end if;
  if v_member.role not in ('member','admin') then raise exception 'account_role_not_allowed'; end if;
  v_username := regexp_replace(trim(coalesce(p_username,'')),'^.*/','');
  v_username := regexp_replace(v_username,'[?#].*$','');
  v_username := regexp_replace(v_username,'/+$','');
  if v_username !~ '^[A-Za-z0-9_-]{1,50}$' then raise exception 'invalid_leetcode_username'; end if;
  update public.members set username=v_username,synced_at=null,sync_error=null where id=v_member.id;
end
$$;
revoke all on function public.set_my_leetcode_username(text) from public, anon;
grant execute on function public.set_my_leetcode_username(text) to authenticated;
