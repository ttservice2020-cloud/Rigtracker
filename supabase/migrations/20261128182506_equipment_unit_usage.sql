create table fleet_internal.equipment_past_assignments (
  id bigint generated always as identity primary key,
  equipment_id uuid not null references public.fleet_equipment(id) on delete cascade,
  driver_id uuid not null,
  driver_name text not null,
  ended_at timestamptz not null default clock_timestamp()
);
create index equipment_past_assignments_unit
  on fleet_internal.equipment_past_assignments (equipment_id, driver_id, ended_at desc);
revoke all on fleet_internal.equipment_past_assignments from public, anon, authenticated;

create function fleet_internal.record_ended_equipment_assignments()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if not old.link_active then return null; end if;

  insert into fleet_internal.equipment_past_assignments (equipment_id, driver_id, driver_name)
  select e.id, old.id, old.name
  from public.fleet_equipment e
  where e.fleet_id = old.fleet_id and (
    (e.equipment_type = 'truck' and upper(e.unit_number) = upper(old.assigned_truck_number)
      and (tg_op = 'DELETE' or not new.link_active or new.fleet_id <> old.fleet_id
        or upper(new.assigned_truck_number) is distinct from upper(old.assigned_truck_number)))
    or
    (e.equipment_type = 'trailer' and upper(e.unit_number) = upper(old.assigned_trailer_number)
      and old.assigned_trailer_type is distinct from 'power_only'
      and (tg_op = 'DELETE' or not new.link_active or new.fleet_id <> old.fleet_id
        or upper(new.assigned_trailer_number) is distinct from upper(old.assigned_trailer_number)
        or new.assigned_trailer_type = 'power_only'))
  );
  return null;
end;
$$;
revoke all on function fleet_internal.record_ended_equipment_assignments() from public, anon, authenticated;
create trigger record_ended_equipment_assignments
  after update of fleet_id, link_active, assigned_truck_number, assigned_trailer_number, assigned_trailer_type
  or delete on public.fleet_dispatch_drivers
  for each row execute function fleet_internal.record_ended_equipment_assignments();

create table fleet_internal.fleet_truck_unit_aliases (
  equipment_id uuid not null references public.fleet_equipment(id) on delete cascade,
  fleet_id text not null,
  unit_number text not null,
  retired_at timestamptz not null,
  active_after timestamptz,
  primary key (equipment_id, retired_at)
);
create index fleet_truck_alias_history
  on fleet_internal.fleet_truck_unit_aliases (fleet_id, unit_number, retired_at desc);
revoke all on fleet_internal.fleet_truck_unit_aliases from public, anon, authenticated;

create function fleet_internal.record_truck_unit_alias()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  insert into fleet_internal.fleet_truck_unit_aliases (equipment_id, fleet_id, unit_number, retired_at, active_after)
  select old.id, old.fleet_id, upper(old.unit_number), clock_timestamp(), max(a.retired_at)
  from fleet_internal.fleet_truck_unit_aliases a
  where a.fleet_id = old.fleet_id and a.unit_number = upper(old.unit_number);
  return new;
end;
$$;
revoke all on function fleet_internal.record_truck_unit_alias() from public, anon, authenticated;
create trigger record_truck_unit_alias
  before update of equipment_type, unit_number on public.fleet_equipment
  for each row when (old.equipment_type = 'truck'
    and (new.equipment_type <> old.equipment_type or upper(new.unit_number) <> upper(old.unit_number)))
  execute function fleet_internal.record_truck_unit_alias();

create index driver_load_odometer_equipment_unit
  on fleet_internal.driver_load_odometer (fleet_id, upper(btrim(truck_number)), started_at);
create index fleet_dispatch_loads_truck_unit
  on public.fleet_dispatch_loads (fleet_id, upper(btrim(details->>'truckNumber')))
  where status in ('current','completed');

