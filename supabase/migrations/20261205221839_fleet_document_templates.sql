create function fleet_internal.document_template_access(target_fleet text, permissions text[])
returns boolean language sql stable security invoker set search_path = ''
as $$
  select (select auth.uid()) is not null and (
    fleet_internal.office_has_permission(target_fleet, 'official')
    or exists (
      select from unnest(permissions) as access(permission)
      where fleet_internal.office_has_permission(target_fleet, access.permission)
    )
  );
$$;
revoke all on function fleet_internal.document_template_access(text, text[]) from public, anon, authenticated;
grant execute on function fleet_internal.document_template_access(text, text[]) to authenticated;

create table public.fleet_document_templates (
  id uuid primary key default gen_random_uuid(),
  fleet_id text not null references public.fleets(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 100),
  destination text not null check (destination in ('leasing', 'invoices', 'contracts', 'forms')),
  definition jsonb not null check (
    jsonb_typeof(definition) = 'object' and octet_length(definition::text) <= 32768
    and coalesce(jsonb_typeof(definition->'fields') = 'array', false)
    and coalesce(jsonb_typeof(definition->'columns') = 'array', false)
    and jsonb_array_length(definition->'fields') between 1 and 40
    and jsonb_array_length(definition->'columns') <= 40
  ),
  view_permissions text[] not null default '{}',
  use_permissions text[] not null default '{}',
  version integer not null default 1,
  updated_at timestamptz not null default now(),
  unique (fleet_id, id),
  check (view_permissions <@ array['assets','dispatch','hr','payments','payroll','settlements']
     and use_permissions <@ array['assets','dispatch','hr','payments','payroll','settlements'])
);

create function fleet_internal.update_document_template_version()
returns trigger language plpgsql security invoker set search_path = ''
as $$
begin
  new.version := old.version + 1;
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function fleet_internal.update_document_template_version() from public, anon, authenticated;
create trigger update_document_template_version before update on public.fleet_document_templates
  for each row execute function fleet_internal.update_document_template_version();

create table public.fleet_template_files (
  id uuid primary key default gen_random_uuid(),
  fleet_id text not null,
  template_id uuid not null,
  template_version integer not null,
  title text not null check (char_length(btrim(title)) between 1 and 120),
  field_values jsonb not null check (jsonb_typeof(field_values) = 'object' and octet_length(field_values::text) <= 65536),
  template_snapshot jsonb not null,
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  foreign key (fleet_id, template_id) references public.fleet_document_templates(fleet_id, id) on delete cascade
);
create index fleet_template_files_template_date_idx
  on public.fleet_template_files (fleet_id, template_id, created_at desc, id desc);

create function fleet_internal.stamp_fleet_template_file()
returns trigger language plpgsql security invoker set search_path = ''
as $$
declare
  selected public.fleet_document_templates%rowtype;
begin
  select t.* into selected from public.fleet_document_templates t
    where t.fleet_id = new.fleet_id and t.id = new.template_id;
  if not found then
    raise exception 'This template is unavailable.' using errcode = '42501';
  end if;
  if selected.version <> new.template_version then
    raise exception 'The template changed. Open the latest version and try again.' using errcode = '40001';
  end if;
  if exists (
    select from jsonb_object_keys(new.field_values) as entry(id)
    where not exists (select from jsonb_array_elements(selected.definition->'fields') f where f->>'id' = entry.id)
  ) then
    raise exception 'This file has fields outside the selected template.' using errcode = '22023';
  end if;
  new.template_snapshot := jsonb_build_object(
    'title', selected.title, 'destination', selected.destination, 'definition', selected.definition
  );
  return new;
end;
$$;
revoke all on function fleet_internal.stamp_fleet_template_file() from public, anon, authenticated;
create trigger stamp_fleet_template_file before insert on public.fleet_template_files
  for each row execute function fleet_internal.stamp_fleet_template_file();

alter table public.fleet_document_templates enable row level security;
alter table public.fleet_template_files enable row level security;
revoke all on public.fleet_document_templates, public.fleet_template_files from public, anon, authenticated;
grant select on public.fleet_document_templates, public.fleet_template_files to authenticated;
grant insert (id,fleet_id,title,destination,definition,view_permissions,use_permissions),
  update (title,destination,definition,view_permissions,use_permissions)
  on public.fleet_document_templates to authenticated;
grant insert (id,fleet_id,template_id,template_version,title,field_values) on public.fleet_template_files to authenticated;

create policy fleet_document_templates_read on public.fleet_document_templates for select to authenticated
  using (fleet_internal.document_template_access(fleet_id, view_permissions || use_permissions));
create policy fleet_document_templates_add on public.fleet_document_templates for insert to authenticated
  with check (fleet_internal.office_has_permission(fleet_id, 'official'));
create policy fleet_document_templates_edit on public.fleet_document_templates for update to authenticated
  using (fleet_internal.office_has_permission(fleet_id, 'official'))
  with check (fleet_internal.office_has_permission(fleet_id, 'official'));

create policy fleet_template_files_read on public.fleet_template_files for select to authenticated
  using (exists (select from public.fleet_document_templates t where t.fleet_id = fleet_template_files.fleet_id
    and t.id = fleet_template_files.template_id));
create policy fleet_template_files_add on public.fleet_template_files for insert to authenticated
  with check (created_by = (select auth.uid()) and exists (
    select from public.fleet_document_templates t where t.fleet_id = fleet_template_files.fleet_id
      and t.id = fleet_template_files.template_id
      and fleet_internal.document_template_access(t.fleet_id, t.use_permissions)
  ));
