-- StreamLurk -- pontos por presenca confirmada no app
-- Executar apos 0013_central_rotation_manager.sql.

create table if not exists public.points_runtime_config (
  id smallint primary key default 1,
  enabled boolean not null default true,
  points_per_hour integer not null default 182 check (points_per_hour >= 0),
  heartbeat_interval_seconds integer not null default 20 check (heartbeat_interval_seconds between 5 and 300),
  disconnect_timeout_seconds integer not null default 60 check (disconnect_timeout_seconds between 10 and 900),
  grace_period_seconds integer not null default 60 check (grace_period_seconds between 0 and 900),
  max_creditable_heartbeat_gap_seconds integer not null default 45 check (max_creditable_heartbeat_gap_seconds between 5 and 900),
  daily_point_limit integer check (daily_point_limit is null or daily_point_limit >= 0),
  monthly_point_limit integer check (monthly_point_limit is null or monthly_point_limit >= 0),
  max_continuous_session_hours integer check (max_continuous_session_hours is null or max_continuous_session_hours between 1 and 720),
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint points_runtime_config_singleton check (id = 1)
);

insert into public.points_runtime_config (id)
values (1)
on conflict (id) do nothing;

create table if not exists public.user_points_state (
  user_id uuid primary key references auth.users (id) on delete cascade,
  active_device_id text,
  active_session_id text,
  last_heartbeat_at timestamptz,
  connected_at timestamptz,
  disconnected_at timestamptz,
  replaced_at timestamptz,
  status text not null default 'offline' check (status in ('online', 'reconnecting', 'offline')),
  total_points integer not null default 0 check (total_points >= 0),
  points_fraction numeric(12,8) not null default 0 check (points_fraction >= 0),
  eligible_seconds bigint not null default 0 check (eligible_seconds >= 0),
  current_session_seconds bigint not null default 0 check (current_session_seconds >= 0),
  points_today integer not null default 0 check (points_today >= 0),
  points_month integer not null default 0 check (points_month >= 0),
  last_day_key date not null default current_date,
  last_month_key text not null default to_char(now(), 'YYYY-MM'),
  updated_at timestamptz not null default now()
);

alter table public.points_runtime_config enable row level security;
alter table public.user_points_state enable row level security;

drop policy if exists "points_runtime_config_select_authenticated" on public.points_runtime_config;
create policy "points_runtime_config_select_authenticated"
  on public.points_runtime_config for select
  using (auth.role() = 'authenticated');

drop policy if exists "points_runtime_config_admin_update" on public.points_runtime_config;
create policy "points_runtime_config_admin_update"
  on public.points_runtime_config for update
  using (public.is_admin(auth.uid()))
  with check (public.is_admin(auth.uid()));

drop policy if exists "user_points_state_self_select" on public.user_points_state;
create policy "user_points_state_self_select"
  on public.user_points_state for select
  using (auth.uid() = user_id or public.is_admin(auth.uid()));

drop trigger if exists points_runtime_config_set_updated_at on public.points_runtime_config;
create trigger points_runtime_config_set_updated_at
  before update on public.points_runtime_config
  for each row execute procedure public.set_updated_at();

