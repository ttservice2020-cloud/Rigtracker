-- Reject still-unexpired tokens on surfaces that use the existing access guard.
create or replace function fleet_internal.normal_employee_access()
returns boolean language sql stable security definer set search_path = '' as $$
  select not exists (
    select 1 from fleet_internal.employee_access_restrictions where user_id=(select auth.uid())
  ) and not exists (
    select 1 from auth.users
    where id=(select auth.uid()) and deleted_at is not null
  );
$$;

create function fleet_internal.clear_deleted_account_push_devices()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from fleet_internal.driver_push_devices where user_id=old.id;
  return new;
end;
$$;

revoke all on function fleet_internal.clear_deleted_account_push_devices()
  from public, anon, authenticated;

create trigger clear_deleted_account_push_devices
after update of deleted_at on auth.users
for each row when (
  old.deleted_at is null and new.deleted_at is not null
)
execute function fleet_internal.clear_deleted_account_push_devices();
