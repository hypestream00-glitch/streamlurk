-- StreamLurk -- gerenciamento automatico global de slots + status de clientes
-- Executar apos 0010.

create table if not exists public.auto_slot_global_config (
  id smallint primary key default 1,
  enabled boolean not null default false,
  fill_empty_slots boolean not null default true,
  auto_switch boolean not null default true,
  skip_offline boolean not null default true,
  requeue_at_end boolean not null default true,
  no_repeat_before_hours_enabled boolean not null default false,
  no_repeat_before_hours integer not null default 4 check (no_repeat_before_hours between 1 and 168),
  duration_hours integer not null default 1 check (duration_hours between 0 and 72),
  duration_minutes integer not null default 0 check (duration_minutes between 0 and 59),
  global_queue text[] not null default '{}',
  favorites text[] not null default '{}',
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint auto_slot_global_config_singleton check (id = 1)
);

create table if not exists public.auto_slot_client_status (
  user_id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  display_name text,
  app_version text not null,
  total_slots integer not null default 15 check (total_slots >= 0),
  occupied_slots integer not null default 0 check (occupied_slots >= 0),
  slot_channels jsonb not null default '{}'::jsonb,
  is_online boolean not null default true,
  last_seen_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists auto_slot_client_status_last_seen_idx
  on public.auto_slot_client_status (last_seen_at desc);

create index if not exists auto_slot_client_status_online_idx
  on public.auto_slot_client_status (is_online, last_seen_at desc);

drop trigger if exists auto_slot_global_config_set_updated_at on public.auto_slot_global_config;
create trigger auto_slot_global_config_set_updated_at
  before update on public.auto_slot_global_config
  for each row execute procedure public.set_updated_at();

drop trigger if exists auto_slot_client_status_set_updated_at on public.auto_slot_client_status;
create trigger auto_slot_client_status_set_updated_at
  before update on public.auto_slot_client_status
  for each row execute procedure public.set_updated_at();

insert into public.auto_slot_global_config (id)
values (1)
on conflict (id) do nothing;

alter table public.auto_slot_global_config enable row level security;
alter table public.auto_slot_client_status enable row level security;

drop policy if exists "auto_slot_global_config_select_authenticated" on public.auto_slot_global_config;
create policy "auto_slot_global_config_select_authenticated"
  on public.auto_slot_global_config for select
  using (auth.role() = 'authenticated');

drop policy if exists "auto_slot_global_config_admin_update" on public.auto_slot_global_config;
create policy "auto_slot_global_config_admin_update"
  on public.auto_slot_global_config for update
  using (public.is_admin(auth.uid()))
  with check (public.is_admin(auth.uid()));

drop policy if exists "auto_slot_client_status_select_admin" on public.auto_slot_client_status;
create policy "auto_slot_client_status_select_admin"
  on public.auto_slot_client_status for select
  using (public.is_admin(auth.uid()));

drop policy if exists "auto_slot_client_status_self_upsert" on public.auto_slot_client_status;
create policy "auto_slot_client_status_self_upsert"
  on public.auto_slot_client_status for insert
  with check (auth.uid() = user_id);

drop policy if exists "auto_slot_client_status_self_update" on public.auto_slot_client_status;
create policy "auto_slot_client_status_self_update"
  on public.auto_slot_client_status for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'auto_slot_global_config'
  ) then
    alter publication supabase_realtime add table public.auto_slot_global_config;
  end if;

  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'auto_slot_client_status'
  ) then
    alter publication supabase_realtime add table public.auto_slot_client_status;
  end if;
end
$$;
