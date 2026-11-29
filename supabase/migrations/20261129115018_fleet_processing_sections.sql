create table public.fleet_processing_sections (
  id uuid primary key default gen_random_uuid(),
  fleet_id text not null references public.fleets(id) on delete cascade,
  title text not null check (title=btrim(title) and char_length(title) between 1 and 80
    and lower(title) not in ('load processing','truck work orders','add section')),
  body text not null default '' check (char_length(body)<=4000),
  revision uuid not null default gen_random_uuid()
);
create unique index fleet_processing_sections_title_idx
  on public.fleet_processing_sections(fleet_id,lower(title));

alter table public.fleet_processing_sections enable row level security;
revoke all on public.fleet_processing_sections from public, anon, authenticated;
grant select on public.fleet_processing_sections to authenticated;
grant insert(fleet_id,title,body),update(title,body,revision) on public.fleet_processing_sections to authenticated;
create policy fleet_processing_sections_admin_access on public.fleet_processing_sections
  for all to authenticated
  using (exists(select 1 from public.fleets f where f.id=fleet_id and f.admin_user_id=(select auth.uid())))
  with check (exists(select 1 from public.fleets f where f.id=fleet_id and f.admin_user_id=(select auth.uid())));
