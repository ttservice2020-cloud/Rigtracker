create function fleet_internal.filter_shared_mechanic_invoice()
returns trigger
language plpgsql
set search_path to ''
as $function$
declare
 hidden jsonb;
 customer_data jsonb := new.snapshot->'data';
 visible_lines jsonb;
begin
 select data->'hidden_invoice_fields' into hidden
 from public.mechanic_workspace
 where id=new.source and owner_id=new.sender and kind='invoice';

 if jsonb_typeof(hidden) is distinct from 'array' or hidden='[]'::jsonb then
  return new;
 end if;

 customer_data := customer_data || jsonb_build_object('hidden_invoice_fields',hidden);
 if hidden ? 'job_description' then
  customer_data := customer_data - 'notes';
 end if;

 if jsonb_typeof(customer_data->'lines')='array' then
  select coalesce(jsonb_agg(
   case when coalesce(item->>'kind',
    case when item->>'description' ~* '^Labor( \(hours\))?$' then 'labor'
         when item->>'description' ~* '^Shop service$' then 'service'
         else 'part' end)='part'
   then
    (item - (case when hidden ? 'quantity' then array['quantity'] else array[]::text[] end)
          - (case when hidden ? 'unit_price' then array['rate'] else array[]::text[] end))
    || jsonb_build_object('kind','part','description',concat(
      case when not hidden ? 'part_description' then split_part(item->>'description',' · Part #',1) end,
      case when not hidden ? 'part_number' and strpos(item->>'description',' · Part #')>0
        then substr(item->>'description',strpos(item->>'description',' · Part #')) end
    ))
   else item end order by position
  ),'[]'::jsonb) into visible_lines
  from jsonb_array_elements(customer_data->'lines') with ordinality as entries(item,position);

  customer_data := jsonb_set(customer_data,'{lines}',visible_lines);
 end if;

 new.snapshot := jsonb_set(new.snapshot,'{data}',customer_data);
 return new;
end;
$function$;

revoke all on function fleet_internal.filter_shared_mechanic_invoice() from public, anon, authenticated;

-- The delivery RPC upserts the filtered INSERT snapshot on resend.
create trigger filter_shared_mechanic_invoice
 before insert on fleet_internal.mechanic_work_order_shares
 for each row when (new.snapshot->>'kind'='invoice')
 execute function fleet_internal.filter_shared_mechanic_invoice();
