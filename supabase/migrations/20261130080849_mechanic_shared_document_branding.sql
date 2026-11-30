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
    (select snapshot,sent_at from fleet_internal.mechanic_work_order_shares where recipient=actor order by sent_at desc limit 250) inbox),'[]');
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
    where l.profile_user_id=actor and l.unlinked_at is null
  ) q),'[]');
 end if;
 if action is distinct from 'send' then raise exception 'Choose a valid action.' using errcode='22023'; end if;
 select * into doc from public.mechanic_workspace where id=document_id and owner_id=actor and kind in ('order','estimate','invoice');
 if not found then raise exception 'Save the document before sharing.' using errcode='42501'; end if;
 select u.id into target from auth.users u where u.deleted_at is null and (
 exists(select 1 from fleet_internal.owner_op_mechanic_links l where l.mechanic_id=actor and l.owner_id=u.id and destination='owner:'||u.id)
 or exists(select 1 from public.rigtracker_fleet_links l join public.fleets f on f.id=l.fleet_id where l.profile_user_id=actor
  and l.unlinked_at is null and f.admin_user_id=u.id and destination='fleet:'||f.id));
 if target is null then raise exception 'Select an active linked profile.' using errcode='42501'; end if;
 select jsonb_build_object('name',data->>'name','contact',data->>'contact','logo',data->>'logo') into brand from public.mechanic_workspace where owner_id=actor and kind='branding';
 insert into fleet_internal.mechanic_work_order_shares(sender,recipient,source,snapshot)
 values(actor,target,doc.id,jsonb_build_object('kind',doc.kind,'serial',doc.serial,'brand',brand,'data',
  case when doc.kind='invoice' then jsonb_build_object('number',doc.data->'number','business',doc.data->'business','customer',doc.data->'customer',
   'issued',doc.data->'issued','due',doc.data->'due','notes',doc.data->'notes','lines',doc.data->'lines')
  else jsonb_build_object('company',doc.data->'company','make',doc.data->'make','model',doc.data->'model','year',doc.data->'year',
   'vin',doc.data->'vin','plate',doc.data->'plate','mileage',doc.data->'mileage','description',doc.data->'description',
   'parts',doc.data->'parts','labor',doc.data->'labor','inspection',doc.data->'inspection') end))
 on conflict(source,recipient) do update set snapshot=excluded.snapshot,sent_at=now();
 return jsonb_build_object('sent',true);
end;
$function$;
