create function fleet_internal.fleet_load_processing_details(target_fleet text, target_load uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  result jsonb;
begin
  if auth.uid() is null or not fleet_internal.office_has_permission(target_fleet, 'bol_payments') then
    raise exception 'Load Processing access is required.' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'route_number', nullif(l.details ->> 'routeNumber', ''),
    'pickup_number', nullif(l.details ->> 'pickupNumber', ''),
    'commodity', nullif(l.details ->> 'commodity', ''),
    'drivers', concat_ws(' / ', primary_driver.name, secondary_driver.name),
    'stops', route.stops,
    'paperwork', paperwork.files
  ) into result
  from public.fleet_dispatch_loads l
  left join public.fleet_dispatch_drivers primary_driver
    on primary_driver.fleet_id = l.fleet_id and primary_driver.id = l.driver_id
  left join public.fleet_dispatch_drivers secondary_driver
    on secondary_driver.fleet_id = l.fleet_id and secondary_driver.id = l.second_driver_id
  cross join lateral (
    select coalesce(jsonb_agg(jsonb_build_object(
      'kind', s.kind,
      'company', s.info ->> 'company',
      'address', s.info ->> 'address',
      'city', s.info ->> 'city',
      'state', s.info ->> 'state',
      'zip', s.info ->> 'zip',
      'date', s.info ->> 'date',
      'from', s.info ->> 'from',
      'to', s.info ->> 'to',
      'zone', s.info ->> 'zone'
    ) order by s.sequence_no), '[]'::jsonb) as stops
    from fleet_internal.workflow_stops(l.details) s
  ) route
  cross join lateral (
    select coalesce(jsonb_agg(jsonb_build_object(
      'kind', s.kind,
      'company', s.info ->> 'company',
      'bol', report.value ->> 'bol',
      'path', file.path
    ) order by s.sequence_no, file.file_order), '[]'::jsonb) as files
    from fleet_internal.workflow_stops(l.details) s
    cross join lateral (select l.progress #> array['stops', s.stop_key, 'driverReport'] as value) report
    cross join lateral fleet_internal.driver_report_documents(report.value) file
    where starts_with(file.path, l.id::text || '/')
  ) paperwork
  where l.fleet_id = target_fleet and l.id = target_load and l.status = 'completed';

  if not found then
    raise exception 'This completed load is no longer available.' using errcode = 'P0002';
  end if;
  return result;
end;
$$;

create function public.fleet_load_processing_details(target_fleet text, target_load uuid)
returns jsonb
language sql stable security invoker set search_path = ''
as $$
  select fleet_internal.fleet_load_processing_details(target_fleet, target_load);
$$;

revoke all on function fleet_internal.fleet_load_processing_details(text, uuid),
  public.fleet_load_processing_details(text, uuid)
  from public, anon, authenticated;
grant execute on function fleet_internal.fleet_load_processing_details(text, uuid),
  public.fleet_load_processing_details(text, uuid)
  to authenticated;
