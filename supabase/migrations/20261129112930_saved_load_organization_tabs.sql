create table public.fleet_dispatch_saved_load_tabs (
  id uuid primary key default gen_random_uuid(),
  fleet_id text not null references public.fleets(id) on delete cascade,
  name text not null check (name=btrim(name) and char_length(name) between 1 and 80
    and lower(name) not in ('all','unsorted')),
  unique (fleet_id,id)
);
create unique index fleet_dispatch_saved_load_tabs_name_idx
  on public.fleet_dispatch_saved_load_tabs(fleet_id,lower(name));

alter table public.fleet_dispatch_saved_load_tabs enable row level security;
revoke all on public.fleet_dispatch_saved_load_tabs from public, anon, authenticated;
grant select,delete on public.fleet_dispatch_saved_load_tabs to authenticated;
grant insert(fleet_id,name),update(name) on public.fleet_dispatch_saved_load_tabs to authenticated;

create policy fleet_dispatch_saved_load_tabs_access on public.fleet_dispatch_saved_load_tabs
  for all to authenticated
  using (fleet_internal.office_has_permission(fleet_id,'dispatch'))
  with check (fleet_internal.office_has_permission(fleet_id,'dispatch'));

alter table public.fleet_dispatch_saved_loads
  add column saved_tab_id uuid,
  add constraint fleet_dispatch_saved_loads_tab_fkey
    foreign key (fleet_id,saved_tab_id) references public.fleet_dispatch_saved_load_tabs(fleet_id,id)
    on delete set null (saved_tab_id);
create index fleet_dispatch_saved_loads_tab_idx on public.fleet_dispatch_saved_loads(fleet_id,saved_tab_id)
  where saved_tab_id is not null;
grant update(saved_tab_id) on public.fleet_dispatch_saved_loads to authenticated;
