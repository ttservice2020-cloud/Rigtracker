create table fleet_internal.standalone_account_deletions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  delete_after timestamptz not null,
  next_attempt timestamptz not null
);
alter table fleet_internal.standalone_account_deletions enable row level security;
revoke all on fleet_internal.standalone_account_deletions from public, anon, authenticated;

create or replace function fleet_internal.normal_employee_access()
returns boolean language sql stable security definer set search_path = '' as $$
  select not exists (
    select 1 from fleet_internal.employee_access_restrictions where user_id=(select auth.uid())
  ) and not exists (
    select 1 from auth.users where id=(select auth.uid()) and deleted_at is not null
  ) and not exists (
    select 1 from fleet_internal.standalone_account_deletions where user_id=(select auth.uid())
  );
$$;

create function fleet_internal.standalone_account_eligible(target uuid, email text, app_metadata jsonb)
returns boolean language sql stable set search_path = '' as $$
  select email is not null
    and lower(email) not like '%@fleet-login.rigtrackerpro.com'
    and (app_metadata->>'account_type') is distinct from 'fleet_employee'
    and not exists (select 1 from public.fleet_employees where user_id=target);
$$;
revoke all on function fleet_internal.standalone_account_eligible(uuid,text,jsonb)
  from public, anon, authenticated;

create function fleet_internal.standalone_account_deletion(target uuid, action text)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare deadline timestamptz;
begin
  -- Lock the Auth row so account state changes for the same account serialize.
  perform 1 from auth.users u where u.id=target and u.deleted_at is null
    and fleet_internal.standalone_account_eligible(u.id,u.email,u.raw_app_meta_data)
    for update;
  if not found then
    raise exception 'Standalone account unavailable' using errcode='42501';
  end if;

  if action='schedule' then
    deadline:=clock_timestamp()+interval '336 hours';
    insert into fleet_internal.standalone_account_deletions(user_id,delete_after,next_attempt)
      values(target,deadline,deadline) on conflict(user_id) do nothing;
  elsif action='reactivate' then
    delete from fleet_internal.standalone_account_deletions
      where user_id=target and delete_after>clock_timestamp();
  elsif action is distinct from 'status' then
    raise exception 'Invalid deletion action';
  end if;
  select delete_after into deadline from fleet_internal.standalone_account_deletions where user_id=target;
  return deadline;
end;
$$;

-- Service-role RPCs use a private definer for Auth and Vault access.
revoke all on function fleet_internal.standalone_account_deletion(uuid,text) from public, anon, authenticated;
grant usage on schema fleet_internal to service_role;
grant execute on function fleet_internal.standalone_account_deletion(uuid,text) to service_role;

create function public.standalone_account_deletion(target uuid, action text)
returns timestamptz language sql security invoker set search_path = '' as $$
  select fleet_internal.standalone_account_deletion(target,action);
$$;
revoke all on function public.standalone_account_deletion(uuid,text) from public, anon, authenticated;
grant execute on function public.standalone_account_deletion(uuid,text) to service_role;

create function fleet_internal.claim_account_deletions(worker_token text)
returns setof uuid language plpgsql security definer set search_path = '' as $$
begin
  if worker_token is null or not exists (
    select 1 from vault.decrypted_secrets
    where name='rigtracker_driver_push_worker' and decrypted_secret=worker_token
  ) then
    raise exception 'Invalid worker token' using errcode='42501';
  end if;

  return query
    with due as (
      select q.user_id from fleet_internal.standalone_account_deletions q
      join auth.users u on u.id=q.user_id
      where q.next_attempt<=now() and u.deleted_at is null
        and fleet_internal.standalone_account_eligible(u.id,u.email,u.raw_app_meta_data)
      order by q.next_attempt,q.user_id limit 20 for update of q skip locked
    )
    update fleet_internal.standalone_account_deletions q
    set next_attempt=now()+interval '5 minutes' from due
    where q.user_id=due.user_id returning q.user_id;
end;
$$;
revoke all on function fleet_internal.claim_account_deletions(text) from public, anon, authenticated;
grant execute on function fleet_internal.claim_account_deletions(text) to service_role;

create function public.claim_account_deletions(worker_token text)
returns setof uuid language sql security invoker set search_path = '' as $$
  select fleet_internal.claim_account_deletions(worker_token);
$$;
revoke all on function public.claim_account_deletions(text) from public, anon, authenticated;
grant execute on function public.claim_account_deletions(text) to service_role;

select cron.schedule('rigtracker-account-deletions','* * * * *',$job$
  select net.http_post(
    url:='https://pxxikzzfrcncwufpzdfp.supabase.co/functions/v1/delete-account',
    headers:=jsonb_build_object('Content-Type','application/json','x-rigtracker-worker',token.decrypted_secret),
    body:='{}'::jsonb, timeout_milliseconds:=60000)
  from vault.decrypted_secrets token
  where token.name='rigtracker_driver_push_worker' and exists (
    select 1 from fleet_internal.standalone_account_deletions q
    join auth.users u on u.id=q.user_id
    where q.next_attempt<=now() and u.deleted_at is null
      and fleet_internal.standalone_account_eligible(u.id,u.email,u.raw_app_meta_data)
  );
$job$);
