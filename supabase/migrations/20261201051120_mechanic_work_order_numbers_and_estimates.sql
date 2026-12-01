alter table public.mechanic_workspace
 add column work_order_number text,
 add column completed_at timestamptz,
 add constraint mechanic_workspace_work_order_number_format
 check (work_order_number is null or (kind = 'order' and work_order_number ~ '^[0-9]{9}$'));

create unique index mechanic_workspace_work_order_number_idx
 on public.mechanic_workspace (work_order_number)
 where work_order_number is not null;

create unique index mechanic_workspace_daily_invoice_number_idx
 on public.mechanic_workspace ((data->>'number'))
 where kind = 'invoice' and data->>'number' ~ '^INV-[0-9]{9}$';

create unique index if not exists mechanic_workspace_work_order_invoice_idx
 on public.mechanic_workspace (owner_id, (data->>'work_order_id'))
 where kind = 'invoice';

create table fleet_internal.mechanic_daily_document_counters (
 document_kind text not null check (document_kind in ('order','invoice')),
 work_date date not null,
 last_number integer not null check (last_number between 1 and 999),
 primary key (document_kind,work_date)
);
alter table fleet_internal.mechanic_daily_document_counters enable row level security;
revoke all on fleet_internal.mechanic_daily_document_counters from public, anon, authenticated;

create function fleet_internal.assign_mechanic_document_number()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
 work_date date := (statement_timestamp() at time zone 'America/New_York')::date;
 next_number integer;
 formatted_number text;
begin
 insert into fleet_internal.mechanic_daily_document_counters as counts(document_kind,work_date,last_number)
 values(new.kind,work_date,1)
 on conflict on constraint mechanic_daily_document_counters_pkey
 do update set last_number=counts.last_number+1 where counts.last_number<999
 returning last_number into next_number;

 if next_number is null then
  raise exception 'All 999 % numbers for today are in use.', new.kind using errcode='P0001';
 end if;

 formatted_number := to_char(work_date,'MMDDYY') || lpad(next_number::text,3,'0');
 if new.kind='order' then
  new.work_order_number := formatted_number;
 else
  new.data := new.data || jsonb_build_object('number','INV-' || formatted_number);
 end if;
 return new;
end;
$function$;
revoke all on function fleet_internal.assign_mechanic_document_number() from public, anon, authenticated;

create trigger mechanic_workspace_assign_document_number
 before insert on public.mechanic_workspace
 for each row when (new.kind in ('order','invoice'))
 execute function fleet_internal.assign_mechanic_document_number();

create function fleet_internal.keep_mechanic_invoice_number()
returns trigger
language plpgsql
set search_path to ''
as $function$
begin
 new.data := new.data || jsonb_build_object('number',old.data->>'number');
 return new;
end;
$function$;
revoke all on function fleet_internal.keep_mechanic_invoice_number() from public, anon, authenticated;

create trigger mechanic_workspace_keep_invoice_number
 before update of data on public.mechanic_workspace
 for each row when (old.kind='invoice' and old.data->>'number' ~ '^INV-[0-9]{9}$')
 execute function fleet_internal.keep_mechanic_invoice_number();

create function fleet_internal.complete_mechanic_work_order()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
 update public.mechanic_workspace
 set completed_at = new.created_at
 where id = (new.data->>'work_order_id')::uuid
   and owner_id = new.owner_id and kind = 'order' and completed_at is null;
 if not found then
  raise exception 'A valid draft work order is required for this invoice.' using errcode='23514';
 end if;
 return new;
end;
$function$;
revoke all on function fleet_internal.complete_mechanic_work_order() from public, anon, authenticated;

create trigger mechanic_workspace_complete_work_order
 after insert on public.mechanic_workspace
 for each row when (new.kind='invoice' and nullif(new.data->>'work_order_id','') is not null)
 execute function fleet_internal.complete_mechanic_work_order();

-- Preserve the original work orders for their invoices and past unit history.
update public.mechanic_workspace as draft
set completed_at=invoice.created_at
from public.mechanic_workspace as invoice
where invoice.kind='invoice' and draft.kind='order'
  and invoice.owner_id=draft.owner_id and invoice.data->>'work_order_id'=draft.id::text
  and draft.completed_at is null;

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
 if action is null or action not in ('send','send_estimate') then raise exception 'Choose a valid action.' using errcode='22023'; end if;
 select * into doc from public.mechanic_workspace where id=document_id and owner_id=actor and kind in ('order','estimate','invoice')
   and (action <> 'send_estimate' or kind='order');
 if not found then raise exception 'Save the document before sharing.' using errcode='42501'; end if;
 select u.id into target from auth.users u where u.deleted_at is null and (
 exists(select 1 from fleet_internal.owner_op_mechanic_links l where l.mechanic_id=actor and l.owner_id=u.id and destination='owner:'||u.id)
 or exists(select 1 from public.rigtracker_fleet_links l join public.fleets f on f.id=l.fleet_id where l.profile_user_id=actor
  and l.unlinked_at is null and f.admin_user_id=u.id and destination='fleet:'||f.id));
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
