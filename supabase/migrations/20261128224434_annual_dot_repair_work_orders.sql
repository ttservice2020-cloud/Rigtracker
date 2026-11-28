create table fleet_internal.annual_dot_repair_work_orders (
  report_id uuid primary key references fleet_internal.annual_dot_inspection_reports(id) on delete cascade,
  number bigint generated always as identity unique,
  opened_at timestamptz not null default clock_timestamp(),
  completed_at timestamptz,
  completed_by uuid references auth.users(id) on delete set null,
  repair_notes text check (repair_notes is null or char_length(repair_notes) between 1 and 4000),
  check ((completed_at is null) = (repair_notes is null))
);
revoke all on fleet_internal.annual_dot_repair_work_orders from public, anon, authenticated;

create function fleet_internal.create_annual_dot_repair_work_order()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  insert into fleet_internal.annual_dot_repair_work_orders (report_id) values (new.id)
    on conflict (report_id) do nothing;
  return null;
end;
$$;
revoke all on function fleet_internal.create_annual_dot_repair_work_order() from public, anon, authenticated;

create trigger create_annual_dot_repair_work_order
after insert on fleet_internal.annual_dot_inspection_reports
for each row when (new.result = 'repair')
execute function fleet_internal.create_annual_dot_repair_work_order();

create function fleet_internal.annual_dot_inspection_with_work_order(
  action text, target_equipment uuid, target_report uuid, payload jsonb
) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  response jsonb;
  work_order_number bigint;
begin
  -- The existing inspection function authorizes the caller and equipment before this lookup.
  response := fleet_internal.annual_dot_inspection(action,target_equipment,target_report,payload);
  if action in ('submit','get') then
    select w.number into work_order_number from fleet_internal.annual_dot_repair_work_orders w
    join fleet_internal.annual_dot_inspection_reports i on i.id=w.report_id
    where i.id=target_report and i.equipment_id=target_equipment;
    return response || jsonb_build_object('work_order_number',work_order_number);
  end if;

  if action='history' then
    return jsonb_set(response,'{reports}',(
      select coalesce(jsonb_agg(r.value || jsonb_build_object('work_order_number',w.number)
        order by r.ordinality),'[]'::jsonb)
      from jsonb_array_elements(response->'reports') with ordinality r
      left join fleet_internal.annual_dot_repair_work_orders w on w.report_id=(r.value->>'id')::uuid
    ));
  end if;
  return response;
end;
$$;
revoke all on function fleet_internal.annual_dot_inspection_with_work_order(text,uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function fleet_internal.annual_dot_inspection_with_work_order(text,uuid,uuid,jsonb) to authenticated;

create or replace function public.annual_dot_inspection(
  action text, target_equipment uuid default null, target_report uuid default null, payload jsonb default '{}'::jsonb
) returns jsonb language sql security invoker set search_path = ''
as $$
  select fleet_internal.annual_dot_inspection_with_work_order(action,target_equipment,target_report,payload);
$$;

create function fleet_internal.annual_dot_work_orders(action text, target_equipment uuid, target_report uuid, notes text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  unit public.fleet_equipment%rowtype;
  work_order fleet_internal.annual_dot_repair_work_orders%rowtype;
  inspection fleet_internal.annual_dot_inspection_reports%rowtype;
  maintenance boolean;
  dispatch boolean;
  clean_notes text := nullif(btrim(notes),'');
begin
  if actor is null then raise exception 'Sign in to open work orders.' using errcode='42501'; end if;
  select * into unit from public.fleet_equipment e where e.id=target_equipment;
  if not found then raise exception 'Equipment work order access is required.' using errcode='42501'; end if;

  maintenance := fleet_internal.office_has_permission(unit.fleet_id,'assets')
    or fleet_internal.company_mechanic_is_linked(actor,unit.fleet_id);
  dispatch := fleet_internal.office_has_permission(unit.fleet_id,'dispatch');
  if not (maintenance or dispatch) then
    raise exception 'Equipment work order access is required.' using errcode='42501';
  end if;

  if action='list' then
    return coalesce((
      select jsonb_agg(jsonb_build_object('report_id',w.report_id,'number',w.number,'test',i.is_test,
        'inspection_date',i.inspection_date,'completed_at',w.completed_at)
        order by (w.completed_at is not null),w.opened_at desc,w.number desc)
      from fleet_internal.annual_dot_repair_work_orders w
      join fleet_internal.annual_dot_inspection_reports i on i.id=w.report_id
      where i.equipment_id=unit.id
    ),'[]'::jsonb);
  end if;

  select * into inspection from fleet_internal.annual_dot_inspection_reports i
    where i.id=target_report and i.equipment_id=unit.id;
  if not found then raise exception 'Work order not found.' using errcode='P0002'; end if;

  select * into work_order from fleet_internal.annual_dot_repair_work_orders w where w.report_id=inspection.id;
  if not found then raise exception 'Work order not found.' using errcode='P0002'; end if;

  if action='complete' then
    if not (maintenance or (dispatch and inspection.is_test)) then
      raise exception 'Maintenance access is required to complete this work order.' using errcode='42501';
    end if;
    if clean_notes is null or char_length(clean_notes)>4000 then
      raise exception 'Enter the repair work performed in up to 4,000 characters.' using errcode='22023';
    end if;
    update fleet_internal.annual_dot_repair_work_orders w
      set completed_at=clock_timestamp(),completed_by=actor,repair_notes=clean_notes
      where w.report_id=inspection.id and w.completed_at is null returning w.* into work_order;
    if not found then raise exception 'This work order was already completed.' using errcode='55000'; end if;
  elsif action is distinct from 'get' then
    raise exception 'Unknown work order action.' using errcode='22023';
  end if;

  return jsonb_build_object('report_id',inspection.id,'number',work_order.number,
    'unit_number',unit.unit_number,'test',inspection.is_test,'inspector',inspection.inspector,
    'inspection_date',inspection.inspection_date,'defects',inspection.report->>'defects',
    'opened_at',work_order.opened_at,'completed_at',work_order.completed_at,'repair_notes',work_order.repair_notes,
    'can_complete',work_order.completed_at is null and (maintenance or (dispatch and inspection.is_test)),
    'failed_items',coalesce((
      select jsonb_agg(jsonb_build_object('group',g.value->>'name','name',i.value->>'name')
        order by g.ordinality,i.ordinality)
      from jsonb_array_elements(inspection.report->'components') with ordinality g
      cross join lateral jsonb_array_elements(g.value->'items') with ordinality i
      where i.value->>'result'='repair'
    ),'[]'::jsonb));
end;
$$;

revoke all on function fleet_internal.annual_dot_work_orders(text,uuid,uuid,text) from public, anon, authenticated;
grant execute on function fleet_internal.annual_dot_work_orders(text,uuid,uuid,text) to authenticated;

create function public.annual_dot_work_orders(
  action text, target_equipment uuid, target_report uuid default null, notes text default null
) returns jsonb language sql security invoker set search_path = ''
as $$
  select fleet_internal.annual_dot_work_orders(action,target_equipment,target_report,notes);
$$;
revoke all on function public.annual_dot_work_orders(text,uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.annual_dot_work_orders(text,uuid,uuid,text) to authenticated;
