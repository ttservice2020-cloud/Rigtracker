
create table public.mechanic_workspace (
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null default auth.uid() references public.rigtracker_profiles(user_id) on delete cascade,
 serial bigint generated always as identity,
 kind text not null check(kind in ('order','estimate','invoice','record','asset','ledger','branding')),
 data jsonb not null check(jsonb_typeof(data)='object' and octet_length(data::text)<=131072),
 created_at timestamptz not null default now()
);
create index mechanic_workspace_owner_kind_idx on public.mechanic_workspace(owner_id,kind,serial desc);
create unique index mechanic_workspace_one_brand_idx on public.mechanic_workspace(owner_id) where kind='branding';
alter table public.mechanic_workspace enable row level security;
revoke all on public.mechanic_workspace from public,anon,authenticated;
grant select on public.mechanic_workspace to authenticated;
grant insert(kind,data),update(data) on public.mechanic_workspace to authenticated;
create policy mechanic_workspace_own on public.mechanic_workspace to authenticated using (owner_id=(select auth.uid()) and (select fleet_internal.normal_employee_access()) and exists(select 1 from public.rigtracker_profiles p where p.user_id=(select auth.uid()) and p.profile_type='mechanic' and not p.password_required)) with check (owner_id=(select auth.uid()) and (select fleet_internal.normal_employee_access()) and exists(select 1 from public.rigtracker_profiles p where p.user_id=(select auth.uid()) and p.profile_type='mechanic' and not p.password_required));
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('mechanic-private-records','mechanic-private-records',false,20971520,
 array['application/pdf','image/jpeg','image/png','image/webp','text/csv','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])
on conflict(id) do nothing;
create policy mechanic_private_records_owner on storage.objects to authenticated using (bucket_id='mechanic-private-records' and (storage.foldername(name))[1]=(select auth.uid())::text and (select fleet_internal.normal_employee_access()) and exists(select 1 from public.rigtracker_profiles p where p.user_id=(select auth.uid()) and p.profile_type='mechanic' and not p.password_required)) with check (bucket_id='mechanic-private-records' and (storage.foldername(name))[1]=(select auth.uid())::text and (select fleet_internal.normal_employee_access()) and exists(select 1 from public.rigtracker_profiles p where p.user_id=(select auth.uid()) and p.profile_type='mechanic' and not p.password_required));
create table fleet_internal.mechanic_work_order_shares (
 id uuid primary key default gen_random_uuid(),
 sender uuid not null references public.rigtracker_profiles(user_id) on delete cascade,
 recipient uuid not null references auth.users(id) on delete cascade,
 source uuid not null references public.mechanic_workspace(id) on delete cascade,
 snapshot jsonb not null, sent_at timestamptz not null default now(), unique(source,recipient)
);
create index mechanic_work_order_shares_recipient_idx on fleet_internal.mechanic_work_order_shares(recipient,sent_at desc);
alter table fleet_internal.mechanic_work_order_shares enable row level security;
revoke all on fleet_internal.mechanic_work_order_shares from public,anon,authenticated;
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
 select jsonb_build_object('name',data->>'name','contact',data->>'contact') into brand from public.mechanic_workspace where owner_id=actor and kind='branding';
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
revoke all on function fleet_internal.mechanic_work_order_delivery(text,uuid,text) from public,anon,authenticated;
grant execute on function fleet_internal.mechanic_work_order_delivery(text,uuid,text) to authenticated;
create function public.mechanic_work_order_delivery(action text, document_id uuid default null,destination text default null)
returns jsonb language sql security invoker set search_path='' as $$
 select fleet_internal.mechanic_work_order_delivery(action,document_id,destination);
$$;
revoke all on function public.mechanic_work_order_delivery(text,uuid,text) from public,anon,authenticated;
grant execute on function public.mechanic_work_order_delivery(text,uuid,text) to authenticated;

create unique index mechanic_workspace_ledger_import_idx on public.mechanic_workspace(owner_id,(data->>'import_key')) where kind='ledger' and data ? 'import_key';
