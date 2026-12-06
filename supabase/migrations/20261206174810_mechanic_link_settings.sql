create table fleet_internal.mechanic_link_access (
  fleet_id text not null,
  mechanic_id uuid not null,
  channels text[] not null check (channels <@ array['dispatch','maintenance','safety']),
  inspection_access text not null check (inspection_access in ('none','view','sign')),
  equipment_scope text not null check (equipment_scope in ('all','selected')),
  equipment_ids uuid[] not null check (cardinality(equipment_ids) <= 500),
  share_documents boolean not null,
  revision integer not null,
  primary key (fleet_id, mechanic_id),
  foreign key (fleet_id, mechanic_id)
    references public.rigtracker_fleet_links(fleet_id, profile_user_id) on delete cascade
);
alter table fleet_internal.mechanic_link_access enable row level security;
revoke all on fleet_internal.mechanic_link_access from public, anon, authenticated;

-- A link without its own settings retains the access it had before this change.
create function fleet_internal.mechanic_message_channels(actor uuid, fleet text)
returns text[] language sql stable set search_path = '' as $$
  select case when fleet_internal.company_mechanic_is_linked(actor,fleet) then
    coalesce((select a.channels from fleet_internal.mechanic_link_access a
      where a.fleet_id=fleet and a.mechanic_id=actor),array['dispatch','maintenance','safety'])
    else array[]::text[] end;
$$;

create function fleet_internal.mechanic_inspection_access(actor uuid, fleet text, equipment uuid)
returns text language sql stable set search_path = '' as $$
  select case when fleet_internal.company_mechanic_is_linked(actor,fleet) then
    coalesce((select case when a.equipment_scope='all' or equipment=any(a.equipment_ids)
      then a.inspection_access else 'none' end from fleet_internal.mechanic_link_access a
      where a.fleet_id=fleet and a.mechanic_id=actor),'sign')
    else 'none' end;
$$;

create function fleet_internal.mechanic_documents_allowed(actor uuid, fleet text)
returns boolean language sql stable set search_path = '' as $$
  select fleet_internal.company_mechanic_is_linked(actor,fleet)
    and coalesce((select a.share_documents from fleet_internal.mechanic_link_access a
      where a.fleet_id=fleet and a.mechanic_id=actor),true);
$$;
revoke all on function fleet_internal.mechanic_message_channels(uuid,text),
  fleet_internal.mechanic_inspection_access(uuid,text,uuid),fleet_internal.mechanic_documents_allowed(uuid,text)
  from public, anon, authenticated;

