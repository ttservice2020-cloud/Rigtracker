create function fleet_internal.fleet_truck_work_orders(
  target_fleet text, order_status text, unit_search text, before_order bigint
) returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  search text := lower(nullif(btrim(unit_search), ''));
begin
  if auth.uid() is null or not (
    fleet_internal.office_has_permission(target_fleet, 'assets')
    or fleet_internal.office_has_permission(target_fleet, 'dispatch')
  ) then
    raise exception 'Truck work order access is required.' using errcode='42501';
  end if;
  if order_status is null or order_status not in ('open', 'completed')
    or length(search)>40 or before_order<1 then
    raise exception 'Choose a valid work order filter.' using errcode='22023';
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'equipment_id', q.equipment_id, 'unit_number', q.unit_number, 'report_id', q.report_id,
      'number', q.number::text, 'test', q.is_test, 'inspection_date', q.inspection_date,
      'completed_at', q.completed_at
    ) order by q.number desc)
    from (
      select e.id as equipment_id,e.unit_number,w.report_id,w.number,i.is_test,i.inspection_date,w.completed_at
      from public.fleet_equipment e
      join fleet_internal.annual_dot_inspection_reports i on i.equipment_id=e.id
      join fleet_internal.annual_dot_repair_work_orders w on w.report_id=i.id
      where e.fleet_id=target_fleet and e.equipment_type='truck'
        and (w.completed_at is null)=(order_status='open')
        and (search is null or strpos(lower(e.unit_number),search)>0)
        and (before_order is null or w.number<before_order)
      order by w.number desc
      limit 31
    ) q
  ),'[]'::jsonb);
end;
$$;
revoke all on function fleet_internal.fleet_truck_work_orders(text,text,text,bigint) from public, anon, authenticated;
grant execute on function fleet_internal.fleet_truck_work_orders(text,text,text,bigint) to authenticated;

create function public.fleet_truck_work_orders(
  target_fleet text, order_status text default 'open', unit_search text default null, before_order bigint default null
) returns jsonb language sql stable security invoker set search_path = ''
as $$ select fleet_internal.fleet_truck_work_orders(target_fleet,order_status,unit_search,before_order); $$;
revoke all on function public.fleet_truck_work_orders(text,text,text,bigint) from public, anon, authenticated;
grant execute on function public.fleet_truck_work_orders(text,text,text,bigint) to authenticated;
