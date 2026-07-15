-- StreamLurk -- Slot 1 Premium com fila exclusiva, reserva e consumo atomico de pontos
-- Executar apos 0018_admin_presence_base_auth_users.sql.

alter table public.user_points_state
  add column if not exists reserved_points integer not null default 0 check (reserved_points >= 0);

create table if not exists public.premium_slot_settings (
  id smallint primary key default 1,
  enabled boolean not null default true,
  slot_id smallint not null default 1 check (slot_id between 1 and 15),
  entry_cost_points integer not null default 5000 check (entry_cost_points >= 0),
  duration_seconds integer not null default 28800 check (duration_seconds >= 1),
  max_queue_entries_per_user integer not null default 1 check (max_queue_entries_per_user between 1 and 10),
  max_queue_size integer not null default 500 check (max_queue_size between 1 and 5000),
  require_app_online boolean not null default true,
  require_live_online_at_activation boolean not null default true,
  require_rotation_enabled boolean not null default true,
  eligibility_grace_seconds integer not null default 300 check (eligibility_grace_seconds between 0 and 3600),
  ineligible_policy text not null default 'SKIP_AND_MOVE_TO_END' check (ineligible_policy in ('SKIP_AND_KEEP', 'SKIP_AND_MOVE_TO_END', 'REMOVE_FROM_QUEUE')),
  offline_grace_seconds integer not null default 300 check (offline_grace_seconds between 0 and 3600),
  offline_policy text not null default 'CONTINUE_COUNTDOWN' check (offline_policy in ('CONTINUE_COUNTDOWN', 'PAUSE_COUNTDOWN', 'END_SESSION')),
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint premium_slot_settings_singleton check (id = 1)
);

insert into public.premium_slot_settings (id)
values (1)
on conflict (id) do nothing;

create table if not exists public.point_reservations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  source_type text not null,
  source_id uuid,
  points integer not null check (points > 0),
  status text not null check (status in ('ACTIVE', 'CONSUMED', 'RELEASED', 'CANCELLED')),
  reserved_at timestamptz not null default now(),
  consumed_at timestamptz,
  released_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists point_reservations_user_status_idx
  on public.point_reservations (user_id, status);

create unique index if not exists point_reservations_active_source_unique_idx
  on public.point_reservations (source_type, source_id)
  where status = 'ACTIVE' and source_id is not null;

create table if not exists public.premium_queue_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  slot_id smallint not null default 1 check (slot_id between 1 and 15),
  status text not null default 'waiting' check (status in ('waiting', 'grace', 'ready', 'loading', 'active', 'completed', 'left_queue', 'cancelled', 'skipped')),
  joined_at timestamptz not null default now(),
  position integer not null check (position >= 1),
  reserved_points integer not null check (reserved_points >= 0),
  reservation_id uuid references public.point_reservations (id) on delete set null,
  idempotency_key text,
  eligibility_deadline_at timestamptz,
  skip_count integer not null default 0 check (skip_count >= 0),
  last_skip_reason text,
  activated_at timestamptz,
  cancelled_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists premium_queue_entries_slot_position_idx
  on public.premium_queue_entries (slot_id, position asc, joined_at asc);

create index if not exists premium_queue_entries_user_status_idx
  on public.premium_queue_entries (user_id, status);

create unique index if not exists premium_queue_entries_idempotency_unique_idx
  on public.premium_queue_entries (idempotency_key)
  where idempotency_key is not null;

create unique index if not exists premium_queue_entries_user_active_unique_idx
  on public.premium_queue_entries (user_id)
  where status in ('waiting', 'grace', 'ready', 'loading', 'active');

create table if not exists public.premium_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  slot_id smallint not null default 1 check (slot_id between 1 and 15),
  queue_entry_id uuid references public.premium_queue_entries (id) on delete set null,
  status text not null default 'active' check (status in ('active', 'completed', 'ended_early', 'cancelled')),
  cost_points integer not null check (cost_points >= 0),
  duration_seconds integer not null check (duration_seconds >= 1),
  started_at timestamptz not null,
  ends_at timestamptz not null,
  remaining_seconds integer not null check (remaining_seconds >= 0),
  player_confirmed_at timestamptz,
  offline_started_at timestamptz,
  completed_at timestamptz,
  ended_early_at timestamptz,
  end_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists premium_sessions_one_active_idx
  on public.premium_sessions (slot_id)
  where status = 'active';