create function fleet_internal.mechanic_link_settings(
  action text, target_fleet text, target_profile text, settings jsonb, expected_revision integer
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  mechanic uuid;
  access fleet_internal.mechanic_link_access%rowtype;
  channels text[];
  units uuid[];
  inspection text;
  scope text;
begin
  if actor is null or not fleet_internal.normal_employee_access() or not exists (
    select from public.fleets f where f.id=target_fleet and f.admin_user_id=actor
  ) then
    raise exception 'Fleet Admin access is required.' using errcode='42501';
  end if;

  select p.user_id into mechanic
  from public.rigtracker_fleet_links l join public.rigtracker_profiles p on p.user_id=l.profile_user_id
  where l.fleet_id=target_fleet and l.unlinked_at is null and p.profile_id=target_profile and p.profile_type='mechanic'
  for update of l;
  if not found then raise exception 'Choose an active linked mechanic.' using errcode='42501'; end if;

  select * into access from fleet_internal.mechanic_link_access a
    where a.fleet_id=target_fleet and a.mechanic_id=mechanic;
  if action = 'save' then
    if expected_revision is distinct from coalesce(access.revision,0) then
      raise exception 'These link settings changed. Reopen them to see the latest settings.' using errcode='40001';
    end if;
    inspection := settings->>'inspection_access';
    scope := settings->>'equipment_scope';
    if jsonb_typeof(settings->'channels') is distinct from 'array'
      or jsonb_typeof(settings->'equipment_ids') is distinct from 'array'
      or jsonb_typeof(settings->'share_documents') is distinct from 'boolean'
      or coalesce(inspection,'') not in ('none','view','sign') or coalesce(scope,'') not in ('all','selected') then
      raise exception 'Choose valid mechanic permissions.' using errcode='22023';
    end if;
    channels := array(select distinct value from jsonb_array_elements_text(settings->'channels') order by value);
    units := array(select distinct value::uuid from jsonb_array_elements_text(settings->'equipment_ids') order by value::uuid);
    if cardinality(channels)>3 or not channels <@ array['dispatch','maintenance','safety']
      or cardinality(units)>500 or exists (
        select from unnest(units) unit(id) where not exists (
          select from public.fleet_equipment e where e.id=unit.id and e.fleet_id=target_fleet
        )
      ) then
      raise exception 'Choose message departments and equipment from this fleet.' using errcode='22023';
    end if;
    insert into fleet_internal.mechanic_link_access as a
      (fleet_id,mechanic_id,channels,inspection_access,equipment_scope,equipment_ids,share_documents,revision)
      values(target_fleet,mechanic,channels,inspection,scope,units,(settings->>'share_documents')::boolean,1)
    on conflict(fleet_id,mechanic_id) do update set channels=excluded.channels,
      inspection_access=excluded.inspection_access,equipment_scope=excluded.equipment_scope,
      equipment_ids=excluded.equipment_ids,share_documents=excluded.share_documents,revision=a.revision+1
    returning * into access;
  elsif action is distinct from 'read' then
    raise exception 'Choose a link settings action.' using errcode='22023';
  end if;

  return jsonb_build_object(
    'channels',coalesce(access.channels,array['dispatch','maintenance','safety']),
    'inspection_access',coalesce(access.inspection_access,'sign'),
    'equipment_scope',coalesce(access.equipment_scope,'all'),
    'equipment_ids',coalesce(access.equipment_ids,array[]::uuid[]),
    'share_documents',coalesce(access.share_documents,true),
    'revision',coalesce(access.revision,0),
    'equipment',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'unit_number',e.unit_number,
      'type',e.equipment_type) order by e.equipment_type,e.unit_number,e.id)
      from public.fleet_equipment e where e.fleet_id=target_fleet),'[]'::jsonb)
  );
end;
$$;
revoke all on function fleet_internal.mechanic_link_settings(text,text,text,jsonb,integer) from public, anon, authenticated;
grant execute on function fleet_internal.mechanic_link_settings(text,text,text,jsonb,integer) to authenticated;

create function public.mechanic_link_settings(action text, target_fleet text, target_profile text,
  settings jsonb default null, expected_revision integer default null)
returns jsonb language sql security invoker set search_path = '' as $$
  select fleet_internal.mechanic_link_settings(action,target_fleet,target_profile,settings,expected_revision);
$$;
revoke all on function public.mechanic_link_settings(text,text,text,jsonb,integer) from public, anon, authenticated;
grant execute on function public.mechanic_link_settings(text,text,text,jsonb,integer) to authenticated;

create table fleet_internal.fleet_mechanic_work_order_shares (
  fleet_id text not null,
  mechanic_id uuid not null,
  report_id uuid not null references fleet_internal.annual_dot_repair_work_orders(report_id) on delete cascade,
  snapshot jsonb not null,
  sent_at timestamptz not null default now(),
  primary key (fleet_id, mechanic_id, report_id),
  foreign key (fleet_id, mechanic_id)
    references public.rigtracker_fleet_links(fleet_id, profile_user_id) on delete cascade
);
create index fleet_mechanic_work_order_shares_inbox_idx
  on fleet_internal.fleet_mechanic_work_order_shares (mechanic_id, sent_at desc);
create index fleet_mechanic_work_order_shares_report_idx
  on fleet_internal.fleet_mechanic_work_order_shares (report_id);
alter table fleet_internal.fleet_mechanic_work_order_shares enable row level security;
revoke all on fleet_internal.fleet_mechanic_work_order_shares from public, anon, authenticated;

