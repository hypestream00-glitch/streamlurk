-- StreamLurk -- estado central de presenca/rotacao/snapshot para distribuicao automatica
-- Executar apos 0011_auto_slot_management.sql.

alter table public.auto_slot_client_status
  add column if not exists app_connected boolean not null default true,
  add column if not exists connected_at timestamptz not null default now(),
  add column if not exists rotation_enabled boolean not null default false,
  add column if not exists rotation_channel_slug text,
  add column if not exists last_heartbeat_at timestamptz,
  add column if not exists status_checked boolean not null default false,
  add column if not exists is_live boolean not null default false,
  add column if not exists playback_available boolean not null default false,
  add column if not exists blocked boolean not null default false,
  add column if not exists removed boolean not null default false,
  add column if not exists last_kick_check_at timestamptz,
  add column if not exists assigned_slot_id smallint,
  add column if not exists last_assigned_at timestamptz,
  add column if not exists rotation_count integer not null default 0,
  add column if not exists error_code text,
  add column if not exists error_message text,
  add column if not exists title text,
  add column if not exists category text,
  add column if not exists thumbnail text,
  add column if not exists viewers integer;

create table if not exists public.auto_slot_rotation_snapshot (
  id smallint primary key default 1,
  generated_at timestamptz not null default now(),
  connected_users integer not null default 0,
  rotation_enabled_users integer not null default 0,
  eligible_online_users integer not null default 0,
  queued_users integer not null default 0,
  active_slots jsonb not null default '[]'::jsonb,
  queue jsonb not null default '[]'::jsonb,
  users jsonb not null default '[]'::jsonb,
  manager_instance_id text,
  manager_lease_until timestamptz,
  updated_at timestamptz not null default now(),
  constraint auto_slot_rotation_snapshot_singleton check (id = 1)
);

drop trigger if exists auto_slot_rotation_snapshot_set_updated_at on public.auto_slot_rotation_snapshot;
create trigger auto_slot_rotation_snapshot_set_updated_at
  before update on public.auto_slot_rotation_snapshot
  for each row execute procedure public.set_updated_at();

insert into public.auto_slot_rotation_snapshot (id)
values (1)
on conflict (id) do nothing;

alter table public.auto_slot_rotation_snapshot enable row level security;

drop policy if exists "auto_slot_rotation_snapshot_select_authenticated" on public.auto_slot_rotation_snapshot;
create policy "auto_slot_rotation_snapshot_select_authenticated"
  on public.auto_slot_rotation_snapshot for select
  using (auth.role() = 'authenticated');

-- Escrita via service_role (backend), sem policy de update/insert para client.

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'auto_slot_rotation_snapshot'
  ) then
    alter publication supabase_realtime add table public.auto_slot_rotation_snapshot;
  end if;
end
$$;
