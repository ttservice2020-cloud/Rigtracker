create table public.fleet_pay_schedules (
  fleet_id text not null references public.fleets(id) on delete cascade,
  pay_group text not null check (pay_group in ('default', 'hourly', 'salary', 'drivers')),
  periods_per_year smallint not null check (periods_per_year in (52, 26, 24, 12)),
  reference_start date,
  payday_offset smallint not null check (payday_offset between 0 and 31),
  primary key (fleet_id, pay_group),
  check (
    (periods_per_year in (52, 26) and reference_start is not null
      and reference_start between date '2020-01-01' and date '2100-12-31')
    or (periods_per_year in (24, 12) and reference_start is null)
  )
);

alter table public.fleet_pay_schedules enable row level security;
revoke all on public.fleet_pay_schedules from public, anon, authenticated;
grant select, insert, update, delete on public.fleet_pay_schedules to authenticated;

create policy fleet_pay_schedules_settlements_read
  on public.fleet_pay_schedules for select to authenticated
  using (pay_group in ('default', 'drivers') and fleet_internal.office_has_permission(fleet_id, 'settlements'));

create policy fleet_pay_schedules_payroll_manage
  on public.fleet_pay_schedules for all to authenticated
  using (fleet_internal.office_has_permission(fleet_id, 'payroll'))
  with check (fleet_internal.office_has_permission(fleet_id, 'payroll'));
