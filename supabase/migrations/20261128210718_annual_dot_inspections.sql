create table fleet_internal.annual_dot_inspection_reports (
  id uuid primary key,
  equipment_id uuid not null references public.fleet_equipment(id) on delete cascade,
  inspection_date date not null,
  inspector text not null,
  result text not null check (result in ('pass','repair')),
  is_test boolean not null default false,
  signed_at timestamptz not null default clock_timestamp(),
  signed_by uuid references auth.users(id) on delete set null,
  report jsonb not null
);
create index annual_dot_inspection_history
  on fleet_internal.annual_dot_inspection_reports(equipment_id, inspection_date desc, signed_at desc, id desc);
revoke all on fleet_internal.annual_dot_inspection_reports from public, anon, authenticated;

create function fleet_internal.annual_dot_inspection(
  action text, target_equipment uuid, target_report uuid, payload jsonb
) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  unit public.fleet_equipment%rowtype;
  existing fleet_internal.annual_dot_inspection_reports%rowtype;
  allowed_to_sign boolean;
  mechanic boolean;
  checklist constant jsonb := $checklist$[["Brakes",["Service brakes","Parking brakes","Drums and rotors","Brake hoses and lines","Low-pressure warning","Tractor protection","Compressor","Electric brakes","Hydraulic brakes","Vacuum brakes","ABS","Automatic brake adjusters"]],["Couplings",["Fifth wheel","Pintle hook","Drawbar eye","Drawbar tongue","Safety chains or cables","Saddle mounts"]],["Exhaust",["Leaks and discharge","Routing and clearance"]],["Fuel",["Leaks","Filler cap","Tank mounting"]],["Lights and reflectors",["Required lamps and reflectors"]],["Cargo safety",["Loose equipment or cargo","Cargo restraint","Intermodal securement"]],["Steering",["Steering wheel play","Column","Front axle and steering components","Steering gearbox","Pitman arm","Power assist","Ball joints","Tie rods and drag links","Fasteners","Freedom of movement"]],["Suspension",["Axle positioning hardware","Spring assemblies","Torque and tracking components"]],["Frame",["Frame and mounting hardware","Wheel and tire clearance","Sliding axle assembly"]],["Tires",["Steering axle tires","Other tires"]],["Wheels and rims",["Lock or side rings","Wheels and rims","Fasteners","Welds"]],["Windshield glazing",["Glass and driver visibility"]],["Windshield wipers",["Wiper operation and condition"]],["Motorcoach seating",["Seat attachment"]],["Rear impact guard",["Guard condition, attachment, and dimensions"]]]$checklist$::jsonb;
  components jsonb;
  measurements jsonb := coalesce(payload->'measurements','[]'::jsonb);
  reading jsonb;
  kind text;
  component_key text;
  measurement numeric;
  inspection_day date;
  inspector_name text := nullif(btrim(payload->>'inspector'),'');
  carrier_name text := nullif(btrim(payload->>'carrier'),'');
  signature_name text := nullif(btrim(payload->>'signature'),'');
  defects text := nullif(btrim(payload->>'defects'),'');
  outcome text;
  is_test boolean := payload->'test' = 'true'::jsonb;
