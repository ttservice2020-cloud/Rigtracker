alter table public.fleet_employees
  add column office_can_edit_employee_cards boolean not null default false;

create table fleet_internal.office_employee_cards (
  employee_user_id uuid primary key references public.fleet_employees(user_id) on delete cascade,
  contact_email text check (length(contact_email) <= 254),
  phone text check (length(phone) <= 40),
  date_of_birth date check (isfinite(date_of_birth)),
  pay_type text check (pay_type in ('hourly', 'salary')),
  signature_image text check (length(signature_image) <= 180000),
  revision uuid not null default gen_random_uuid()
);
alter table fleet_internal.office_employee_cards enable row level security;
revoke all on fleet_internal.office_employee_cards from public, anon, authenticated;

-- Apply card access in the same transaction as the other Office access settings.
create function fleet_internal.office_profiles_with_cards(fleet text, action text, employee_number text, settings jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  admin boolean := exists(select 1 from public.fleets f where f.id=fleet and f.admin_user_id=auth.uid());
  result jsonb;
begin
  if action='edit' and settings ? 'can_edit_employee_cards' then
    if not admin then
      raise exception 'Only the Fleet Admin can grant Edit Employee Cards access.' using errcode='42501';
    end if;
    if jsonb_typeof(settings->'can_edit_employee_cards') is distinct from 'boolean' then
      raise exception 'Choose whether this employee can edit employee cards.' using errcode='22023';
    end if;
  end if;

  result := fleet_internal.office_profiles(fleet, action, employee_number, settings);
  if action='edit' and settings ? 'can_edit_employee_cards' then
    update public.fleet_employees e
    set office_can_edit_employee_cards=(settings->>'can_edit_employee_cards')::boolean
    where e.fleet_id=fleet and e.employee_id=employee_number;
  elsif action='list' and admin then
    select coalesce(jsonb_agg(r.value || jsonb_build_object(
      'office_can_edit_employee_cards', e.office_can_edit_employee_cards) order by r.ordinality), '[]'::jsonb)
    into result
    from jsonb_array_elements(result) with ordinality r
    join public.fleet_employees e on e.fleet_id=fleet and e.employee_id=(r.value->>'employee_id');
  end if;
  return result;
end;
$$;
revoke all on function fleet_internal.office_profiles_with_cards(text,text,text,jsonb) from public, anon, authenticated;
grant execute on function fleet_internal.office_profiles_with_cards(text,text,text,jsonb) to authenticated;

create or replace function public.office_profiles(fleet text, action text, employee_number text default null, settings jsonb default '{}')
returns jsonb language sql security invoker set search_path = ''
as $$ select fleet_internal.office_profiles_with_cards(fleet,action,employee_number,settings); $$;

create function fleet_internal.office_employee_card(
  action text, target_fleet text, employee_number text, details jsonb, expected_revision uuid
) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  account public.fleet_employees%rowtype;
  card fleet_internal.office_employee_cards%rowtype;
  given_name text := nullif(btrim(details->>'first_name'), '');
  surname text := nullif(btrim(details->>'last_name'), '');
  email text := nullif(btrim(details->>'contact_email'), '');
  phone_number text := nullif(btrim(details->>'phone'), '');
  birthday text := nullif(btrim(details->>'date_of_birth'), '');
  pay_basis text := nullif(btrim(details->>'pay_type'), '');
  signature text := nullif(btrim(details->>'signature_image'), '');
  signature_prefix constant text := 'data:image/jpeg;base64,';
  photo_bytes bytea;
begin
  if actor is null or not (
    exists(select 1 from public.fleets f where f.id=target_fleet and f.admin_user_id=actor)
    or exists(select 1 from public.fleet_employees e where e.fleet_id=target_fleet
      and e.user_id=actor and not e.password_required and e.office_can_edit_employee_cards)
  ) then
    raise exception 'Edit Employee Cards access is required.' using errcode='42501';
  end if;

  if action='list' then
    return coalesce((
      select jsonb_agg(jsonb_build_object('employee_id',e.employee_id,'first_name',e.first_name,'last_name',e.last_name,
        'office_role',e.office_role,'office_can_manage_profiles',e.office_can_manage_profiles)
        order by e.created_at desc,e.employee_id)
      from public.fleet_employees e where e.fleet_id=target_fleet
    ),'[]'::jsonb);
  end if;

  if action='save' then
    select * into account from public.fleet_employees e
    where e.fleet_id=target_fleet and e.employee_id=employee_number for update;
  elsif action='get' then
    select * into account from public.fleet_employees e
    where e.fleet_id=target_fleet and e.employee_id=employee_number;
  else
    raise exception 'Choose an employee card action.' using errcode='22023';
  end if;
  if not found then
    raise exception 'This employee is unavailable in the selected fleet.' using errcode='42501';
  end if;
  select * into card from fleet_internal.office_employee_cards c where c.employee_user_id=account.user_id;

  if action='save' then
    if jsonb_typeof(details) is distinct from 'object' or not (details ?& array[
      'first_name','last_name','contact_email','phone','date_of_birth','pay_type','signature_image'])
      or octet_length(details::text)>185000 or given_name is null or surname is null
      or exists (select 1 from jsonb_each(details) field where jsonb_typeof(field.value) not in ('string','null'))
      or length(given_name)>100 or length(surname)>100 then
      raise exception 'Enter the employee’s first and last name and valid card details.' using errcode='22023';
    end if;
    if length(email)>254 or email !~ '^[^[:space:]@]+@[^[:space:]@]+$' or length(phone_number)>40
      or pay_basis not in ('hourly','salary')
      or (birthday is not null and (birthday !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or not pg_input_is_valid(birthday,'date'))) then
      raise exception 'Check the contact information, date of birth, and pay type.' using errcode='22023';
    end if;
    if birthday::date > current_date then
      raise exception 'Choose a date of birth that has already occurred.' using errcode='22023';
    end if;
    if signature is not null then
      if length(signature)>180000 or not starts_with(signature,signature_prefix)
        or substr(signature,length(signature_prefix)+1) !~ '^[A-Za-z0-9+/]+={0,2}$'
        or mod(length(signature)-length(signature_prefix),4)<>0 then
        raise exception 'Choose a valid signature image.' using errcode='22023';
      end if;
      photo_bytes := decode(substr(signature,length(signature_prefix)+1),'base64');
      if length(photo_bytes)<4 or substr(photo_bytes,1,2)<>decode('ffd8','hex')
        or substr(photo_bytes,length(photo_bytes)-1,2)<>decode('ffd9','hex') then
        raise exception 'Choose a valid signature image.' using errcode='22023';
      end if;
    end if;
    if card.revision is distinct from expected_revision then
      raise exception 'This employee card changed. Reopen it to review the latest details.' using errcode='40001';
    end if;

    update public.fleet_employees set first_name=given_name,last_name=surname
    where user_id=account.user_id and (first_name,last_name) is distinct from (given_name,surname);
    insert into fleet_internal.office_employee_cards
      (employee_user_id,contact_email,phone,date_of_birth,pay_type,signature_image)
    values (account.user_id,email,phone_number,birthday::date,pay_basis,signature)
    on conflict (employee_user_id) do update set contact_email=excluded.contact_email,phone=excluded.phone,
      date_of_birth=excluded.date_of_birth,pay_type=excluded.pay_type,signature_image=excluded.signature_image,
      revision=gen_random_uuid()
    returning * into card;
    account.first_name := given_name;
    account.last_name := surname;
  end if;
  return jsonb_build_object('first_name',account.first_name,'last_name',account.last_name,
    'contact_email',card.contact_email,'phone',card.phone,'date_of_birth',card.date_of_birth,
    'pay_type',card.pay_type,'signature_image',card.signature_image,'revision',card.revision);
end;
$$;
revoke all on function fleet_internal.office_employee_card(text,text,text,jsonb,uuid) from public, anon, authenticated;
grant execute on function fleet_internal.office_employee_card(text,text,text,jsonb,uuid) to authenticated;

create function public.office_employee_card(
  action text, target_fleet text, employee_number text default null, details jsonb default null, expected_revision uuid default null
) returns jsonb language sql security invoker set search_path = ''
as $$ select fleet_internal.office_employee_card(action,target_fleet,employee_number,details,expected_revision); $$;
revoke all on function public.office_employee_card(text,text,text,jsonb,uuid) from public, anon, authenticated;
grant execute on function public.office_employee_card(text,text,text,jsonb,uuid) to authenticated;
