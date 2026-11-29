create table fleet_internal.office_pay_stub_status (
  fleet_id text not null references public.fleets(id) on delete cascade,
  employee_user_id uuid not null references auth.users(id),
  pay_date date not null check (pay_date between date '2020-01-01' and date '2100-12-31'),
  pay_year integer generated always as (extract(year from pay_date)::integer) stored,
  check_ref text not null check (length(check_ref) between 1 and 100),
  pay_period text check (length(pay_period) <= 100),
  sent_at timestamptz,
  updated_by uuid references auth.users(id) on delete set null,
  primary key (fleet_id, employee_user_id, pay_year, check_ref)
);
alter table fleet_internal.office_pay_stub_status enable row level security;
revoke all on fleet_internal.office_pay_stub_status from public, anon, authenticated;

create index office_pay_stub_status_date_idx
  on fleet_internal.office_pay_stub_status (fleet_id, pay_date);
create index office_pay_checks_date_idx
  on fleet_internal.payroll_paid_checks (fleet_id, paid_on desc, id desc)
  where settlement_id is null;

create function fleet_internal.office_pay_stub_checklist(
  action text, target_fleet text, from_date date, through_date date, target_check bigint,
  target_employee uuid, draft_date date, payment_reference text, draft_period text
) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  ref text := lower(nullif(btrim(payment_reference), ''));
  payment fleet_internal.payroll_paid_checks%rowtype;
  sent timestamptz;
begin
  if actor is null or not fleet_internal.office_has_permission(target_fleet, 'payroll') then
    raise exception 'Payroll access is required to open the pay stub checklist.' using errcode='42501';
  end if;

  if action = 'list' then
    if from_date is null or through_date is null or not isfinite(from_date) or not isfinite(through_date)
      or through_date < from_date or through_date - from_date > 366 then
      raise exception 'Choose a pay date range of one year or less.' using errcode='22023';
    end if;
    return coalesce((
      select jsonb_agg(to_jsonb(stub) order by stub.pay_date desc, stub.employee, stub.reference)
      from (
        select c.id::text as check_id, e.employee_id as employee_number,
          coalesce(nullif(btrim(concat_ws(' ', e.first_name, e.last_name)), ''), 'Office employee') as employee,
          c.paid_on as pay_date, c.check_ref as reference, c.statement->>'payPeriod' as pay_period,
          case when s.sent_at is null then 'not_sent' else 'sent' end as status, s.sent_at
        from fleet_internal.payroll_paid_checks c
        join public.fleet_employees e on e.fleet_id=c.fleet_id and e.user_id=c.employee_user_id
        left join fleet_internal.office_pay_stub_status s on s.fleet_id=c.fleet_id
          and s.employee_user_id=c.employee_user_id and s.pay_year=c.pay_year and s.check_ref=c.check_ref
        where c.fleet_id=target_fleet and c.settlement_id is null and c.paid_on between from_date and through_date
        union all
        select null, e.employee_id,
          coalesce(nullif(btrim(concat_ws(' ', e.first_name, e.last_name)), ''), 'Office employee'),
          s.pay_date, s.check_ref, s.pay_period, 'draft', null
        from fleet_internal.office_pay_stub_status s
        join public.fleet_employees e on e.fleet_id=s.fleet_id and e.user_id=s.employee_user_id
        where s.fleet_id=target_fleet and s.sent_at is null and s.pay_date between from_date and through_date
          and not exists (
            select 1 from fleet_internal.payroll_paid_checks c
            where c.fleet_id=s.fleet_id and c.employee_user_id=s.employee_user_id
              and c.pay_year=s.pay_year and c.check_ref=s.check_ref
          )
      ) stub
    ), '[]'::jsonb);
  end if;

  if action = 'mark_draft' then
    if draft_date is null or draft_date not between date '2020-01-01' and date '2100-12-31'
      or ref is null or length(ref) > 100 or ref like 'settlement:%' or length(draft_period) > 100 then
      raise exception 'Enter a valid pay date and payment reference.' using errcode='22023';
    end if;
    if not exists (select 1 from public.fleet_employees e where e.fleet_id=target_fleet and e.user_id=target_employee) then
      raise exception 'Choose an Office employee in this fleet.' using errcode='42501';
    end if;
    if exists (select 1 from fleet_internal.payroll_paid_checks c where c.fleet_id=target_fleet
      and c.employee_user_id=target_employee and c.pay_year=extract(year from draft_date)::integer and c.check_ref=ref) then
      raise exception 'A paid check is already recorded for this payment reference.' using errcode='23505';
    end if;
    insert into fleet_internal.office_pay_stub_status (fleet_id, employee_user_id, pay_date, check_ref, pay_period, updated_by)
      values (target_fleet, target_employee, draft_date, ref, draft_period, actor)
      on conflict (fleet_id, employee_user_id, pay_year, check_ref) do update
      set pay_date=excluded.pay_date, pay_period=excluded.pay_period, updated_by=excluded.updated_by
      where office_pay_stub_status.sent_at is null;
    return jsonb_build_object('status', 'draft');
  end if;

  if action is null or action not in ('mark_sent', 'mark_unsent') then
    raise exception 'Choose a pay stub checklist action.' using errcode='22023';
  end if;
  select c.* into payment
  from fleet_internal.payroll_paid_checks c
  join public.fleet_employees e on e.fleet_id=c.fleet_id and e.user_id=c.employee_user_id
  where c.id=target_check and c.fleet_id=target_fleet and c.settlement_id is null;
  if not found then
    raise exception 'This Office pay stub is unavailable.' using errcode='42501';
  end if;
  if action = 'mark_sent' then
    insert into fleet_internal.office_pay_stub_status as s
      (fleet_id, employee_user_id, pay_date, check_ref, sent_at, updated_by)
    values (target_fleet, payment.employee_user_id, payment.paid_on, payment.check_ref, clock_timestamp(), actor)
    on conflict (fleet_id, employee_user_id, pay_year, check_ref) do update
      set sent_at=coalesce(s.sent_at, excluded.sent_at), updated_by=case when s.sent_at is null then actor else s.updated_by end
    returning sent_at into sent;
  else
    update fleet_internal.office_pay_stub_status s set sent_at=null, updated_by=actor
    where s.fleet_id=target_fleet and s.employee_user_id=payment.employee_user_id
      and s.pay_year=payment.pay_year and s.check_ref=payment.check_ref and s.sent_at is not null;
  end if;
  return jsonb_build_object('status', case when sent is null then 'not_sent' else 'sent' end, 'sent_at', sent);
end;
$$;
revoke all on function fleet_internal.office_pay_stub_checklist(text,text,date,date,bigint,uuid,date,text,text)
  from public, anon, authenticated;
grant execute on function fleet_internal.office_pay_stub_checklist(text,text,date,date,bigint,uuid,date,text,text)
  to authenticated;

create function public.office_pay_stub_checklist(
  action text, target_fleet text, from_date date default null, through_date date default null,
  target_check bigint default null, target_employee uuid default null, draft_date date default null,
  payment_reference text default null, draft_period text default null
) returns jsonb language sql security invoker set search_path = ''
as $$
  select fleet_internal.office_pay_stub_checklist(action, target_fleet, from_date, through_date,
    target_check, target_employee, draft_date, payment_reference, draft_period);
$$;
revoke all on function public.office_pay_stub_checklist(text,text,date,date,bigint,uuid,date,text,text)
  from public, anon, authenticated;
grant execute on function public.office_pay_stub_checklist(text,text,date,date,bigint,uuid,date,text,text)
  to authenticated;