drop trigger if exists user_points_state_set_updated_at on public.user_points_state;
create trigger user_points_state_set_updated_at
  before update on public.user_points_state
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

  return jsonb_build_object(
    'userId', p_user_id,
    'totalPoints', coalesce(st.total_points, 0),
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

create or replace function public.points_disconnect(
  p_user_id uuid,
  p_device_id text,
  p_session_id text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  now_ts timestamptz := now();
begin
  update public.user_points_state
  set
    active_device_id = null,
    active_session_id = null,
    disconnected_at = now_ts,
    status = 'offline'
  where user_id = p_user_id
    and coalesce(active_session_id, '') = coalesce(p_session_id, '');

  return public.points_get_state(p_user_id);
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
  safe_amount integer := greatest(0, coalesce(p_amount, 0));
begin
  insert into public.user_points_state (user_id)
  values (p_user_id)
  on conflict (user_id) do nothing;

  select total_points into current_points
  from public.user_points_state
  where user_id = p_user_id
  for update;

  if current_points < safe_amount then
    raise exception 'Pontos insuficientes.' using errcode = 'P0001';
  end if;

  update public.user_points_state
  set total_points = total_points - safe_amount
  where user_id = p_user_id;

  return public.points_get_state(p_user_id);
end;
$$;

create or replace function public.points_heartbeat(
  p_user_id uuid,
  p_device_id text,
  p_session_id text
)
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
  day_key date := current_date;
  month_key text := to_char(now_ts, 'YYYY-MM');
  gap_seconds integer := 0;
  effective_gap integer := 0;
  min_gap integer := 0;
  earned_exact numeric(14,8) := 0;
  earned_whole integer := 0;
  next_fraction numeric(14,8) := 0;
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

  insert into public.user_points_state (user_id)
  values (p_user_id)
  on conflict (user_id) do nothing;

  select * into st
  from public.user_points_state
  where user_id = p_user_id
  for update;

  if st.last_day_key <> day_key then
    st.points_today := 0;
    st.last_day_key := day_key;
  end if;

  if st.last_month_key <> month_key then
    st.points_month := 0;
    st.last_month_key := month_key;
  end if;

  if profile_status = 'blocked' then
    update public.user_points_state
    set
      active_device_id = p_device_id,
      active_session_id = p_session_id,
      last_heartbeat_at = now_ts,
      disconnected_at = now_ts,
      status = 'offline',
      points_today = st.points_today,
      points_month = st.points_month,
      last_day_key = st.last_day_key,
      last_month_key = st.last_month_key
    where user_id = p_user_id;

    return public.points_get_state(p_user_id);
  end if;

  if st.active_session_id is distinct from p_session_id or st.active_device_id is distinct from p_device_id then
    update public.user_points_state
    set
      active_device_id = p_device_id,
      active_session_id = p_session_id,
      connected_at = now_ts,
      last_heartbeat_at = now_ts,
      disconnected_at = null,
      replaced_at = case when st.active_session_id is not null then now_ts else st.replaced_at end,
      status = case when cfg.enabled then 'online' else 'offline' end,
      current_session_seconds = 0,
      points_today = st.points_today,
      points_month = st.points_month,
      last_day_key = st.last_day_key,
      last_month_key = st.last_month_key
    where user_id = p_user_id;

    return public.points_get_state(p_user_id);
  end if;

  if st.last_heartbeat_at is not null then
    gap_seconds := greatest(0, floor(extract(epoch from (now_ts - st.last_heartbeat_at)))::integer);
  end if;

  min_gap := greatest(5, cfg.heartbeat_interval_seconds / 2);

  if gap_seconds < min_gap then
    return public.points_get_state(p_user_id);
  end if;

  if gap_seconds > cfg.disconnect_timeout_seconds then
    effective_gap := 0;
    update public.user_points_state
    set
      active_device_id = p_device_id,
      active_session_id = p_session_id,
      connected_at = now_ts,
      last_heartbeat_at = now_ts,
      disconnected_at = null,
      status = case when cfg.enabled then 'online' else 'offline' end,
      current_session_seconds = 0,
      points_today = st.points_today,
      points_month = st.points_month,
      last_day_key = st.last_day_key,
      last_month_key = st.last_month_key
    where user_id = p_user_id;

    return public.points_get_state(p_user_id);
  end if;

  effective_gap := least(gap_seconds, cfg.max_creditable_heartbeat_gap_seconds);

  if cfg.enabled then
    earned_exact := st.points_fraction + ((effective_gap::numeric * cfg.points_per_hour::numeric) / 3600::numeric);
    earned_whole := floor(earned_exact);
    next_fraction := earned_exact - earned_whole;

    if cfg.daily_point_limit is not null then
      earned_whole := greatest(0, least(earned_whole, cfg.daily_point_limit - st.points_today));
    end if;

    if cfg.monthly_point_limit is not null then
      earned_whole := greatest(0, least(earned_whole, cfg.monthly_point_limit - st.points_month));
    end if;
  else
    earned_whole := 0;
    next_fraction := st.points_fraction;
  end if;

  update public.user_points_state
  set
    active_device_id = p_device_id,
    active_session_id = p_session_id,
    connected_at = coalesce(st.connected_at, now_ts),
    last_heartbeat_at = now_ts,
    disconnected_at = null,
    status = case when cfg.enabled then 'online' else 'offline' end,
    total_points = st.total_points + earned_whole,
    points_fraction = next_fraction,
    eligible_seconds = st.eligible_seconds + effective_gap,
    current_session_seconds = case
      when cfg.max_continuous_session_hours is not null
       and st.current_session_seconds + effective_gap > cfg.max_continuous_session_hours * 3600
        then 0
      else st.current_session_seconds + effective_gap
    end,
    points_today = st.points_today + earned_whole,
    points_month = st.points_month + earned_whole,
    last_day_key = st.last_day_key,
    last_month_key = st.last_month_key
  where user_id = p_user_id;

  return public.points_get_state(p_user_id);
end;
$$;