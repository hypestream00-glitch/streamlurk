-- StreamLurk -- filas independentes por slot
-- Executar apos 0014_presence_points.sql.

create table if not exists public.slot_queue_config (
  id smallint primary key default 1,
  enabled boolean not null default true,
  default_duration_hours integer not null default 4 check (default_duration_hours between 1 and 24),
  max_queues_per_user integer not null default 3 check (max_queues_per_user between 1 and 20),
  skip_offline_action text not null default 'remove' check (skip_offline_action in ('remove', 'keep')),
  allow_join_any_slot boolean not null default true,
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint slot_queue_config_singleton check (id = 1)
);

insert into public.slot_queue_config (id)
values (1)
on conflict (id) do nothing;

create table if not exists public.slot_queue_state (
  slot_id smallint primary key check (slot_id between 1 and 15),
  status text not null default 'empty' check (status in ('empty', 'waiting', 'loading', 'active', 'finished', 'error', 'closed')),
  current_user_id uuid references auth.users (id) on delete set null,
  current_queue_entry_id uuid,
  current_channel_slug text,
  started_at timestamptz,
  ends_at timestamptz,
  is_transitioning boolean not null default false,
  loading_started_at timestamptz,
  last_changed_at timestamptz,
  next_rotation_at timestamptz,
  is_closed boolean not null default false,
  updated_at timestamptz not null default now()
);

insert into public.slot_queue_state (slot_id)
select slot_id
from generate_series(1, 15) as slot_id
on conflict (slot_id) do nothing;

create table if not exists public.slot_queue_entries (
  id uuid primary key default gen_random_uuid(),
  slot_id smallint not null check (slot_id between 1 and 15),
  user_id uuid not null references auth.users (id) on delete cascade,
  position integer not null check (position >= 0),
  joined_at timestamptz not null default now(),
  status text not null default 'waiting' check (status in ('waiting', 'ready', 'loading', 'active', 'skipped', 'finished', 'left_queue')),
  priority_score numeric(14,4) not null default 0,
  estimated_entry_at timestamptz,
  ready_at timestamptz,
  loading_at timestamptz,
  started_at timestamptz,
  ended_at timestamptz,
  skip_count integer not null default 0 check (skip_count >= 0),
  skip_reason text,
  points integer not null default 0 check (points >= 0),
  eligible_seconds bigint not null default 0 check (eligible_seconds >= 0),
  streak_days integer not null default 0 check (streak_days >= 0),
  updated_at timestamptz not null default now(),
  constraint slot_queue_entries_unique_user_per_slot unique (slot_id, user_id)
);

create index if not exists slot_queue_entries_slot_position_idx
  on public.slot_queue_entries (slot_id, position asc);

create index if not exists slot_queue_entries_user_idx
  on public.slot_queue_entries (user_id, joined_at asc);

create table if not exists public.slot_queue_history (
  id uuid primary key default gen_random_uuid(),
  slot_id smallint not null check (slot_id between 1 and 15),
  user_id uuid not null references auth.users (id) on delete cascade,
  queue_entry_id uuid,
  username text,
  started_at timestamptz,
  ended_at timestamptz,
  total_seconds integer not null default 0 check (total_seconds >= 0),
  ended_status text not null check (ended_status in ('waiting', 'ready', 'loading', 'active', 'skipped', 'finished', 'left_queue')),
  skip_reason text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.slot_queue_snapshot (
  id smallint primary key default 1,
  generated_at timestamptz not null default now(),
  snapshot jsonb not null default '{}'::jsonb,
  manager_instance_id text,
  manager_lease_until timestamptz,
  updated_at timestamptz not null default now(),
  constraint slot_queue_snapshot_singleton check (id = 1)
);

insert into public.slot_queue_snapshot (id)
values (1)
on conflict (id) do nothing;

alter table public.slot_queue_config enable row level security;
alter table public.slot_queue_state enable row level security;
alter table public.slot_queue_entries enable row level security;
alter table public.slot_queue_history enable row level security;
alter table public.slot_queue_snapshot enable row level security;

drop policy if exists "slot_queue_config_select_authenticated" on public.slot_queue_config;
create policy "slot_queue_config_select_authenticated"
  on public.slot_queue_config for select
  using (auth.role() = 'authenticated');

drop policy if exists "slot_queue_state_select_authenticated" on public.slot_queue_state;
create policy "slot_queue_state_select_authenticated"
  on public.slot_queue_state for select
  using (auth.role() = 'authenticated');

drop policy if exists "slot_queue_entries_select_authenticated" on public.slot_queue_entries;
create policy "slot_queue_entries_select_authenticated"
  on public.slot_queue_entries for select
  using (auth.role() = 'authenticated');

drop policy if exists "slot_queue_history_select_authenticated" on public.slot_queue_history;
create policy "slot_queue_history_select_authenticated"
  on public.slot_queue_history for select
  using (auth.role() = 'authenticated');

drop policy if exists "slot_queue_snapshot_select_authenticated" on public.slot_queue_snapshot;
create policy "slot_queue_snapshot_select_authenticated"
  on public.slot_queue_snapshot for select
  using (auth.role() = 'authenticated');

drop trigger if exists slot_queue_config_set_updated_at on public.slot_queue_config;
create trigger slot_queue_config_set_updated_at
  before update on public.slot_queue_config
  for each row execute procedure public.set_updated_at();

drop trigger if exists slot_queue_state_set_updated_at on public.slot_queue_state;
create trigger slot_queue_state_set_updated_at
  before update on public.slot_queue_state
  for each row execute procedure public.set_updated_at();

drop trigger if exists slot_queue_entries_set_updated_at on public.slot_queue_entries;
create trigger slot_queue_entries_set_updated_at
  before update on public.slot_queue_entries
  for each row execute procedure public.set_updated_at();

drop trigger if exists slot_queue_snapshot_set_updated_at on public.slot_queue_snapshot;
create trigger slot_queue_snapshot_set_updated_at
  before update on public.slot_queue_snapshot
  for each row execute procedure public.set_updated_at();

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'slot_queue_state'
  ) then
    alter publication supabase_realtime add table public.slot_queue_state;
  end if;

  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'slot_queue_entries'
  ) then
    alter publication supabase_realtime add table public.slot_queue_entries;
  end if;

  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'slot_queue_snapshot'
  ) then
    alter publication supabase_realtime add table public.slot_queue_snapshot;
  end if;
end
$$;