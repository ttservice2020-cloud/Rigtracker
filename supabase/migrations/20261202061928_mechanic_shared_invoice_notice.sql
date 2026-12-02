create function fleet_internal.add_shared_invoice_notice()
returns trigger
language plpgsql
set search_path to ''
as $function$
declare
 notice text;
begin
 select coalesce(data #>> '{template,invoice_notice}', data #>> '{template,footer}') into notice
 from public.mechanic_workspace
 where owner_id = new.sender and kind = 'branding';

 if nullif(btrim(notice), '') is not null then
  -- The recipient's invoice renderer also supports the existing footer key.
  new.snapshot := jsonb_set(new.snapshot, '{brand,template}',
   coalesce(new.snapshot #> '{brand,template}', '{}'::jsonb) || jsonb_build_object('footer', notice));
 end if;
 return new;
end;
$function$;

revoke all on function fleet_internal.add_shared_invoice_notice() from public, anon, authenticated;

create trigger add_shared_invoice_notice
 before insert on fleet_internal.mechanic_work_order_shares
 for each row when (new.snapshot->>'kind' = 'invoice')
 execute function fleet_internal.add_shared_invoice_notice();
