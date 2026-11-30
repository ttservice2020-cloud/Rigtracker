create table fleet_internal.live_view_audit (
  id uuid primary key default gen_random_uuid(),
  fleet_id text not null,
  employee_user_id uuid not null,
  admin_user_id uuid not null,
  opened_at timestamptz not null default statement_timestamp()
);

create unlogged table fleet_internal.live_view_sessions (
  id uuid primary key references fleet_internal.live_view_audit(id),
  employee_user_id uuid not null unique references public.fleet_employees(user_id) on delete cascade,
  expires_at timestamptz not null,
  updated_at timestamptz,
  source_id uuid,
  paused boolean not null default true,
  snapshot jsonb
);

alter table fleet_internal.live_view_audit enable row level security;
alter table fleet_internal.live_view_sessions enable row level security;
revoke all on fleet_internal.live_view_audit, fleet_internal.live_view_sessions from public, anon, authenticated;

create function fleet_internal.live_view(
  action text, fleet text, employee_number text, session_id uuid, frame jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  target uuid;
  watch_id uuid;
  result jsonb;
begin
  if actor is null or not fleet_internal.normal_employee_access() then
    raise exception 'Live View access denied.' using errcode = '42501';
  end if;

  if action in ('ready', 'publish', 'pause') then
    if not exists (
      select 1 from auth.users u where u.id = actor
        and u.raw_app_meta_data->>'account_type' = 'fleet_employee'
    ) then
      return 'false'::jsonb;
    end if;
    if action = 'ready' then
      delete from fleet_internal.live_view_sessions s
        where s.employee_user_id = actor and s.expires_at <= statement_timestamp();
      return to_jsonb(exists (
        select 1 from fleet_internal.live_view_sessions s
        join fleet_internal.live_view_audit a on a.id = s.id
        join public.fleet_employees e on e.user_id = s.employee_user_id and e.fleet_id = a.fleet_id
        join public.fleets f on f.id = a.fleet_id and f.admin_user_id = a.admin_user_id
        where s.employee_user_id = actor and not e.password_required
          and s.expires_at > statement_timestamp()
      ));
    end if;
    if action = 'publish' and (jsonb_typeof(frame) is distinct from 'object' or octet_length(frame::text) > 64000) then
      raise exception 'Invalid Live View update.' using errcode = '22023';
    end if;
    update fleet_internal.live_view_sessions s
      set snapshot = case when action = 'publish' then frame else s.snapshot end,
          paused = action = 'pause', updated_at = statement_timestamp(), source_id = session_id
      from fleet_internal.live_view_audit a, public.fleet_employees e, public.fleets f
      where s.id = a.id and s.employee_user_id = actor and e.user_id = actor
        and e.fleet_id = a.fleet_id and not e.password_required
        and f.id = a.fleet_id and f.admin_user_id = a.admin_user_id
        and s.expires_at > statement_timestamp()
        and (action = 'publish' or s.source_id = session_id);
    return to_jsonb(found);
  end if;

  if not exists (select 1 from public.fleets f where f.id = fleet and f.admin_user_id = actor) then
    raise exception 'Only the Fleet Admin can open Live View.' using errcode = '42501';
  end if;
  if action = 'stop' then
    delete from fleet_internal.live_view_sessions s using fleet_internal.live_view_audit a
      where s.id = session_id and a.id = s.id and a.fleet_id = fleet and a.admin_user_id = actor;
    return null;
  end if;

  select e.user_id into target from public.fleet_employees e
    join auth.users u on u.id = e.user_id and u.raw_app_meta_data->>'account_type' = 'fleet_employee'
    where e.fleet_id = fleet and e.employee_id = employee_number and not e.password_required
      and not exists (select 1 from fleet_internal.employee_access_restrictions r where r.user_id = e.user_id);
  if target is null then
    raise exception 'This employee is unavailable for Live View.' using errcode = '42501';
  end if;

  if action = 'start' then
    insert into fleet_internal.live_view_audit (fleet_id, employee_user_id, admin_user_id)
      values (fleet, target, actor) returning id into watch_id;
    insert into fleet_internal.live_view_sessions (id, employee_user_id, expires_at)
      values (watch_id, target, statement_timestamp() + interval '12 seconds')
      on conflict (employee_user_id) do update set id = excluded.id, expires_at = excluded.expires_at,
        updated_at = null, source_id = null, snapshot = null, paused = true;
    return jsonb_build_object('id', watch_id);
  elsif action = 'read' then
    update fleet_internal.live_view_sessions s
      set expires_at = statement_timestamp() + interval '12 seconds'
      from fleet_internal.live_view_audit a
      where s.id = session_id and s.employee_user_id = target and s.id = a.id
        and a.fleet_id = fleet and a.admin_user_id = actor and s.expires_at > statement_timestamp()
      returning jsonb_build_object('frame', s.snapshot, 'paused', s.paused,
        'fresh', coalesce(s.updated_at > statement_timestamp() - interval '4 seconds', false))
      into result;
    return result;
  end if;
  raise exception 'Invalid Live View action.' using errcode = '22023';
end;
$$;

revoke all on function fleet_internal.live_view(text,text,text,uuid,jsonb) from public, anon, authenticated;
grant execute on function fleet_internal.live_view(text,text,text,uuid,jsonb) to authenticated;

create function public.fleet_admin_live_view(
  action text, fleet text default null, employee_number text default null,
  session_id uuid default null, frame jsonb default null
) returns jsonb language sql security invoker set search_path = '' as $$
  select fleet_internal.live_view(action, fleet, employee_number, session_id, frame);
$$;
revoke all on function public.fleet_admin_live_view(text,text,text,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.fleet_admin_live_view(text,text,text,uuid,jsonb) to authenticated;

select cron.schedule('rigtracker-live-view-cleanup', '30 seconds', $job$
  delete from fleet_internal.live_view_sessions where expires_at <= statement_timestamp()
$job$);
