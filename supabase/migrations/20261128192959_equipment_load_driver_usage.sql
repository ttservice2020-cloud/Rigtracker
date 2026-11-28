create function fleet_internal.fleet_equipment_usage_with_drivers(
  target_equipment uuid, before_time timestamptz, before_load uuid
)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  usage jsonb;
  unit public.fleet_equipment%rowtype;
begin
  -- The existing usage query checks fleet permissions before returning any load.
  usage := fleet_internal.fleet_equipment_usage(target_equipment, before_time, before_load);
  select * into strict unit from public.fleet_equipment e where e.id = target_equipment;

  return jsonb_set(usage, '{loads}', (
    with selected_loads as materialized (
      select j.value,j.ordinality,l.id,l.driver_id,l.second_driver_id,l.details,l.progress,
        coalesce(l.assigned_at,l.created_at) as assigned_at
      from jsonb_array_elements(usage->'loads') with ordinality j
      join public.fleet_dispatch_loads l on l.id = (j.value->>'id')::uuid and l.fleet_id = unit.fleet_id
    ), fleet_aliases as materialized (
      select a.equipment_id,a.unit_number,a.active_after,a.retired_at
      from fleet_internal.fleet_truck_unit_aliases a
      where unit.equipment_type = 'truck' and a.fleet_id = unit.fleet_id
        and (a.equipment_id = unit.id or a.unit_number = upper(unit.unit_number))
      union all
      select a.equipment_id,a.unit_number,a.active_after,a.retired_at
      from fleet_internal.fleet_trailer_unit_aliases a
      where unit.equipment_type = 'trailer' and a.fleet_id = unit.fleet_id
        and (a.equipment_id = unit.id or a.unit_number = upper(unit.unit_number))
    ), numbers as (
      select a.unit_number,a.active_after,a.retired_at from fleet_aliases a where a.equipment_id = unit.id
      union all
      select upper(unit.unit_number),max(a.retired_at),null
      from fleet_aliases a where a.unit_number = upper(unit.unit_number)
    ), evidence as (
      select l.id,m.driver_id::text as driver,m.truck_number as number,m.started_at as used_at
      from selected_loads l join fleet_internal.driver_load_odometer m on m.load_id = l.id and m.fleet_id = unit.fleet_id
      where unit.equipment_type = 'truck'
      union all
      select l.id,r.driver,r.number,r.used_at
      from selected_loads l
      cross join lateral (values
        (l.progress#>>'{relay,dropDriverId}',l.progress#>>'{relay,dropTruckNumber}',(l.progress#>>'{relay,droppedAt}')::timestamptz),
        (l.progress#>>'{relay,departDriverId}',l.progress#>>'{relay,departTruckNumber}',(l.progress#>>'{relay,departedAt}')::timestamptz)
      ) r(driver,number,used_at)
      where unit.equipment_type = 'truck' and l.progress ? 'relay'
      union all
      select l.id,h.offered_driver::text,h.trailer,h.picked_up_at
      from selected_loads l join fleet_internal.driver_yard_handoffs h on h.load_id = l.id and h.fleet_id = unit.fleet_id
      where unit.equipment_type = 'trailer'
      union all
      select l.id,l.driver_id::text,r.number,r.used_at
      from selected_loads l
      cross join lateral jsonb_each(case when jsonb_typeof(l.progress->'stops') = 'object'
        then l.progress->'stops' else '{}'::jsonb end) stop
      cross join lateral (values
        (stop.value->>'arrivalTrailer',(stop.value->>'arrivalAt')::timestamptz),
        (coalesce(nullif(stop.value#>>'{driverReport,pickedTrailer}',''),stop.value#>>'{driverReport,trailer}'),
          (stop.value->>'completedAt')::timestamptz)
      ) r(number,used_at)
      where unit.equipment_type = 'trailer' and l.second_driver_id is null
        and l.progress#>>'{relay,droppedAt}' is null
        and l.details->>'trailerType' is distinct from 'power_only'
        and stop.value#>>'{driverReport,trailerType}' is distinct from 'power_only'
    ), recorded as materialized (
      select distinct e.id,d.id as driver_id,d.name
      from evidence e join public.fleet_dispatch_drivers d on d.fleet_id = unit.fleet_id and d.id::text = e.driver
      where exists (
        select 1 from numbers n where n.unit_number = upper(btrim(e.number)) and e.used_at is not null
          and (n.active_after is null or e.used_at > n.active_after)
          and (n.retired_at is null or e.used_at <= n.retired_at)
      )
    ), load_drivers as (
      select r.id,r.driver_id,r.name,'recorded'::text as evidence from recorded r
      union all
      select l.id,d.id,d.name,'assigned'
      from selected_loads l join public.fleet_dispatch_drivers d on d.fleet_id = unit.fleet_id and d.id = l.driver_id
      where not exists (select 1 from recorded r where r.id = l.id)
        and (unit.equipment_type <> 'trailer' or l.details->>'trailerType' is distinct from 'power_only')
        and l.progress#>>array['driverResponses',d.id::text,'decision'] is distinct from 'rejected'
        and exists (
          select 1 from numbers n
          where n.unit_number = upper(btrim(l.details->>(unit.equipment_type||'Number')))
            and (n.active_after is null or l.assigned_at > n.active_after)
            and (n.retired_at is null or l.assigned_at <= n.retired_at)
        )
    )
    select coalesce(jsonb_agg(l.value || jsonb_build_object('drivers',coalesce((
      select jsonb_agg(jsonb_build_object('name',d.name,'evidence',d.evidence) order by d.name,d.driver_id)
      from load_drivers d where d.id = l.id
    ),'[]'::jsonb)) order by l.ordinality),'[]'::jsonb)
    from selected_loads l
  ));
end;
$$;

revoke all on function fleet_internal.fleet_equipment_usage_with_drivers(uuid,timestamptz,uuid)
  from public, anon, authenticated;
grant execute on function fleet_internal.fleet_equipment_usage_with_drivers(uuid,timestamptz,uuid) to authenticated;

create or replace function public.fleet_equipment_usage(target_equipment uuid, before_time timestamptz default null, before_load uuid default null)
returns jsonb language sql stable security invoker set search_path = ''
as $$
  select fleet_internal.fleet_equipment_usage_with_drivers(target_equipment,before_time,before_load);
$$;
