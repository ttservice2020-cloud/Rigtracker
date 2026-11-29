create table fleet_internal.employee_access_restrictions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  fleet_id text not null references public.fleets(id) on delete cascade,
  kind text not null check (kind in ('office','driver')),
  profile_ref text not null,
  state text not null check (state in ('locked','former')),
  changed_at timestamptz not null default clock_timestamp(),
  changed_by uuid references auth.users(id) on delete set null,
  portal_started_at timestamptz,
  authorized_sessions uuid[] not null default '{}',
  check (cardinality(authorized_sessions) <= 5),
  check (state = 'former' or portal_started_at is null),
  check (portal_started_at is not null or cardinality(authorized_sessions) = 0)
);
create index employee_access_restrictions_fleet_idx
  on fleet_internal.employee_access_restrictions(fleet_id,kind,profile_ref);
alter table fleet_internal.employee_access_restrictions enable row level security;
revoke all on fleet_internal.employee_access_restrictions from public, anon, authenticated;

create function fleet_internal.normal_employee_access()
returns boolean language sql stable security definer set search_path = '' as $$
  select not exists (
    select 1 from fleet_internal.employee_access_restrictions where user_id=(select auth.uid())
  );
$$;
revoke all on function fleet_internal.normal_employee_access() from public, anon, authenticated;
grant execute on function fleet_internal.normal_employee_access() to authenticated;

-- Restrict already-issued tokens and SECURITY DEFINER RPCs via a per-request gate.
-- Storage and Realtime use their own policies because they do not run this hook.
create schema rigtracker_request;
revoke all on schema rigtracker_request from public;
grant usage on schema rigtracker_request to anon, authenticated, service_role;
create function rigtracker_request.employee_access_guard()
returns void language plpgsql stable security invoker set search_path = '' as $$
begin
  if current_user='authenticated' then
    if current_setting('request.path',true) is distinct from '/rpc/former_employee_records'
      and not fleet_internal.normal_employee_access() then
      raise exception 'This account has restricted access to RigTracker.' using errcode='42501';
    end if;
  end if;
end;
$$;
revoke all on function rigtracker_request.employee_access_guard() from public, anon, authenticated, service_role;
grant execute on function rigtracker_request.employee_access_guard() to anon, authenticated, service_role;

create function fleet_internal.former_employee_session_is_live(actor uuid, session_id uuid, admitted_after timestamptz)
returns boolean language sql stable set search_path = '' as $$
  select exists (select 1 from auth.sessions s
    where s.id=session_id and s.user_id=actor and s.created_at>=admitted_after
      and coalesce(s.not_after,'infinity'::timestamptz)>statement_timestamp());
$$;
revoke all on function fleet_internal.former_employee_session_is_live(uuid,uuid,timestamptz)
  from public, anon, authenticated;

create function fleet_internal.former_employee_can_read_file(bucket text, object_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from fleet_internal.employee_access_restrictions r
    where r.user_id=(select auth.uid()) and r.state='former' and r.kind='driver'
      and ((select auth.jwt())->>'session_id')::uuid=any(r.authorized_sessions)
      and fleet_internal.former_employee_session_is_live(r.user_id,
        ((select auth.jwt())->>'session_id')::uuid,r.portal_started_at)
      and (
        (bucket='company-driver-pay' and exists (
          select 1 from fleet_internal.company_driver_pay_files f
          where f.fleet_id=r.fleet_id and f.driver_id=r.user_id and f.storage_key=object_name
        )) or (bucket='company-message-images' and exists (
          select 1 from fleet_internal.company_message_threads t
          join fleet_internal.company_messages m on m.thread_id=t.id
          where t.fleet_id=r.fleet_id and t.driver_id=r.user_id and m.image_path=object_name
        ))
      )
  );
$$;
revoke all on function fleet_internal.former_employee_can_read_file(text,text) from public, anon, authenticated;
grant execute on function fleet_internal.former_employee_can_read_file(text,text) to authenticated;

create policy employee_access_storage_read on storage.objects as restrictive for select to authenticated
  using ((select fleet_internal.normal_employee_access()) or fleet_internal.former_employee_can_read_file(bucket_id,name));
create policy employee_access_storage_insert on storage.objects as restrictive for insert to authenticated
  with check ((select fleet_internal.normal_employee_access()));
create policy employee_access_storage_update on storage.objects as restrictive for update to authenticated
  using ((select fleet_internal.normal_employee_access())) with check ((select fleet_internal.normal_employee_access()));
create policy employee_access_storage_delete on storage.objects as restrictive for delete to authenticated
  using ((select fleet_internal.normal_employee_access()));
create policy employee_access_realtime on realtime.messages as restrictive for all to authenticated
  using ((select fleet_internal.normal_employee_access())) with check ((select fleet_internal.normal_employee_access()));
create policy employee_access_dispatch_realtime on public.fleet_dispatch_loads as restrictive for select to authenticated
  using ((select fleet_internal.normal_employee_access()));