create function fleet_internal.fleet_equipment_usage(target_equipment uuid, before_time timestamptz, before_load uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  unit public.fleet_equipment%rowtype;
  trailer_activity jsonb;
begin
  select * into unit from public.fleet_equipment e where e.id = target_equipment;
  if not found or not coalesce(
    fleet_internal.office_has_permission(unit.fleet_id,'assets')
    or fleet_internal.office_has_permission(unit.fleet_id,'dispatch'), false) then
    raise exception 'Equipment access is required.' using errcode = '42501';
  end if;

  if unit.equipment_type = 'trailer' then
    trailer_activity := fleet_internal.fleet_trailer_activity(unit.id, before_time, before_load);
  end if;

  return (
    with truck_numbers as materialized (
      select a.unit_number,a.active_after,a.retired_at
      from fleet_internal.fleet_truck_unit_aliases a
      where unit.equipment_type = 'truck' and a.equipment_id = unit.id
      union all
      select upper(unit.unit_number), max(a.retired_at), null
      from fleet_internal.fleet_truck_unit_aliases a
      where a.fleet_id = unit.fleet_id and a.unit_number = upper(unit.unit_number)
      having unit.equipment_type = 'truck'
    ), trailer_numbers as materialized (
      select a.unit_number,a.active_after,a.retired_at
      from fleet_internal.fleet_trailer_unit_aliases a
      where unit.equipment_type = 'trailer' and a.equipment_id = unit.id
      union all
      select upper(unit.unit_number), max(a.retired_at), null
      from fleet_internal.fleet_trailer_unit_aliases a
      where a.fleet_id = unit.fleet_id and a.unit_number = upper(unit.unit_number)
      having unit.equipment_type = 'trailer'
    ), truck_readings as materialized (
      select m.load_id,m.driver_id,m.started_at
      from truck_numbers n
      join fleet_internal.driver_load_odometer m
        on m.fleet_id = unit.fleet_id and upper(btrim(m.truck_number)) = n.unit_number
        and (n.active_after is null or m.started_at > n.active_after)
        and (n.retired_at is null or m.started_at <= n.retired_at)
    ), truck_relays as materialized (
      select l.id, event.driver, event.happened_at
      from public.fleet_dispatch_loads l
      cross join lateral (values
        (l.progress #>> '{relay,dropTruckNumber}', l.progress #>> '{relay,dropDriverId}',
          (l.progress #>> '{relay,droppedAt}')::timestamptz),
        (l.progress #>> '{relay,departTruckNumber}', l.progress #>> '{relay,departDriverId}',
          (l.progress #>> '{relay,departedAt}')::timestamptz)
      ) event(number,driver,happened_at)
      join truck_numbers n on n.unit_number = upper(btrim(event.number))
        and event.happened_at is not null
        and (n.active_after is null or event.happened_at > n.active_after)
        and (n.retired_at is null or event.happened_at <= n.retired_at)
      where l.fleet_id = unit.fleet_id and l.status in ('current','completed') and l.progress ? 'relay'
    ), candidates as (
      select m.load_id as id from truck_readings m
      union
      select r.id from truck_relays r
      union
      select l.id from truck_numbers n
      join public.fleet_dispatch_loads l
        on l.fleet_id = unit.fleet_id and upper(btrim(l.details->>'truckNumber')) = n.unit_number
        and l.status in ('current','completed')
        and (n.active_after is null or coalesce(l.assigned_at,l.created_at) > n.active_after)
        and (n.retired_at is null or coalesce(l.assigned_at,l.created_at) <= n.retired_at)
      where not exists (
        select 1 from fleet_internal.driver_load_odometer m
        where m.load_id = l.id and m.driver_id = l.driver_id
          and upper(btrim(m.truck_number)) <> n.unit_number
      )
      union
      select h.id from jsonb_to_recordset(trailer_activity->'history') h(id uuid)
      union
      select (trailer_activity #>> '{current_load,id}')::uuid where trailer_activity ? 'current_load'
    ), loads as (
      select l.id,l.pro_number as pro,l.return_of,l.updated_at
      from candidates c join public.fleet_dispatch_loads l on l.id = c.id
      where l.fleet_id = unit.fleet_id and l.status in ('current','completed')
        and (before_load is null or (l.updated_at,l.id) < (before_time,before_load))
      order by l.updated_at desc,l.id desc limit 26
    ), driver_evidence as (
      select a.driver_id,a.driver_name,a.ended_at as used_at
      from fleet_internal.equipment_past_assignments a where a.equipment_id = unit.id
      union all
      select d.id,d.name,m.started_at from truck_readings m
      join public.fleet_dispatch_drivers d on d.fleet_id = unit.fleet_id and d.id = m.driver_id
      union all
      select d.id,d.name,r.happened_at from truck_relays r
      join public.fleet_dispatch_drivers d on d.fleet_id = unit.fleet_id and d.id::text = r.driver
      union all
      select d.id,d.name,h.picked_up_at from trailer_numbers n
      join fleet_internal.driver_yard_handoffs h
        on h.fleet_id = unit.fleet_id and upper(btrim(h.trailer)) = n.unit_number and h.picked_up_at is not null
        and (n.active_after is null or h.picked_up_at > n.active_after)
        and (n.retired_at is null or h.picked_up_at <= n.retired_at)
      join public.fleet_dispatch_drivers d on d.fleet_id = unit.fleet_id and d.id = h.offered_driver
      union all
      select d.id,d.name,event.happened_at
      from public.fleet_dispatch_loads l
      join public.fleet_dispatch_drivers d on d.fleet_id = l.fleet_id and d.id = l.driver_id
      cross join lateral jsonb_each(case when jsonb_typeof(l.progress->'stops') = 'object'
        then l.progress->'stops' else '{}'::jsonb end) stop
      cross join lateral (values
        (stop.value->>'arrivalTrailer', (stop.value->>'arrivalAt')::timestamptz),
        (coalesce(nullif(stop.value#>>'{driverReport,pickedTrailer}',''),stop.value#>>'{driverReport,trailer}'),
          (stop.value->>'completedAt')::timestamptz)
      ) event(number,happened_at)
      join trailer_numbers n on n.unit_number = upper(btrim(event.number))
        and event.happened_at is not null
        and (n.active_after is null or event.happened_at > n.active_after)
        and (n.retired_at is null or event.happened_at <= n.retired_at)
      where before_load is null and l.fleet_id = unit.fleet_id and l.status in ('current','completed')
        and l.second_driver_id is null and l.progress#>>'{relay,droppedAt}' is null
        and l.details->>'trailerType' is distinct from 'power_only'
        and stop.value#>>'{driverReport,trailerType}' is distinct from 'power_only'
    ), past_drivers as (
      select distinct on (e.driver_id) e.driver_id,e.driver_name as name,e.used_at
      from driver_evidence e
      where before_load is null and not exists (
        select 1 from public.fleet_dispatch_drivers d
        where d.fleet_id = unit.fleet_id and d.id = e.driver_id and d.link_active and (
          (unit.equipment_type = 'truck' and upper(d.assigned_truck_number) = upper(unit.unit_number))
          or (unit.equipment_type = 'trailer' and upper(d.assigned_trailer_number) = upper(unit.unit_number)
            and d.assigned_trailer_type is distinct from 'power_only')
        )
      )
      order by e.driver_id,e.used_at desc
    )
    select jsonb_build_object(
      'drivers',coalesce((select jsonb_agg(jsonb_build_object('name',d.name) order by d.used_at desc,d.driver_id) from past_drivers d),'[]'::jsonb),
      'loads',coalesce((select jsonb_agg(to_jsonb(l) order by l.updated_at desc,l.id desc) from loads l),'[]'::jsonb)
    )
  );
end;
$$;

create function public.fleet_equipment_usage(target_equipment uuid, before_time timestamptz default null, before_load uuid default null)
returns jsonb language sql stable security invoker set search_path = ''
as $$
  select fleet_internal.fleet_equipment_usage(target_equipment,before_time,before_load);
$$;
revoke all on function fleet_internal.fleet_equipment_usage(uuid,timestamptz,uuid),
  public.fleet_equipment_usage(uuid,timestamptz,uuid) from public, anon, authenticated;
grant execute on function fleet_internal.fleet_equipment_usage(uuid,timestamptz,uuid),
  public.fleet_equipment_usage(uuid,timestamptz,uuid) to authenticated;