create function fleet_internal.fleet_mechanic_work_order_transfer(
  action text, target_fleet text, target_mechanic uuid, target_equipment uuid, target_report uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  document jsonb;
begin
  if actor is null or not fleet_internal.normal_employee_access() or not exists (
    select from public.fleets f where f.id=target_fleet and f.admin_user_id=actor
  ) then
    raise exception 'Fleet Admin access is required.' using errcode='42501';
  end if;

  if action='recipients' then
    return coalesce((select jsonb_agg(jsonb_build_object('id',p.user_id,'name',
      coalesce(nullif(btrim(concat_ws(' ',p.first_name,p.last_name)),''),p.display_profile_id))
      order by p.first_name,p.last_name,p.user_id)
      from public.rigtracker_fleet_links l join public.rigtracker_profiles p on p.user_id=l.profile_user_id
      join auth.users u on u.id=p.user_id and u.deleted_at is null
      where l.fleet_id=target_fleet and fleet_internal.mechanic_documents_allowed(p.user_id,target_fleet)),'[]'::jsonb);
  end if;
  if action is distinct from 'send' then raise exception 'Choose a work order sharing action.' using errcode='22023'; end if;
  perform 1 from public.rigtracker_fleet_links l join auth.users u on u.id=l.profile_user_id and u.deleted_at is null
    where l.fleet_id=target_fleet and l.profile_user_id=target_mechanic and l.unlinked_at is null
    for update of l;
  if not found or not fleet_internal.mechanic_documents_allowed(target_mechanic,target_fleet) then
    raise exception 'Choose a linked mechanic with document sharing enabled.' using errcode='42501';
  end if;
  if not exists (select from public.fleet_equipment e where e.id=target_equipment and e.fleet_id=target_fleet) then
    raise exception 'Choose a work order from this fleet.' using errcode='42501';
  end if;
  document := fleet_internal.annual_dot_work_orders('get',target_equipment,target_report,null) - 'can_complete';

  insert into fleet_internal.fleet_mechanic_work_order_shares(fleet_id,mechanic_id,report_id,snapshot)
    values(target_fleet,target_mechanic,target_report,
      jsonb_build_object('kind','fleet_work_order','fleet',target_fleet,'data',document))
    on conflict(fleet_id,mechanic_id,report_id) do update set snapshot=excluded.snapshot,sent_at=now();
  return jsonb_build_object('sent',true);
end;
$$;
revoke all on function fleet_internal.fleet_mechanic_work_order_transfer(text,text,uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function fleet_internal.fleet_mechanic_work_order_transfer(text,text,uuid,uuid,uuid) to authenticated;

create function public.fleet_mechanic_work_order_transfer(action text, target_fleet text,
  target_mechanic uuid default null, target_equipment uuid default null, target_report uuid default null)
returns jsonb language sql security invoker set search_path = '' as $$
  select fleet_internal.fleet_mechanic_work_order_transfer(action,target_fleet,target_mechanic,target_equipment,target_report);
$$;
revoke all on function public.fleet_mechanic_work_order_transfer(text,text,uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function public.fleet_mechanic_work_order_transfer(text,text,uuid,uuid,uuid) to authenticated;

CREATE OR REPLACE FUNCTION fleet_internal.message_thread_visible(t fleet_internal.company_message_threads, actor uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select exists(select 1 from public.rigtracker_profiles p where p.user_id=actor and p.user_id=t.driver_id
        and (p.profile_type='company_driver' or (p.profile_type='driver' and t.kind<>'private'))
        and not p.password_required)
    or (t.kind='private' and t.staff_id=actor and 'staff'=any(fleet_internal.message_staff_scope(actor,t.fleet_id)))
    or (t.kind<>'private' and t.kind=any(fleet_internal.message_staff_scope(actor,t.fleet_id)))
    or t.kind=any(fleet_internal.mechanic_message_channels(actor,t.fleet_id));
$function$;

CREATE OR REPLACE FUNCTION fleet_internal.company_messaging(action text, fleet text, thread uuid, params jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid := auth.uid();
  scope text[];
  target_driver uuid;
  chat fleet_internal.company_message_threads%rowtype;
  channel text := params ->> 'kind';
  message_body text := coalesce(btrim(params ->> 'body'),'');
  attachment_path text := nullif(params ->> 'image_path','');
  message_id uuid;
  author_name text;
  history jsonb;
  last_seen_at timestamptz;
begin
  if actor is null then raise exception 'Sign in first.' using errcode='42501'; end if;
  if action='list' then
    return jsonb_build_object(
      'threads',coalesce((select jsonb_agg(
        jsonb_build_object('id',t.id,'fleet_id',t.fleet_id,'kind',t.kind,'mine',t.driver_id=actor,
         'profile_id',(select p.profile_id from public.rigtracker_profiles p where p.user_id=t.driver_id),
         'contact',case when t.driver_id=actor then case when t.kind='private' then coalesce(
              (select nullif(btrim(concat_ws(' ',first_name,last_name)),'') from public.fleet_employees where user_id=t.staff_id),
              'Fleet Official') else initcap(t.kind) end
            else coalesce((select nullif(btrim(concat_ws(' ',first_name,last_name)),'') from public.rigtracker_profiles where user_id=t.driver_id),'Company Driver') end,
         'unread',exists(select 1 from fleet_internal.company_messages pending
            where pending.thread_id=t.id and pending.sender_id<>actor and pending.created_at>coalesce(
              (select r.read_at from fleet_internal.company_message_reads r where r.thread_id=t.id and r.viewer_id=actor),
              '-infinity'::timestamptz)),
         'last_message',(select jsonb_build_object('id',m.id,'sender_id',m.sender_id,'body',case when m.body='' and m.image_path is not null then 'Photo' else left(m.body,140) end,'created_at',m.created_at)
           from fleet_internal.company_messages m where m.thread_id=t.id order by m.created_at desc,m.id desc limit 1))
          order by t.updated_at desc) from (
            select * from fleet_internal.company_message_threads t
             where t.kind<>'private' and fleet_internal.message_thread_visible(t,actor) order by t.updated_at desc limit 150
          ) t),'[]'::jsonb),
      'staff_fleet',(select jsonb_build_object('id',f.id,'scope',fleet_internal.message_staff_scope(actor,f.id))
        from public.fleets f where f.admin_user_id=actor
          or f.id=(select e.fleet_id from public.fleet_employees e where e.user_id=actor and not e.password_required)
        order by (f.admin_user_id=actor) desc limit 1),
      'mechanic_fleets',coalesce((select jsonb_agg(l.fleet_id order by l.fleet_id)
        from public.rigtracker_fleet_links l
        where l.profile_user_id=actor and cardinality(fleet_internal.mechanic_message_channels(actor,l.fleet_id))>0), '[]'::jsonb),
      'mechanic_channels',coalesce((select jsonb_object_agg(l.fleet_id,fleet_internal.mechanic_message_channels(actor,l.fleet_id))
        from public.rigtracker_fleet_links l
        where l.profile_user_id=actor and fleet_internal.company_mechanic_is_linked(actor,l.fleet_id)), '{}'::jsonb),
      'linked_fleets',coalesce((select jsonb_agg(l.fleet_id order by l.fleet_id) from public.rigtracker_fleet_links l
        where l.profile_user_id=actor and fleet_internal.message_driver_is_linked(actor,l.fleet_id,'dispatch')), '[]'::jsonb)
    );
  end if;
  if action='contacts' then
    scope := fleet_internal.message_staff_scope(actor,fleet);
    if not ('staff'=any(scope)) and cardinality(fleet_internal.mechanic_message_channels(actor,fleet))=0 then
      raise exception 'Fleet team access is required.' using errcode='42501';
    end if;
    return jsonb_build_object(
      'drivers',coalesce((select jsonb_agg(jsonb_build_object('profile_id',p.profile_id,'dispatch_driver_id',l.dispatch_driver_id,'profile_type',p.profile_type,'name',
           coalesce(nullif(btrim(concat_ws(' ',p.first_name,p.last_name)),''),case p.profile_type when 'driver' then 'Owner Op' else 'Company Driver' end))
           order by p.last_name,p.first_name)
        from public.rigtracker_profiles p join public.rigtracker_fleet_links l on l.profile_user_id=p.user_id
        where l.fleet_id=fleet and l.unlinked_at is null and p.profile_type in ('company_driver','driver') and not p.password_required), '[]'::jsonb),
      -- The previous frontend reads these arrays while the new site is deploying.
      'staff','[]'::jsonb, 'grants','[]'::jsonb);
  end if;
  if action='start' then
    if coalesce(channel,'') not in ('dispatch','safety','maintenance') then
      raise exception 'Choose Dispatch, Safety, or Maintenance.' using errcode='42501';
    end if;
    scope := fleet_internal.message_staff_scope(actor,fleet);
    if not ('staff'=any(scope)) and fleet_internal.company_mechanic_is_linked(actor,fleet)
      and not (channel=any(fleet_internal.mechanic_message_channels(actor,fleet))) then
      raise exception 'You do not have access to this team conversation.' using errcode='42501';
    end if;
    if 'staff'=any(scope) or fleet_internal.company_mechanic_is_linked(actor,fleet) then
      select p.user_id into target_driver from public.rigtracker_profiles p
      where p.profile_id=params ->> 'profile_id' and p.profile_type in ('company_driver','driver');
    else
      target_driver := actor;
    end if;
    if target_driver is null or not fleet_internal.message_driver_is_linked(target_driver,fleet,channel) then
      raise exception 'Choose an active linked driver in this fleet.' using errcode='42501';
    end if;
    if 'staff'=any(scope) and not (channel=any(scope)) then
      raise exception 'You do not have access to this team conversation.' using errcode='42501';
    end if;
    insert into fleet_internal.company_message_threads(fleet_id,driver_id,kind)
      values(fleet,target_driver,channel)
      on conflict(fleet_id,driver_id,kind,staff_id) do nothing returning * into chat;
    if not found then
      select * into chat from fleet_internal.company_message_threads
        where fleet_id=fleet and driver_id=target_driver and kind=channel and staff_id is null;
    end if;
    return jsonb_build_object('id',chat.id);
  end if;

  select * into chat from fleet_internal.company_message_threads where id=thread;
  if not found or not fleet_internal.message_thread_visible(chat,actor) then
    raise exception 'Conversation unavailable to this account.' using errcode='42501';
  end if;
  if action='thread' then
    select coalesce(jsonb_agg(to_jsonb(msg) - 'thread_id' order by msg.created_at,msg.id),'[]'::jsonb),
        max(msg.created_at)
      into history,last_seen_at
      from (select * from fleet_internal.company_messages where thread_id=chat.id
        order by created_at desc,id desc limit 150) msg;
    if params -> 'mark_read' = 'true'::jsonb and last_seen_at is not null then
      insert into fleet_internal.company_message_reads(thread_id,viewer_id,read_at)
        values(chat.id,actor,last_seen_at) on conflict(thread_id,viewer_id)
        do update set read_at=greatest(company_message_reads.read_at,excluded.read_at);
    end if;
    return jsonb_build_object(
      'can_send',fleet_internal.message_driver_is_linked(chat.driver_id,chat.fleet_id,chat.kind),
      'messages',history);
  end if;
  if action<>'send' then raise exception 'Unsupported messaging action.' using errcode='22023'; end if;
  if not fleet_internal.message_driver_is_linked(chat.driver_id,chat.fleet_id,chat.kind) then
    raise exception 'This conversation is closed for new messages.' using errcode='42501';
  end if;
  if char_length(message_body)>4000 or (message_body='' and attachment_path is null) then
    raise exception 'Enter a message up to 4,000 characters or attach a photo.' using errcode='22023';
  end if;
  message_id := (params ->> 'message_id')::uuid;
  if message_id is null then raise exception 'Message ID is missing.' using errcode='22023'; end if;
  if attachment_path is not null and (
    attachment_path !~ ('^'||chat.id||'/'||actor||'/'||message_id||'[.](jpg|png|webp|gif|heic|heif)$')
    or not exists(select 1 from storage.objects where bucket_id='company-message-images' and name=attachment_path)
  ) then raise exception 'Upload the photo to this conversation first.' using errcode='22023'; end if;
  if actor=chat.driver_id then
    select coalesce(nullif(btrim(concat_ws(' ',first_name,last_name)),''),case profile_type when 'driver' then 'Owner Op' else 'Company Driver' end)
      into author_name from public.rigtracker_profiles where user_id=actor;
  elsif fleet_internal.company_mechanic_is_linked(actor,chat.fleet_id) then
    select nullif(btrim(concat_ws(' ',first_name,last_name)),'') into author_name
      from public.rigtracker_profiles where user_id=actor;
    author_name := coalesce(author_name,'Maintenance');
  else
    select nullif(btrim(concat_ws(' ',first_name,last_name)),'') into author_name from public.fleet_employees where user_id=actor;
    author_name := coalesce(author_name,'Fleet Admin');
  end if;
  insert into fleet_internal.company_messages(id,thread_id,sender_id,sender_name,body,image_path)
    values(message_id,chat.id,actor,author_name,message_body,attachment_path) on conflict(id) do nothing;
  if found then update fleet_internal.company_message_threads set updated_at=clock_timestamp() where id=chat.id; end if;
  return '{}'::jsonb;
end;
$function$;

create or replace function fleet_internal.annual_dot_inspection(
  action text, target_equipment uuid, target_report uuid, payload jsonb
) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  unit public.fleet_equipment%rowtype;
  existing fleet_internal.annual_dot_inspection_reports%rowtype;
  allowed_to_sign boolean;
  mechanic_access text;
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
      where fleet_internal.mechanic_inspection_access(actor,e.fleet_id,e.id)<>'none'
    ),'[]'::jsonb);
  end if;

  select * into unit from public.fleet_equipment e where e.id = target_equipment;
  if not found then raise exception 'Equipment inspection access is required.' using errcode='42501'; end if;
  mechanic_access := fleet_internal.mechanic_inspection_access(actor,unit.fleet_id,unit.id);
  allowed_to_sign := mechanic_access='sign' or fleet_internal.office_has_permission(unit.fleet_id,'assets')
    or fleet_internal.office_has_permission(unit.fleet_id,'dispatch');
  if not allowed_to_sign and mechanic_access<>'view' then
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

create or replace function fleet_internal.annual_dot_work_orders(action text, target_equipment uuid, target_report uuid, notes text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  unit public.fleet_equipment%rowtype;
  work_order fleet_internal.annual_dot_repair_work_orders%rowtype;
  inspection fleet_internal.annual_dot_inspection_reports%rowtype;
  maintenance boolean;
  dispatch boolean;
  mechanic_access text;
  clean_notes text := nullif(btrim(notes),'');
begin
  if actor is null then raise exception 'Sign in to open work orders.' using errcode='42501'; end if;
  select * into unit from public.fleet_equipment e where e.id=target_equipment;
  if not found then raise exception 'Equipment work order access is required.' using errcode='42501'; end if;

  mechanic_access := fleet_internal.mechanic_inspection_access(actor,unit.fleet_id,unit.id);
  maintenance := fleet_internal.office_has_permission(unit.fleet_id,'assets') or mechanic_access='sign';
  dispatch := fleet_internal.office_has_permission(unit.fleet_id,'dispatch');
  if not (maintenance or dispatch or mechanic_access='view') then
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

CREATE OR REPLACE FUNCTION fleet_internal.mechanic_work_order_delivery(action text, document_id uuid, destination text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid:=auth.uid(); target uuid; doc public.mechanic_workspace%rowtype; brand jsonb;
begin
 if actor is null or not fleet_internal.normal_employee_access() then raise exception 'Sign in to continue.' using errcode='42501'; end if;
 if action='received' then
  return coalesce((select jsonb_agg(snapshot order by sent_at desc) from
    (select snapshot,sent_at from (
      select snapshot,sent_at from fleet_internal.mechanic_work_order_shares where recipient=actor
      union all
      select s.snapshot || jsonb_build_object('sent_at',s.sent_at),s.sent_at
      from fleet_internal.fleet_mechanic_work_order_shares s where s.mechanic_id=actor
        and exists (select from public.rigtracker_profiles p where p.user_id=actor
          and p.profile_type='mechanic' and not p.password_required)
    ) copies order by sent_at desc limit 250) inbox),'[]');
 end if;
 if not exists(select 1 from public.rigtracker_profiles where user_id=actor and profile_type='mechanic' and not password_required) then
  raise exception 'Mechanic access required.' using errcode='42501';
 end if;
 if action='destinations' then
  return coalesce((select jsonb_agg(q order by q.label) from (
   select 'owner:'||p.user_id as id,coalesce(nullif(trim(p.first_name||' '||p.last_name),''),p.display_profile_id) as label
    from fleet_internal.owner_op_mechanic_links l join public.rigtracker_profiles p on p.user_id=l.owner_id
    join auth.users u on u.id=p.user_id and u.deleted_at is null where l.mechanic_id=actor
   union all
   select 'fleet:'||l.fleet_id, 'Fleet: '||l.fleet_id from public.rigtracker_fleet_links l
    join public.fleets f on f.id=l.fleet_id join auth.users u on u.id=f.admin_user_id and u.deleted_at is null
    where l.profile_user_id=actor and fleet_internal.mechanic_documents_allowed(actor,l.fleet_id)
  ) q),'[]');
 end if;
 if action is null or action not in ('send','send_estimate') then raise exception 'Choose a valid action.' using errcode='22023'; end if;
 select * into doc from public.mechanic_workspace where id=document_id and owner_id=actor and kind in ('order','estimate','invoice')
   and (action <> 'send_estimate' or kind='order');
 if not found then raise exception 'Save the document before sharing.' using errcode='42501'; end if;
 select u.id into target from auth.users u where u.deleted_at is null and (
 exists(select 1 from fleet_internal.owner_op_mechanic_links l where l.mechanic_id=actor and l.owner_id=u.id and destination='owner:'||u.id)
 or exists(select 1 from public.rigtracker_fleet_links l join public.fleets f on f.id=l.fleet_id where l.profile_user_id=actor
  and fleet_internal.mechanic_documents_allowed(actor,l.fleet_id) and f.admin_user_id=u.id and destination='fleet:'||f.id));
 if target is null then raise exception 'Select an active linked profile.' using errcode='42501'; end if;
 select jsonb_build_object('name',data->>'name','contact',data->>'contact','logo',data->>'logo') into brand from public.mechanic_workspace where owner_id=actor and kind='branding';
 insert into fleet_internal.mechanic_work_order_shares(sender,recipient,source,snapshot)
 values(actor,target,doc.id,jsonb_build_object(
  'kind',case when action='send_estimate' then 'estimate' else doc.kind end,
  'serial',doc.serial,'work_order_number',doc.work_order_number,'brand',brand,'data',
  case when doc.kind='invoice' then jsonb_build_object('number',doc.data->'number','business',doc.data->'business','customer',doc.data->'customer',
   'issued',doc.data->'issued','due',doc.data->'due','notes',doc.data->'notes','lines',doc.data->'lines',
   'work_order_number',doc.data->'work_order_number','email',doc.data->'email',
   'work_details',case when jsonb_typeof(doc.data->'work_details')='object' then
    (select jsonb_object_agg(detail.key,detail.value) from jsonb_each(doc.data->'work_details') detail
     where detail.key in ('unit_number','make','model','year','vin','plate','mileage','tech_name','service_date','customer_phone','phone_extension'))
   end)
  else jsonb_build_object('company',doc.data->'company','make',doc.data->'make','model',doc.data->'model','year',doc.data->'year',
   'vin',doc.data->'vin','plate',doc.data->'plate','mileage',doc.data->'mileage','description',doc.data->'description',
   'parts',doc.data->'parts','labor',doc.data->'labor','shop_service',doc.data->'shop_service','unit_number',doc.data->'unit_number',
   'customer_phone',doc.data->'customer_phone','phone_extension',doc.data->'phone_extension',
   'work_order_number',case when action='send_estimate' then coalesce(doc.work_order_number,'WO-'||lpad(doc.serial::text,greatest(6,length(doc.serial::text)),'0')) end,
   'inspection',case when action='send' then doc.data->'inspection' end) end))
 on conflict(source,recipient) do update set snapshot=excluded.snapshot,sent_at=now();
 return jsonb_build_object('sent',true);
end;
$function$;
