create table fleet_internal.owner_op_mechanic_links (
  owner_id uuid not null references public.rigtracker_profiles(user_id) on delete cascade,
  mechanic_id uuid not null references public.rigtracker_profiles(user_id) on delete cascade,
  primary key (owner_id,mechanic_id),
  check (owner_id<>mechanic_id)
);
create index owner_op_mechanic_links_mechanic_idx on fleet_internal.owner_op_mechanic_links(mechanic_id);
alter table fleet_internal.owner_op_mechanic_links enable row level security;
revoke all on fleet_internal.owner_op_mechanic_links from public, anon, authenticated;

create table fleet_internal.owner_op_mechanic_link_attempts (
  owner_id uuid primary key references public.rigtracker_profiles(user_id) on delete cascade,
  window_ends_at timestamptz not null,
  failures integer not null default 0 check (failures between 0 and 10)
);
alter table fleet_internal.owner_op_mechanic_link_attempts enable row level security;
revoke all on fleet_internal.owner_op_mechanic_link_attempts from public, anon, authenticated;

create function fleet_internal.owner_op_mechanic_connections(action text, link_key text, connection uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  actor_type text;
  target uuid;
  normalized_key text;
  attempt fleet_internal.owner_op_mechanic_link_attempts%rowtype;
begin
  select p.profile_type into actor_type from public.rigtracker_profiles p
    where p.user_id=actor and not p.password_required and p.profile_type in ('driver','mechanic');
  if not found or not fleet_internal.normal_employee_access() then
    raise exception 'Sign in as an Owner Op or Mechanic.' using errcode='42501';
  end if;

  if action='link' and actor_type='driver' then
    normalized_key:=upper(regexp_replace(coalesce(link_key,''),'[-[:space:]]','','g'));
    if normalized_key !~ '^[A-Z0-9]{6}$' and normalized_key !~ '^[A-F0-9]{20}$' then
      raise exception 'Enter a complete Mechanic link key.' using errcode='22023';
    end if;
    insert into fleet_internal.owner_op_mechanic_link_attempts(owner_id,window_ends_at)
      values(actor,clock_timestamp()+interval '15 minutes') on conflict do nothing;
    select * into attempt from fleet_internal.owner_op_mechanic_link_attempts where owner_id=actor for update;
    if attempt.window_ends_at<=clock_timestamp() then
      update fleet_internal.owner_op_mechanic_link_attempts set failures=0,
        window_ends_at=clock_timestamp()+interval '15 minutes' where owner_id=actor;
    elsif attempt.failures>=10 then
      return jsonb_build_object('error','Too many incorrect link keys. Try again in up to 15 minutes.');
    end if;

    select k.profile_user_id into target
      from fleet_internal.rigtracker_profile_link_keys k
      join public.rigtracker_profiles p on p.user_id=k.profile_user_id
      join auth.users u on u.id=p.user_id and u.deleted_at is null
      where k.key_hash=sha256(convert_to(normalized_key,'UTF8')) and k.expires_at>clock_timestamp()
        and p.profile_type='mechanic' and not p.password_required
      for update of k;
    if not found then
      update fleet_internal.owner_op_mechanic_link_attempts set failures=failures+1 where owner_id=actor;
      return jsonb_build_object('error','This Mechanic link key is unavailable. Ask for a new one.');
    end if;

    insert into fleet_internal.owner_op_mechanic_links(owner_id,mechanic_id)
      values(actor,target) on conflict do nothing;
    if not found then
      return jsonb_build_object('error','This Mechanic is already linked to your account.');
    end if;
    delete from fleet_internal.rigtracker_profile_link_keys where profile_user_id=target;
  elsif action='unlink' and connection is not null then
    delete from fleet_internal.owner_op_mechanic_links
      where (owner_id=actor and mechanic_id=connection) or (mechanic_id=actor and owner_id=connection);
  elsif action is distinct from 'list' then
    raise exception 'This connection action is unavailable.' using errcode='42501';
  end if;

  return jsonb_build_object('connections',coalesce((
    select jsonb_agg(jsonb_build_object(
      'id',p.user_id,'name',trim(concat_ws(' ',p.first_name,p.last_name)),'profile_id',p.display_profile_id
    ) order by p.first_name,p.last_name,p.user_id)
    from fleet_internal.owner_op_mechanic_links l
    join public.rigtracker_profiles p on p.user_id=case when l.owner_id=actor then l.mechanic_id else l.owner_id end
    join auth.users u on u.id=p.user_id and u.deleted_at is null
    where l.owner_id=actor or l.mechanic_id=actor
  ),'[]'::jsonb));
end;
$$;
revoke all on function fleet_internal.owner_op_mechanic_connections(text,text,uuid) from public, anon, authenticated;
grant execute on function fleet_internal.owner_op_mechanic_connections(text,text,uuid) to authenticated;

create function public.owner_op_mechanic_connections(action text, link_key text default null, connection uuid default null)
returns jsonb language sql security invoker set search_path = '' as $$
  select fleet_internal.owner_op_mechanic_connections(action,link_key,connection);
$$;
revoke all on function public.owner_op_mechanic_connections(text,text,uuid) from public, anon, authenticated;
grant execute on function public.owner_op_mechanic_connections(text,text,uuid) to authenticated;