create function fleet_internal.manage_employee_access(
  action text, target_fleet text, target_kind text, target_profile text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  target_user uuid;
  link public.rigtracker_fleet_links%rowtype;
  access_row fleet_internal.employee_access_restrictions%rowtype;
  transition_at timestamptz;
begin
  if actor is null or not fleet_internal.normal_employee_access() or not exists (
    select 1 from public.fleets f where f.id=target_fleet and f.admin_user_id=actor
  ) then raise exception 'Only this Fleet Admin can manage employee access.' using errcode='42501'; end if;

  if action='list' then
    return coalesce((
      select jsonb_agg(jsonb_build_object('kind',r.kind,'reference',r.profile_ref,'state',r.state,
        'changed_at',r.changed_at,'enabled',r.portal_started_at is not null,
        'remaining',case when r.portal_started_at is null then 0 else 5-cardinality(r.authorized_sessions) end,
        'employee_number',e.employee_id,'profile_id',p.profile_id,
        'name',coalesce(nullif(btrim(concat_ws(' ',coalesce(e.first_name,p.first_name),coalesce(e.last_name,p.last_name))),''),r.profile_ref))
        order by r.changed_at desc)
      from fleet_internal.employee_access_restrictions r
      left join public.fleet_employees e on e.user_id=r.user_id
      left join public.rigtracker_profiles p on p.user_id=r.user_id
      where r.fleet_id=target_fleet
    ),'[]'::jsonb);
  end if;

  if target_kind='office' then
    select e.user_id into target_user from public.fleet_employees e
    where e.fleet_id=target_fleet and e.employee_id=target_profile;
  elsif target_kind='driver' then
    select l.* into link from public.rigtracker_fleet_links l
    join public.rigtracker_profiles p on p.user_id=l.profile_user_id and p.profile_type='company_driver'
    where l.fleet_id=target_fleet and l.dispatch_driver_id=
      case when target_profile ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then target_profile::uuid end;
    target_user := link.profile_user_id;
  end if;
  if target_user is null or target_user=actor or exists (
    select 1 from public.fleets f where f.admin_user_id=target_user
  ) then raise exception 'Choose an Office employee or linked Company Driver.' using errcode='22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended('employee-access/'||target_user::text,0));
  select * into access_row from fleet_internal.employee_access_restrictions where user_id=target_user for update;
  if found and access_row.fleet_id<>target_fleet then
    raise exception 'Another fleet manages this account.' using errcode='42501';
  end if;
  if action='unlock' and access_row.state='locked' then
    delete from fleet_internal.employee_access_restrictions where user_id=target_user;
    return jsonb_build_object('state','active');
  end if;
  if action='revoke' and access_row.state='former' then
    update fleet_internal.employee_access_restrictions set portal_started_at=null, authorized_sessions='{}'
    where user_id=target_user;
    return jsonb_build_object('state','former');
  end if;
  if action not in ('lock','archive') or action is null or access_row.state='former' then
    raise exception 'This access change is unavailable.' using errcode='22023';
  end if;
  if exists (
    select 1 from public.rigtracker_fleet_links l where l.profile_user_id=target_user
      and l.unlinked_at is null and (l.fleet_id<>target_fleet or target_kind<>'driver')
  ) or (target_kind='driver' and (link.unlinked_at is not null or exists(
    select 1 from public.fleet_employees where user_id=target_user
  ))) then raise exception 'This account has another active role or fleet link.' using errcode='42501'; end if;

  transition_at := clock_timestamp();
  insert into fleet_internal.employee_access_restrictions (user_id,fleet_id,kind,profile_ref,state,changed_at,changed_by,portal_started_at)
    values(target_user,target_fleet,target_kind,target_profile,
      case when action='archive' then 'former' else 'locked' end,transition_at,actor,
      case when action='archive' then transition_at end)
  on conflict (user_id) do update set state=excluded.state, changed_at=excluded.changed_at,
    changed_by=excluded.changed_by, portal_started_at=excluded.portal_started_at, authorized_sessions='{}';

  if action='archive' and target_kind='driver' then
    perform fleet_internal.set_rigtracker_link(actor,target_fleet,target_user,null,true);
  end if;
  if target_kind='office' then
    update public.fleet_employees set last_seen_at=null where user_id=target_user;
  end if;
  delete from fleet_internal.driver_push_devices where user_id=target_user;
  return jsonb_build_object('state',case when action='archive' then 'former' else 'locked' end);
end;
$$;
revoke all on function fleet_internal.manage_employee_access(text,text,text,text) from public, anon, authenticated;
grant execute on function fleet_internal.manage_employee_access(text,text,text,text) to authenticated;

create function public.manage_employee_access(action text, target_fleet text, target_kind text default null, target_profile text default null)
returns jsonb language sql security invoker set search_path='' as $$
  select fleet_internal.manage_employee_access(action,target_fleet,target_kind,target_profile);
$$;
revoke all on function public.manage_employee_access(text,text,text,text) from public, anon, authenticated;
grant execute on function public.manage_employee_access(text,text,text,text) to authenticated;

create function fleet_internal.former_employee_records(action text, page_offset integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  access_row fleet_internal.employee_access_restrictions%rowtype;
  login_session uuid := ((select auth.jwt())->>'session_id')::uuid;
  remaining integer;
  employee_number text;
  rows jsonb;
begin
  if actor is null then raise exception 'Sign in first.' using errcode='42501'; end if;
  if action not in ('enter','messages','settlements') or action is null or page_offset is null or page_offset<0 then
    raise exception 'Choose an available records section.' using errcode='22023';
  end if;
  select * into access_row from fleet_internal.employee_access_restrictions where user_id=actor for update;
  if not found then return jsonb_build_object('mode','active'); end if;
  if access_row.state='locked' then return jsonb_build_object('mode','locked'); end if;
  if access_row.portal_started_at is null then return jsonb_build_object('mode','closed'); end if;
  if not fleet_internal.former_employee_session_is_live(actor,login_session,access_row.portal_started_at) then
    return jsonb_build_object('mode','sign_in_again');
  end if;
  remaining := 5-cardinality(access_row.authorized_sessions);
  if not (login_session=any(access_row.authorized_sessions)) then
    if remaining=0 then return jsonb_build_object('mode','closed'); end if;
    if action<>'enter' then raise exception 'Open your former employee records first.' using errcode='42501'; end if;
    update fleet_internal.employee_access_restrictions
    set authorized_sessions=array_append(authorized_sessions,login_session) where user_id=actor;
    remaining := remaining-1;
  end if;
  if action='enter' then
    return jsonb_build_object('mode','former','remaining',remaining,'kind',access_row.kind);
  end if;

  if action='messages' and access_row.kind='driver' then
    select jsonb_agg(to_jsonb(m) order by m.created_at desc,m.id desc) into rows
    from (
      select m.id,m.created_at,m.sender_name as sender,t.kind as conversation,m.body,m.image_path
      from fleet_internal.company_message_threads t join fleet_internal.company_messages m on m.thread_id=t.id
      where t.fleet_id=access_row.fleet_id and t.driver_id=actor
      order by m.created_at desc,m.id desc limit 51 offset page_offset
    ) m;
  elsif action='messages' then
    select e.employee_id into employee_number from public.fleet_employees e
    where e.user_id=actor and e.fleet_id=access_row.fleet_id;
    select jsonb_agg(to_jsonb(m) order by m.created_at desc,m.id desc) into rows
    from (
      select m.id,m.created_at,case when m.sender_id=actor then 'You'
        when m.peer_employee_id is null then 'Fleet Admin'
        else coalesce(nullif(btrim(concat_ws(' ',sender.first_name,sender.last_name)),''),'Office') end as sender,
        case when m.peer_employee_id is null then 'Fleet Admin' else 'Office' end as conversation,m.body
      from public.fleet_office_messages m
      left join public.fleet_employees sender on sender.user_id=m.sender_id and sender.fleet_id=m.fleet_id
      where m.fleet_id=access_row.fleet_id and employee_number in (m.employee_id,m.peer_employee_id)
      order by m.created_at desc,m.id desc limit 51 offset page_offset
    ) m;
  elsif access_row.kind='driver' then
    select jsonb_agg(to_jsonb(p) order by p.published_at desc,p.storage_key desc) into rows
    from (
      select f.storage_key,f.title,f.period_start,f.period_end,f.published_at,f.status
      from fleet_internal.company_driver_pay_files f where f.fleet_id=access_row.fleet_id and f.driver_id=actor
      order by f.published_at desc,f.storage_key desc limit 51 offset page_offset
    ) p;
  else
    select jsonb_agg(to_jsonb(p) order by p.paid_on desc,p.id desc) into rows
    from (
      select c.id,c.paid_on,c.check_ref,c.statement,c.amounts,c.prior_totals,c.ui_state,
        nullif(btrim(concat_ws(' ',e.first_name,e.last_name)),'') as name
      from fleet_internal.payroll_paid_checks c
      join public.fleet_employees e on e.user_id=c.employee_user_id and e.fleet_id=c.fleet_id
      where c.fleet_id=access_row.fleet_id and c.employee_user_id=actor and c.settlement_id is null
      order by c.paid_on desc,c.id desc limit 51 offset page_offset
    ) p;
  end if;
  return jsonb_build_object('mode','former','remaining',remaining,'records',coalesce(rows,'[]'::jsonb));
end;
$$;
revoke all on function fleet_internal.former_employee_records(text,integer) from public, anon, authenticated;
grant execute on function fleet_internal.former_employee_records(text,integer) to authenticated;

create function public.former_employee_records(action text, page_offset integer default 0)
returns jsonb language sql security invoker set search_path='' as $$
  select fleet_internal.former_employee_records(action,page_offset);
$$;
revoke all on function public.former_employee_records(text,integer) from public, anon, authenticated;
grant execute on function public.former_employee_records(text,integer) to authenticated;

alter role authenticator set pgrst.db_pre_request='rigtracker_request.employee_access_guard';
notify pgrst, 'reload config';