begin
  if actor is null then raise exception 'Sign in to open annual inspections.' using errcode='42501'; end if;

  if action = 'units' then
    return coalesce((
      select jsonb_agg(jsonb_build_object('id',e.id,'fleet',e.fleet_id,'unit_number',e.unit_number,
          'equipment_type',e.equipment_type) order by e.fleet_id,e.unit_number,e.id)
      from public.fleet_equipment e
      join public.rigtracker_fleet_links l on l.fleet_id=e.fleet_id and l.profile_user_id=actor and l.unlinked_at is null
      where fleet_internal.company_mechanic_is_linked(actor,e.fleet_id)
    ),'[]'::jsonb);
  end if;

  select * into unit from public.fleet_equipment e where e.id = target_equipment;
  if not found then raise exception 'Equipment inspection access is required.' using errcode='42501'; end if;
  mechanic := fleet_internal.company_mechanic_is_linked(actor,unit.fleet_id);
  allowed_to_sign := mechanic or fleet_internal.office_has_permission(unit.fleet_id,'assets')
    or fleet_internal.office_has_permission(unit.fleet_id,'dispatch');
  if not allowed_to_sign then
    raise exception 'Equipment inspection access is required.' using errcode='42501';
  end if;

  if action = 'history' then
    return jsonb_build_object(
      'equipment',jsonb_build_object('id',unit.id,'unit_number',unit.unit_number,'equipment_type',unit.equipment_type,
        'vin',unit.vin,'plate',unit.plate,'fleet',unit.fleet_id,'inspection_date',unit.inspection_date),
      'can_submit',allowed_to_sign,
      'reports',coalesce((
        select jsonb_agg(jsonb_build_object('id',r.id,'date',r.inspection_date,'inspector',r.inspector,'result',r.result,'test',r.is_test)
          order by r.inspection_date desc,r.signed_at desc,r.id desc)
        from fleet_internal.annual_dot_inspection_reports r where r.equipment_id=unit.id
      ),'[]'::jsonb));
  end if;

  if action = 'get' then
    select * into existing from fleet_internal.annual_dot_inspection_reports r
      where r.equipment_id=unit.id and r.id=target_report;
    if not found then raise exception 'Inspection report not found.' using errcode='P0002'; end if;
    return existing.report || jsonb_build_object('id',existing.id,'signed_at',existing.signed_at,'result',existing.result);
  end if;

  if action is distinct from 'submit' then raise exception 'Unknown inspection action.' using errcode='22023'; end if;
  if not allowed_to_sign then raise exception 'Maintenance access is required to sign an inspection.' using errcode='42501'; end if;
  if target_report is null or jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text)>65536 then
    raise exception 'Invalid inspection report.' using errcode='22023';
  end if;
  select * into existing from fleet_internal.annual_dot_inspection_reports r where r.id=target_report;
  if found then
    if existing.equipment_id=unit.id and existing.signed_by=actor then
      return jsonb_build_object('inspection_date',unit.inspection_date,'updated_at',unit.updated_at);
    end if;
    raise exception 'Inspection report identifier is already in use.' using errcode='22023';
  end if;

  inspection_day := (payload->>'date')::date;
  if inspection_day is null or inspector_name is null or carrier_name is null or signature_name is null
      or char_length(inspector_name)>120 or char_length(carrier_name)>160 or char_length(signature_name)>120
      or char_length(coalesce(defects,''))>4000 or char_length(coalesce(payload->>'location',''))>200
      or (not coalesce(is_test,false) and (payload->'qualified' is distinct from 'true'::jsonb
        or payload->'certified' is distinct from 'true'::jsonb))
      or jsonb_typeof(payload->'results') is distinct from 'object' then
    raise exception 'Complete the inspection details and inspector certification.' using errcode='22023';
  end if;

  select jsonb_agg(jsonb_build_object('name',g.value->>0,'items',items.values) order by g.ordinality)
  into components
  from jsonb_array_elements(checklist) with ordinality g
  cross join lateral (
    select jsonb_agg(jsonb_build_object('name',i.value,'result',payload->'results'->>
        ((g.ordinality-1)::text||'-'||(i.ordinality-1)::text)) order by i.ordinality) as values
    from jsonb_array_elements(g.value->1) with ordinality i
  ) items;

  if exists (
    select 1 from jsonb_array_elements(components) g
    cross join lateral jsonb_array_elements(g.value->'items') i
    where coalesce(i.value->>'result','') not in ('pass','repair','na')
  ) or not exists (
    select 1 from jsonb_array_elements(components) g
    cross join lateral jsonb_array_elements(g.value->'items') i
    where i.value->>'result' in ('pass','repair')
  ) then
    raise exception 'Choose a result for each item and inspect at least one applicable component.' using errcode='22023';
  end if;
  outcome := case when exists (
    select 1 from jsonb_array_elements(components) g
    cross join lateral jsonb_array_elements(g.value->'items') i
    where i.value->>'result'='repair'
  ) then 'repair' else 'pass' end;
  if outcome='repair' and defects is null then
    raise exception 'Describe the items that need repair.' using errcode='22023';
  end if;

  if jsonb_typeof(measurements) is distinct from 'array' or jsonb_array_length(measurements)>150 then
    raise exception 'Invalid inspection measurements.' using errcode='22023';
  end if;
  for reading in select value from jsonb_array_elements(measurements) loop
    kind := reading->>'kind';
    if jsonb_typeof(reading->'value') is distinct from 'number'
        or kind is null or kind not in ('tread','stroke','lining','play') then
      raise exception 'Enter a valid measurement.' using errcode='22023';
    end if;
    measurement := (reading->>'value')::numeric;
    if measurement<0 or (kind<>'play' and nullif(btrim(reading->>'position'),'') is null)
        or char_length(coalesce(reading->>'position',''))>60 or char_length(coalesce(reading->>'brake',''))>80
        or (kind in ('stroke','lining') and nullif(btrim(reading->>'brake'),'') is null) then
      raise exception 'Complete the measurement details.' using errcode='22023';
    end if;
    if kind='tread' then
      if coalesce(reading->>'axle','') not in ('steer','other') then
        raise exception 'Choose a tire position type.' using errcode='22023';
      end if;
      component_key := case when reading->>'axle'='steer' then '9-0' else '9-1' end;
      if measurement < (case when reading->>'axle'='steer' then 4 else 2 end)
          and payload->'results'->>component_key <> 'repair' then
        raise exception 'Mark the tire item Needs repair for low tread depth.' using errcode='22023';
      end if;
    elsif kind='stroke' then
      component_key := '0-0';
      if jsonb_typeof(reading->'limit') is distinct from 'number' or (reading->>'limit')::numeric <= 0 then
        raise exception 'Enter the applicable pushrod stroke limit.' using errcode='22023';
      end if;
      if measurement > (reading->>'limit')::numeric and payload->'results'->>component_key <> 'repair' then
        raise exception 'Mark Service brakes Needs repair for a stroke above the entered limit.' using errcode='22023';
      end if;
    else
      component_key := case when kind='play' then '6-0' else '0-0' end;
    end if;
    if payload->'results'->>component_key='na' then
      raise exception 'Choose an applicable checklist result for each measurement.' using errcode='22023';
    end if;
  end loop;

  insert into fleet_internal.annual_dot_inspection_reports(id,equipment_id,inspection_date,inspector,result,is_test,signed_by,report)
  values (target_report,unit.id,inspection_day,inspector_name,outcome,coalesce(is_test,false),actor,jsonb_build_object(
    'date',inspection_day,'inspector',inspector_name,'carrier',carrier_name,'unit',unit.unit_number,
    'type',unit.equipment_type,'vin',unit.vin,'plate',unit.plate,'signature',signature_name,
    'location',nullif(btrim(payload->>'location'),''),'defects',defects,'components',components,
    'measurements',measurements,'test',coalesce(is_test,false),
    'qualified',not coalesce(is_test,false),'certified',not coalesce(is_test,false)))
  on conflict (id) do nothing;
  if not found then
    select * into existing from fleet_internal.annual_dot_inspection_reports r where r.id=target_report;
    if not found or existing.equipment_id<>unit.id or existing.signed_by is distinct from actor then
      raise exception 'Inspection report identifier is already in use.' using errcode='22023';
    end if;
  elsif outcome='pass' and not coalesce(is_test,false) then
    update public.fleet_equipment e set inspection_date=inspection_day
      where e.id=unit.id and (e.inspection_date is null or e.inspection_date<inspection_day);
  end if;
  return (select jsonb_build_object('inspection_date',e.inspection_date,'updated_at',e.updated_at)
    from public.fleet_equipment e where e.id=unit.id);
end;
$$;

revoke all on function fleet_internal.annual_dot_inspection(text,uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function fleet_internal.annual_dot_inspection(text,uuid,uuid,jsonb) to authenticated;

create function public.annual_dot_inspection(
  action text, target_equipment uuid default null, target_report uuid default null, payload jsonb default '{}'::jsonb
) returns jsonb language sql security invoker set search_path = ''
as $$
  select fleet_internal.annual_dot_inspection(action,target_equipment,target_report,payload);
$$;
revoke all on function public.annual_dot_inspection(text,uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.annual_dot_inspection(text,uuid,uuid,jsonb) to authenticated;
