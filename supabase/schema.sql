create table members(id bigint generated always as identity primary key, name text not null,
  username text not null unique, synced_at timestamptz, sync_error text);
create table questions(day date primary key, slug text not null, difficulty text not null check (difficulty in ('Easy','Medium','Hard')));
create table solves(member_id bigint references members on delete cascade, day date references questions on delete cascade,
  solved_at timestamptz default now(), manual boolean default false, primary key(member_id,day));
create table contests(member_id bigint references members on delete cascade, title text, solved int, rank int,
  held_at timestamptz, primary key(member_id,title));
create table admins(email text primary key);

create function is_admin() returns boolean language sql security definer set search_path='' as
$$ select exists(select 1 from public.admins where email = auth.jwt()->>'email') $$;

alter table admins enable row level security;
do $$ declare t text; begin
  foreach t in array array['members','questions','solves','contests'] loop
    execute format('alter table %I enable row level security',t);
    execute format('create policy r on %I for select to authenticated using (true)',t);
    execute format('create policy w on %I for all to authenticated using (is_admin()) with check (is_admin())',t);
    execute format('revoke all on %I from anon',t);
    execute format('grant select on %I to authenticated',t);
    execute format('grant insert,update,delete on %I to authenticated',t);
    execute format('grant all on %I to service_role',t);
  end loop;
end $$;
grant execute on function is_admin() to authenticated;

-- CHANGE to your admin email
insert into admins values ('you@example.com');