create table if not exists public.premium_points_ledger (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  event_type text not null check (event_type in (
    'PREMIUM_POINTS_RESERVED',
    'PREMIUM_POINTS_RELEASED',
    'PREMIUM_POINTS_CONSUMED',
    'PREMIUM_POINTS_REFUNDED',
    'PREMIUM_QUEUE_JOINED',
    'PREMIUM_QUEUE_LEFT',
    'PREMIUM_SESSION_STARTED',
    'PREMIUM_SESSION_COMPLETED',
    'PREMIUM_SESSION_ENDED_EARLY',
    'PREMIUM_USER_SKIPPED'
  )),
  points_amount integer not null default 0,
  balance_before integer,
  balance_after integer,
  reserved_before integer,
  reserved_after integer,
  session_id uuid references public.premium_sessions (id) on delete set null,
  queue_entry_id uuid references public.premium_queue_entries (id) on delete set null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.premium_slot_settings enable row level security;
alter table public.point_reservations enable row level security;
alter table public.premium_queue_entries enable row level security;
alter table public.premium_sessions enable row level security;
alter table public.premium_points_ledger enable row level security;

drop policy if exists "premium_slot_settings_select_authenticated" on public.premium_slot_settings;
create policy "premium_slot_settings_select_authenticated"
  on public.premium_slot_settings for select
  using (auth.role() = 'authenticated');

drop policy if exists "premium_queue_entries_select_authenticated" on public.premium_queue_entries;
create policy "premium_queue_entries_select_authenticated"
  on public.premium_queue_entries for select
  using (auth.role() = 'authenticated');

drop policy if exists "premium_sessions_select_authenticated" on public.premium_sessions;
create policy "premium_sessions_select_authenticated"
  on public.premium_sessions for select
  using (auth.role() = 'authenticated');

drop policy if exists "point_reservations_select_self_or_admin" on public.point_reservations;
create policy "point_reservations_select_self_or_admin"
  on public.point_reservations for select
  using (auth.uid() = user_id or public.is_admin(auth.uid()));

drop policy if exists "premium_points_ledger_select_self_or_admin" on public.premium_points_ledger;
create policy "premium_points_ledger_select_self_or_admin"
  on public.premium_points_ledger for select
  using (auth.uid() = user_id or public.is_admin(auth.uid()));

drop trigger if exists premium_slot_settings_set_updated_at on public.premium_slot_settings;
create trigger premium_slot_settings_set_updated_at
  before update on public.premium_slot_settings
  for each row execute procedure public.set_updated_at();

drop trigger if exists point_reservations_set_updated_at on public.point_reservations;
create trigger point_reservations_set_updated_at
  before update on public.point_reservations
  for each row execute procedure public.set_updated_at();

drop trigger if exists premium_queue_entries_set_updated_at on public.premium_queue_entries;
create trigger premium_queue_entries_set_updated_at
  before update on public.premium_queue_entries
  for each row execute procedure public.set_updated_at();

drop trigger if exists premium_sessions_set_updated_at on public.premium_sessions;
create trigger premium_sessions_set_updated_at
  before update on public.premium_sessions
  for each row execute procedure public.set_updated_at();

create or replace function public.points_get_state(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  cfg public.points_runtime_config%rowtype;
  st public.user_points_state%rowtype;
  profile_status text := 'approved';
  now_ts timestamptz := now();
  heartbeat_age_seconds integer := null;
  effective_status text := 'offline';
  is_accumulating boolean := false;
  session_valid boolean := false;
  is_blocked boolean := false;
  message text := null;
  reserved_points_value integer := 0;
  available_points_value integer := 0;
begin
  select * into cfg from public.points_runtime_config where id = 1;
  if not found then
    insert into public.points_runtime_config (id) values (1)
    on conflict (id) do nothing;
    select * into cfg from public.points_runtime_config where id = 1;
  end if;

  select status into profile_status
  from public.profiles
  where id = p_user_id;

  is_blocked := profile_status = 'blocked';

  select * into st
  from public.user_points_state
  where user_id = p_user_id;

  if found and st.last_heartbeat_at is not null then
    heartbeat_age_seconds := greatest(0, floor(extract(epoch from (now_ts - st.last_heartbeat_at)))::integer);
  end if;

  if found and st.active_session_id is not null then
    session_valid := true;
  end if;

  if found and session_valid and heartbeat_age_seconds is not null then
    if heartbeat_age_seconds <= cfg.disconnect_timeout_seconds then
      effective_status := 'online';
    elsif heartbeat_age_seconds <= cfg.disconnect_timeout_seconds + cfg.grace_period_seconds then
      effective_status := 'reconnecting';
    else
      effective_status := 'offline';
    end if;
  end if;

  is_accumulating := cfg.enabled and session_valid and not is_blocked and effective_status = 'online';

  if is_blocked then
    message := 'Usuario bloqueado. Acumulo de pontos pausado.';
  elsif not cfg.enabled then
    message := 'Sistema de pontos desabilitado.';
  elsif effective_status = 'online' then
    message := 'ONLINE - acumulando pontos';
  elsif effective_status = 'reconnecting' then
    message := 'RECONECTANDO - acumulo pausado';
  else
    message := 'OFFLINE - abra o aplicativo para ganhar pontos';
  end if;

  reserved_points_value := greatest(0, coalesce(st.reserved_points, 0));
  available_points_value := greatest(0, coalesce(st.total_points, 0) - reserved_points_value);

  return jsonb_build_object(
    'userId', p_user_id,
    'appVersion', st.app_version,
    'totalPoints', coalesce(st.total_points, 0),
    'reservedPoints', reserved_points_value,
    'availablePoints', available_points_value,
    'pointsToday', coalesce(st.points_today, 0),
    'eligibleSeconds', coalesce(st.eligible_seconds, 0),
    'currentSessionSeconds', case when effective_status = 'offline' then 0 else coalesce(st.current_session_seconds, 0) end,
    'pointsPerHour', cfg.points_per_hour,
    'heartbeatIntervalSeconds', cfg.heartbeat_interval_seconds,
    'disconnectTimeoutSeconds', cfg.disconnect_timeout_seconds,
    'gracePeriodSeconds', cfg.grace_period_seconds,
    'maxCreditableHeartbeatGapSeconds', cfg.max_creditable_heartbeat_gap_seconds,
    'status', effective_status,
    'isAccumulating', is_accumulating,
    'systemEnabled', cfg.enabled,
    'sessionValid', session_valid,
    'userBlocked', is_blocked,
    'activeDeviceId', st.active_device_id,
    'activeSessionId', st.active_session_id,
    'connectedAt', st.connected_at,
    'disconnectedAt', st.disconnected_at,
    'lastHeartbeatAt', st.last_heartbeat_at,
    'message', message,
    'checkedAt', now_ts
  );
end;
$$;

create or replace function public.points_spend(
  p_user_id uuid,
  p_amount integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  current_points integer := 0;
  current_reserved integer := 0;
  safe_amount integer := greatest(0, coalesce(p_amount, 0));
  available_points integer := 0;
begin
  insert into public.user_points_state (user_id)
  values (p_user_id)
  on conflict (user_id) do nothing;

  select total_points, reserved_points into current_points, current_reserved
  from public.user_points_state
  where user_id = p_user_id
  for update;

  available_points := greatest(0, current_points - greatest(0, coalesce(current_reserved, 0)));

  if available_points < safe_amount then
    raise exception 'Pontos insuficientes (considerando pontos reservados).' using errcode = 'P0001';
  end if;

  update public.user_points_state
  set total_points = total_points - safe_amount
  where user_id = p_user_id;

  return public.points_get_state(p_user_id);
end;
$$;

create or replace function public.premium_get_state(p_user_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  cfg public.premium_slot_settings%rowtype;
  now_ts timestamptz := now();
  active_session_row jsonb;
  queue_rows jsonb;
  my_entry_row jsonb;
  my_total integer := 0;
  my_reserved integer := 0;
  my_available integer := 0;
  my_missing integer := 0;
  my_reason text := null;
  my_can_join boolean := false;
  my_status text := 'idle';
  my_position integer := null;
  my_wait_seconds integer := null;
  queue_count integer := 0;
begin
  select * into cfg from public.premium_slot_settings where id = 1;

  with q as (
    select
      e.id,
      e.user_id,
      coalesce(p.username, split_part(coalesce(au.email, ''), '@', 1), 'usuario') as username,
      coalesce(acs.rotation_channel_slug, k.kick_username, p.username) as channel_slug,
      e.status,
      e.joined_at,
      e.position,
      e.reserved_points,
      e.eligibility_deadline_at,
      e.skip_count,
      e.last_skip_reason,
      e.activated_at,
      e.cancelled_at,
      e.completed_at
    from public.premium_queue_entries e
    left join public.profiles p on p.id = e.user_id
    left join auth.users au on au.id = e.user_id
    left join public.kick_accounts k on k.profile_id = e.user_id
    left join public.auto_slot_client_status acs on acs.user_id = e.user_id
    where e.status in ('waiting', 'grace', 'ready', 'loading', 'active')
    order by e.position asc, e.joined_at asc
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', q.id,
    'userId', q.user_id,
    'username', q.username,
    'channelSlug', q.channel_slug,
    'status', q.status,
    'joinedAt', q.joined_at,
    'position', q.position,
    'reservedPoints', q.reserved_points,
    'eligibilityDeadlineAt', q.eligibility_deadline_at,
    'skipCount', q.skip_count,
    'lastSkipReason', q.last_skip_reason,
    'activatedAt', q.activated_at,
    'cancelledAt', q.cancelled_at,
    'completedAt', q.completed_at
  )), '[]'::jsonb), count(*)::integer
  into queue_rows, queue_count
  from q;

  select jsonb_build_object(
    'id', s.id,
    'userId', s.user_id,
    'queueEntryId', s.queue_entry_id,
    'status', s.status,
    'costPoints', s.cost_points,
    'durationSeconds', s.duration_seconds,
    'startedAt', s.started_at,
    'endsAt', s.ends_at,
    'remainingSeconds', greatest(0, floor(extract(epoch from (s.ends_at - now_ts)))::integer),
    'playerConfirmedAt', s.player_confirmed_at,
    'offlineStartedAt', s.offline_started_at,
    'completedAt', s.completed_at,
    'endedEarlyAt', s.ended_early_at,
    'endReason', s.end_reason,
    'currentUsername', coalesce(p.username, split_part(coalesce(au.email, ''), '@', 1), 'usuario'),
    'currentChannelSlug', coalesce(acs.rotation_channel_slug, k.kick_username, p.username),
    'liveStatus', case when coalesce(acs.is_live, false) then 'online' else 'offline' end
  )
  into active_session_row
  from public.premium_sessions s
  left join public.profiles p on p.id = s.user_id
  left join auth.users au on au.id = s.user_id
  left join public.kick_accounts k on k.profile_id = s.user_id
  left join public.auto_slot_client_status acs on acs.user_id = s.user_id
  where s.status = 'active'
  order by s.started_at desc
  limit 1;

  if p_user_id is not null then
    select jsonb_build_object(
      'id', e.id,
      'status', e.status,
      'position', e.position
    )
    into my_entry_row
    from public.premium_queue_entries e
    where e.user_id = p_user_id
      and e.status in ('waiting', 'grace', 'ready', 'loading', 'active')
    order by e.joined_at asc
    limit 1;

    select coalesce(total_points, 0), coalesce(reserved_points, 0)
    into my_total, my_reserved
    from public.user_points_state
    where user_id = p_user_id;

    my_available := greatest(0, my_total - my_reserved);
    my_missing := greatest(0, cfg.entry_cost_points - my_available);

    if my_entry_row is not null then
      my_position := (my_entry_row ->> 'position')::integer;
      my_wait_seconds := greatest(0, coalesce(my_position, 1) - 1) * cfg.duration_seconds;
      if (my_entry_row ->> 'status') = 'active' then
        my_status := 'active';
      else
        my_status := 'waiting';
      end if;
      my_can_join := false;
      my_reason := 'Voce ja esta na fila premium.';
    elsif my_available < cfg.entry_cost_points then
      my_status := 'insufficient_points';
      my_can_join := false;
      my_reason := 'Saldo disponivel insuficiente para reservar a entrada premium.';
    else
      my_status := 'idle';
      my_can_join := true;
      my_reason := null;
    end if;
  end if;

  return jsonb_build_object(
    'generatedAt', now_ts,
    'slotId', cfg.slot_id,
    'settings', jsonb_build_object(
      'enabled', cfg.enabled,
      'slotId', cfg.slot_id,
      'entryCostPoints', cfg.entry_cost_points,
      'durationSeconds', cfg.duration_seconds,
      'maxQueueEntriesPerUser', cfg.max_queue_entries_per_user,
      'maxQueueSize', cfg.max_queue_size,
      'requireAppOnline', cfg.require_app_online,
      'requireRotationEnabled', cfg.require_rotation_enabled,
      'requireLiveOnlineAtActivation', cfg.require_live_online_at_activation,
      'eligibilityGraceSeconds', cfg.eligibility_grace_seconds,
      'ineligiblePolicy', cfg.ineligible_policy,
      'offlineGraceSeconds', cfg.offline_grace_seconds,
      'offlinePolicy', cfg.offline_policy,
      'updatedAt', cfg.updated_at,
      'updatedBy', cfg.updated_by
    ),
    'queueLength', queue_count,
    'queue', queue_rows,
    'activeSession', active_session_row,
    'myStatus', jsonb_build_object(
      'userId', p_user_id,
      'status', my_status,
      'inQueue', my_entry_row is not null,
      'isActive', my_entry_row is not null and (my_entry_row ->> 'status') = 'active',
      'queueEntryId', case when my_entry_row is null then null else (my_entry_row ->> 'id')::uuid end,
      'position', my_position,
      'estimatedWaitSeconds', my_wait_seconds,
      'availablePoints', my_available,
      'reservedPoints', my_reserved,
      'totalPoints', my_total,
      'missingPoints', my_missing,
      'canJoin', my_can_join,
      'cannotJoinReason', my_reason
    )
  );
end;
$$;

create or replace function public.premium_queue_join(
  p_user_id uuid,
  p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  cfg public.premium_slot_settings%rowtype;
  profile_row public.profiles%rowtype;
  ups public.user_points_state%rowtype;
  acs public.auto_slot_client_status%rowtype;
  heartbeat_age_seconds integer := null;
  available_points integer := 0;
  next_position integer := 1;
  queue_entry_id uuid;
  reservation_row_id uuid;
  existing_entry public.premium_queue_entries%rowtype;
  now_ts timestamptz := now();
begin
  if p_idempotency_key is null or length(trim(p_idempotency_key)) < 8 then
    raise exception 'idempotencyKey invalida.' using errcode = 'P0001';
  end if;

  select * into cfg from public.premium_slot_settings where id = 1 for update;

  if not cfg.enabled then
    raise exception 'Slot premium desabilitado.' using errcode = 'P0001';
  end if;

  select * into existing_entry
  from public.premium_queue_entries
  where idempotency_key = p_idempotency_key
  limit 1;

  if found then
    return public.premium_get_state(p_user_id);
  end if;

  select * into profile_row
  from public.profiles
  where id = p_user_id;

  if not found then
    raise exception 'Perfil nao encontrado.' using errcode = 'P0001';
  end if;

  if profile_row.status <> 'approved' then
    raise exception 'Conta nao aprovada para fila premium.' using errcode = 'P0001';
  end if;

  if profile_row.status = 'blocked' then
    raise exception 'Conta bloqueada.' using errcode = 'P0001';
  end if;

  select * into ups
  from public.user_points_state
  where user_id = p_user_id
  for update;

  if not found then
    insert into public.user_points_state (user_id)
    values (p_user_id)
    on conflict (user_id) do nothing;

    select * into ups
    from public.user_points_state
    where user_id = p_user_id
    for update;
  end if;

  select * into acs
  from public.auto_slot_client_status
  where user_id = p_user_id;

  if cfg.require_app_online then
    if ups.last_heartbeat_at is null then
      raise exception 'App offline: heartbeat inexistente.' using errcode = 'P0001';
    end if;

    heartbeat_age_seconds := greatest(0, floor(extract(epoch from (now_ts - ups.last_heartbeat_at)))::integer);
    if heartbeat_age_seconds > 60 then
      raise exception 'Heartbeat expirado para fila premium.' using errcode = 'P0001';
    end if;
  end if;

  if cfg.require_rotation_enabled and not coalesce(acs.rotation_enabled, false) then
    raise exception 'Rotacao precisa estar ON para entrar na fila premium.' using errcode = 'P0001';
  end if;

  if coalesce(acs.rotation_channel_slug, '') = '' then
    raise exception 'Canal nao configurado para fila premium.' using errcode = 'P0001';
  end if;

  if exists (
    select 1
    from public.premium_queue_entries e
    where e.user_id = p_user_id
      and e.status in ('waiting', 'grace', 'ready', 'loading', 'active')
  ) then
    raise exception 'Voce ja participa da fila premium.' using errcode = 'P0001';
  end if;

  if exists (
    select 1
    from public.slot_queue_state s
    where s.slot_id = cfg.slot_id
      and s.current_user_id = p_user_id
  ) then
    raise exception 'Voce ja ocupa o slot premium.' using errcode = 'P0001';
  end if;

  if (select count(*) from public.premium_queue_entries e where e.status in ('waiting', 'grace', 'ready', 'loading', 'active')) >= cfg.max_queue_size then
    raise exception 'Fila premium lotada.' using errcode = 'P0001';
  end if;

  available_points := greatest(0, coalesce(ups.total_points, 0) - coalesce(ups.reserved_points, 0));
  if available_points < cfg.entry_cost_points then
    raise exception 'Saldo disponivel insuficiente para reservar entrada premium.' using errcode = 'P0001';
  end if;

  select coalesce(max(position), 0) + 1
  into next_position
  from public.premium_queue_entries
  where status in ('waiting', 'grace', 'ready', 'loading', 'active');

  insert into public.premium_queue_entries (
    user_id,
    slot_id,
    status,
    joined_at,
    position,
    reserved_points,
    idempotency_key
  ) values (
    p_user_id,
    cfg.slot_id,
    'waiting',
    now_ts,
    next_position,
    cfg.entry_cost_points,
    p_idempotency_key
  )
  returning id into queue_entry_id;

  insert into public.point_reservations (
    user_id,
    source_type,
    source_id,
    points,
    status,
    reserved_at
  ) values (
    p_user_id,
    'premium_queue',
    queue_entry_id,
    cfg.entry_cost_points,
    'ACTIVE',
    now_ts
  )
  returning id into reservation_row_id;

  update public.premium_queue_entries
  set reservation_id = reservation_row_id
  where id = queue_entry_id;

  update public.user_points_state
  set reserved_points = coalesce(reserved_points, 0) + cfg.entry_cost_points
  where user_id = p_user_id;

  insert into public.premium_points_ledger (
    user_id,
    event_type,
    points_amount,
    balance_before,
    balance_after,
    reserved_before,
    reserved_after,
    queue_entry_id,
    metadata
  ) values (
    p_user_id,
    'PREMIUM_POINTS_RESERVED',
    cfg.entry_cost_points,
    ups.total_points,
    ups.total_points,
    ups.reserved_points,
    ups.reserved_points + cfg.entry_cost_points,
    queue_entry_id,
    jsonb_build_object('idempotencyKey', p_idempotency_key)
  );

  insert into public.premium_points_ledger (
    user_id,
    event_type,
    points_amount,
    queue_entry_id,
    metadata
  ) values (
    p_user_id,
    'PREMIUM_QUEUE_JOINED',
    0,
    queue_entry_id,
    jsonb_build_object('position', next_position)
  );

  insert into public.app_logs (level, scope, message, meta)
  values (
    'info',
    'premium-slot',
    'Usuario entrou na fila premium',
    jsonb_build_object('userId', p_user_id, 'queueEntryId', queue_entry_id, 'position', next_position)
  );

  return public.premium_get_state(p_user_id);
end;
$$;

create or replace function public.premium_queue_leave(
  p_user_id uuid,
  p_reason text default 'left_queue'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  entry_row public.premium_queue_entries%rowtype;
  reservation_row public.point_reservations%rowtype;
  ups public.user_points_state%rowtype;
  now_ts timestamptz := now();
begin
  select * into entry_row
  from public.premium_queue_entries
  where user_id = p_user_id
    and status in ('waiting', 'grace', 'ready', 'loading')
  order by joined_at asc
  limit 1
  for update;

  if not found then
    return public.premium_get_state(p_user_id);
  end if;

  update public.premium_queue_entries
  set
    status = 'left_queue',
    cancelled_at = now_ts,
    last_skip_reason = p_reason
  where id = entry_row.id;

  select * into reservation_row
  from public.point_reservations
  where source_type = 'premium_queue'
    and source_id = entry_row.id
    and status = 'ACTIVE'
  limit 1
  for update;

  select * into ups
  from public.user_points_state
  where user_id = p_user_id
  for update;

  if found then
    update public.point_reservations
    set
      status = 'RELEASED',
      released_at = now_ts
    where id = reservation_row.id;

    update public.user_points_state
    set reserved_points = greatest(0, coalesce(reserved_points, 0) - reservation_row.points)
    where user_id = p_user_id;

    insert into public.premium_points_ledger (
      user_id,
      event_type,
      points_amount,
      balance_before,
      balance_after,
      reserved_before,
      reserved_after,
      queue_entry_id,
      metadata
    ) values (
      p_user_id,
      'PREMIUM_POINTS_RELEASED',
      reservation_row.points,
      ups.total_points,
      ups.total_points,
      ups.reserved_points,
      greatest(0, ups.reserved_points - reservation_row.points),
      entry_row.id,
      jsonb_build_object('reason', p_reason)
    );
  end if;

  insert into public.premium_points_ledger (
    user_id,
    event_type,
    points_amount,
    queue_entry_id,
    metadata
  ) values (
    p_user_id,
    'PREMIUM_QUEUE_LEFT',
    0,
    entry_row.id,
    jsonb_build_object('reason', p_reason)
  );

  return public.premium_get_state(p_user_id);
end;
$$;

create or replace function public.premium_activate_session(
  p_queue_entry_id uuid,
  p_actor_user_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  cfg public.premium_slot_settings%rowtype;
  entry_row public.premium_queue_entries%rowtype;
  reservation_row public.point_reservations%rowtype;
  ups public.user_points_state%rowtype;
  created_session_id uuid;
  now_ts timestamptz := now();
  ends_at_ts timestamptz;
begin
  select * into cfg
  from public.premium_slot_settings
  where id = 1
  for update;

  select * into entry_row
  from public.premium_queue_entries
  where id = p_queue_entry_id
  for update;

  if not found then
    raise exception 'Entrada premium nao encontrada.' using errcode = 'P0001';
  end if;

  if entry_row.status not in ('waiting', 'grace', 'ready', 'loading') then
    raise exception 'Entrada premium nao elegivel para ativacao.' using errcode = 'P0001';
  end if;

  if exists (select 1 from public.premium_sessions s where s.slot_id = cfg.slot_id and s.status = 'active') then
    raise exception 'Ja existe sessao premium ativa.' using errcode = 'P0001';
  end if;

  select * into reservation_row
  from public.point_reservations
  where source_type = 'premium_queue'
    and source_id = entry_row.id
    and status = 'ACTIVE'
  limit 1
  for update;

  if not found then
    raise exception 'Reserva premium ativa nao encontrada.' using errcode = 'P0001';
  end if;

  select * into ups
  from public.user_points_state
  where user_id = entry_row.user_id
  for update;

  if not found then
    raise exception 'Estado de pontos nao encontrado para usuario premium.' using errcode = 'P0001';
  end if;

  if coalesce(ups.total_points, 0) < cfg.entry_cost_points then
    raise exception 'Saldo total insuficiente para consumo premium.' using errcode = 'P0001';
  end if;

  if coalesce(ups.reserved_points, 0) < cfg.entry_cost_points then
    raise exception 'Reserva de pontos insuficiente para consumo premium.' using errcode = 'P0001';
  end if;

  ends_at_ts := now_ts + make_interval(secs => cfg.duration_seconds);

  insert into public.premium_sessions (
    user_id,
    slot_id,
    queue_entry_id,
    status,
    cost_points,
    duration_seconds,
    started_at,
    ends_at,
    remaining_seconds,
    player_confirmed_at
  ) values (
    entry_row.user_id,
    cfg.slot_id,
    entry_row.id,
    'active',
    cfg.entry_cost_points,
    cfg.duration_seconds,
    now_ts,
    ends_at_ts,
    cfg.duration_seconds,
    now_ts
  )
  returning id into created_session_id;

  update public.point_reservations
  set
    status = 'CONSUMED',
    consumed_at = now_ts
  where id = reservation_row.id;

  update public.user_points_state
  set
    total_points = total_points - cfg.entry_cost_points,
    reserved_points = greatest(0, reserved_points - cfg.entry_cost_points)
  where user_id = entry_row.user_id;

  update public.premium_queue_entries
  set
    status = 'active',
    activated_at = now_ts
  where id = entry_row.id;

  insert into public.premium_points_ledger (
    user_id,
    event_type,
    points_amount,
    balance_before,
    balance_after,
    reserved_before,
    reserved_after,
    session_id,
    queue_entry_id,
    metadata
  ) values (
    entry_row.user_id,
    'PREMIUM_POINTS_CONSUMED',
    cfg.entry_cost_points,
    ups.total_points,
    ups.total_points - cfg.entry_cost_points,
    ups.reserved_points,
    greatest(0, ups.reserved_points - cfg.entry_cost_points),
    created_session_id,
    entry_row.id,
    jsonb_build_object('actorUserId', p_actor_user_id)
  );

  insert into public.premium_points_ledger (
    user_id,
    event_type,
    points_amount,
    session_id,
    queue_entry_id,
    metadata
  ) values (
    entry_row.user_id,
    'PREMIUM_SESSION_STARTED',
    0,
    created_session_id,
    entry_row.id,
    jsonb_build_object('actorUserId', p_actor_user_id)
  );

  return jsonb_build_object(
    'sessionId', created_session_id,
    'queueEntryId', entry_row.id,
    'userId', entry_row.user_id,
    'slotId', cfg.slot_id,
    'startedAt', now_ts,
    'endsAt', ends_at_ts,
    'durationSeconds', cfg.duration_seconds,
    'costPoints', cfg.entry_cost_points
  );
end;
$$;

create or replace function public.premium_complete_active_session(
  p_end_reason text,
  p_end_early boolean default false,
  p_actor_user_id uuid default null,
  p_refund_points integer default 0
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  cfg public.premium_slot_settings%rowtype;
  session_row public.premium_sessions%rowtype;
  ups public.user_points_state%rowtype;
  safe_refund integer := greatest(0, coalesce(p_refund_points, 0));
  now_ts timestamptz := now();
begin
  select * into cfg
  from public.premium_slot_settings
  where id = 1
  for update;

  select * into session_row
  from public.premium_sessions
  where slot_id = cfg.slot_id
    and status = 'active'
  order by started_at asc
  limit 1
  for update;

  if not found then
    return jsonb_build_object('ended', false, 'reason', 'no-active-session');
  end if;

  update public.premium_sessions
  set
    status = case when p_end_early then 'ended_early' else 'completed' end,
    completed_at = case when p_end_early then completed_at else now_ts end,
    ended_early_at = case when p_end_early then now_ts else ended_early_at end,
    end_reason = p_end_reason,
    remaining_seconds = 0
  where id = session_row.id;

  update public.premium_queue_entries
  set
    status = case when p_end_early then 'cancelled' else 'completed' end,
    completed_at = now_ts,
    last_skip_reason = p_end_reason
  where id = session_row.queue_entry_id;

  if safe_refund > 0 then
    select * into ups
    from public.user_points_state
    where user_id = session_row.user_id
    for update;

    update public.user_points_state
    set total_points = coalesce(total_points, 0) + safe_refund
    where user_id = session_row.user_id;

    insert into public.premium_points_ledger (
      user_id,
      event_type,
      points_amount,
      balance_before,
      balance_after,
      reserved_before,
      reserved_after,
      session_id,
      queue_entry_id,
      metadata
    ) values (
      session_row.user_id,
      'PREMIUM_POINTS_REFUNDED',
      safe_refund,
      ups.total_points,
      ups.total_points + safe_refund,
      ups.reserved_points,
      ups.reserved_points,
      session_row.id,
      session_row.queue_entry_id,
      jsonb_build_object('reason', p_end_reason, 'actorUserId', p_actor_user_id)
    );
  end if;

  insert into public.premium_points_ledger (
    user_id,
    event_type,
    points_amount,
    session_id,
    queue_entry_id,
    metadata
  ) values (
    session_row.user_id,
    case when p_end_early then 'PREMIUM_SESSION_ENDED_EARLY' else 'PREMIUM_SESSION_COMPLETED' end,
    0,
    session_row.id,
    session_row.queue_entry_id,
    jsonb_build_object('reason', p_end_reason, 'actorUserId', p_actor_user_id)
  );

  return jsonb_build_object('ended', true, 'sessionId', session_row.id, 'userId', session_row.user_id);
end;
$$;

create or replace function public.premium_release_reservation(
  p_entry_id uuid,
  p_actor_user_id uuid default null,
  p_reason text default 'released'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  reservation_row public.point_reservations%rowtype;
  ups public.user_points_state%rowtype;
  now_ts timestamptz := now();
begin
  select * into reservation_row
  from public.point_reservations
  where source_type = 'premium_queue'
    and source_id = p_entry_id
    and status = 'ACTIVE'
  limit 1
  for update;

  if not found then
    return jsonb_build_object('released', false, 'reason', 'no-active-reservation');
  end if;

  select * into ups
  from public.user_points_state
  where user_id = reservation_row.user_id
  for update;

  update public.point_reservations
  set
    status = 'RELEASED',
    released_at = now_ts
  where id = reservation_row.id;

  update public.user_points_state
  set reserved_points = greatest(0, coalesce(reserved_points, 0) - reservation_row.points)
  where user_id = reservation_row.user_id;

  insert into public.premium_points_ledger (
    user_id,
    event_type,
    points_amount,
    balance_before,
    balance_after,
    reserved_before,
    reserved_after,
    queue_entry_id,
    metadata
  ) values (
    reservation_row.user_id,
    'PREMIUM_POINTS_RELEASED',
    reservation_row.points,
    ups.total_points,
    ups.total_points,
    ups.reserved_points,
    greatest(0, ups.reserved_points - reservation_row.points),
    p_entry_id,
    jsonb_build_object('reason', p_reason, 'actorUserId', p_actor_user_id)
  );

  return jsonb_build_object('released', true, 'entryId', p_entry_id, 'userId', reservation_row.user_id);
end;
$$;

create or replace function public.premium_refund_session_points(
  p_session_id uuid,
  p_actor_user_id uuid,
  p_amount_points integer,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  session_row public.premium_sessions%rowtype;
  ups public.user_points_state%rowtype;
  safe_amount integer := greatest(0, coalesce(p_amount_points, 0));
begin
  if safe_amount <= 0 then
    raise exception 'Valor de reembolso invalido.' using errcode = 'P0001';
  end if;

  select * into session_row
  from public.premium_sessions
  where id = p_session_id
  for update;

  if not found then
    raise exception 'Sessao premium nao encontrada.' using errcode = 'P0001';
  end if;

  select * into ups
  from public.user_points_state
  where user_id = session_row.user_id
  for update;

  update public.user_points_state
  set total_points = coalesce(total_points, 0) + safe_amount
  where user_id = session_row.user_id;

  insert into public.premium_points_ledger (
    user_id,
    event_type,
    points_amount,
    balance_before,
    balance_after,
    reserved_before,
    reserved_after,
    session_id,
    queue_entry_id,
    metadata
  ) values (
    session_row.user_id,
    'PREMIUM_POINTS_REFUNDED',
    safe_amount,
    ups.total_points,
    ups.total_points + safe_amount,
    ups.reserved_points,
    ups.reserved_points,
    session_row.id,
    session_row.queue_entry_id,
    jsonb_build_object('reason', p_reason, 'actorUserId', p_actor_user_id)
  );

  return jsonb_build_object('refunded', true, 'sessionId', session_row.id, 'userId', session_row.user_id, 'amount', safe_amount);
end;
$$;

create or replace function public.premium_release_orphan_reservations()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  released_count integer := 0;
  row_item record;
begin
  for row_item in
    select r.source_id as entry_id
    from public.point_reservations r
    left join public.premium_queue_entries e on e.id = r.source_id
    left join public.premium_sessions s on s.queue_entry_id = r.source_id and s.status = 'active'
    where r.source_type = 'premium_queue'
      and r.status = 'ACTIVE'
      and (e.id is null or e.status not in ('waiting', 'grace', 'ready', 'loading', 'active'))
      and s.id is null
  loop
    perform public.premium_release_reservation(row_item.entry_id, null, 'orphan_cleanup');
    released_count := released_count + 1;
  end loop;

  return released_count;
end;
$$;

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'premium_slot_settings'
  ) then
    alter publication supabase_realtime add table public.premium_slot_settings;
  end if;

  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'premium_queue_entries'
  ) then
    alter publication supabase_realtime add table public.premium_queue_entries;
  end if;

  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'premium_sessions'
  ) then
    alter publication supabase_realtime add table public.premium_sessions;
  end if;

  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'point_reservations'
  ) then
    alter publication supabase_realtime add table public.point_reservations;
  end if;
end
$$;
