-- Platform access is granted out of band to one verified Auth user at a time.
-- A customer, fleet administrator, or user metadata change cannot add a member.
create table if not exists fleet_internal.platform_owners (
  user_id uuid primary key references auth.users(id) on delete cascade,
  granted_at timestamptz not null default now()
);
alter table fleet_internal.platform_owners enable row level security;
revoke all on fleet_internal.platform_owners from public, anon, authenticated, service_role;

create or replace function fleet_internal.get_platform_owner_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  actor_session uuid := nullif(auth.jwt() ->> 'session_id', '')::uuid;
  overview jsonb;
begin
  if actor is null or actor_session is null or not exists (
    select 1
    from fleet_internal.platform_owners owner
    join auth.users member on member.id = owner.user_id
    join auth.sessions session on session.id = actor_session and session.user_id = member.id
    where member.id = actor
      and member.email_confirmed_at is not null
      and member.deleted_at is null
      and not member.is_anonymous
      and member.raw_app_meta_data ->> 'account_type' = 'platform_owner'
      and (session.not_after is null or session.not_after > now())
  ) then
    raise exception 'Platform Owner access is required.' using errcode = '42501';
  end if;

  with profiles as (
    select user_id, profile_type, false as dispatch_access from public.rigtracker_profiles
    union all
    select admin_user_id, 'fleet_admin', false from public.fleets
    union all
    select user_id, 'office', office_is_official or 'dispatch' = any(office_permissions) from public.fleet_employees
  ), customer_profiles as (
    select p.*, u.email_confirmed_at is not null as confirmed, u.created_at, u.last_sign_in_at
    from profiles p
    join auth.users u on u.id = p.user_id
    where u.deleted_at is null and not u.is_anonymous
      and u.raw_app_meta_data ->> 'account_type' is distinct from 'platform_owner'
  )
  select jsonb_build_object(
    'total_profiles', count(*),
    'confirmed_accounts', count(distinct user_id) filter (where confirmed),
    'new_accounts', count(distinct user_id) filter (where confirmed and created_at >= now() - interval '30 days'),
    'recent_sign_ins', count(distinct user_id) filter (where confirmed and last_sign_in_at >= now() - interval '30 days'),
    'fleet_admin', count(*) filter (where profile_type = 'fleet_admin'),
    'owner_op', count(*) filter (where profile_type = 'driver'),
    'company_driver', count(*) filter (where profile_type = 'company_driver'),
    'mechanic', count(*) filter (where profile_type = 'mechanic'),
    'office', count(*) filter (where profile_type = 'office'),
    'dispatch_office', count(*) filter (where profile_type = 'office' and dispatch_access)
  )
  into overview
  from customer_profiles;

  return overview;
end;
$$;
revoke all on function fleet_internal.get_platform_owner_overview() from public, anon, authenticated, service_role;
grant execute on function fleet_internal.get_platform_owner_overview() to authenticated;

create or replace function public.get_platform_owner_overview()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select fleet_internal.get_platform_owner_overview();
$$;
revoke all on function public.get_platform_owner_overview() from public, anon, authenticated, service_role;
grant execute on function public.get_platform_owner_overview() to authenticated;
