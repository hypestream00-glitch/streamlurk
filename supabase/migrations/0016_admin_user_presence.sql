-- StreamLurk -- presença do app e visão administrativa unificada
-- Executar após 0015_slot_queue_system.sql.

alter table public.user_points_state
  add column if not exists app_version text;

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'user_points_state'
  ) then
    alter publication supabase_realtime add table public.user_points_state;
  end if;
end
$$;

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
    'appVersion', st.app_version,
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

create or replace function public.points_heartbeat(
  p_user_id uuid,
  p_device_id text,
  p_session_id text,
  p_app_version text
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
      app_version = p_app_version,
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
      app_version = p_app_version,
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
      app_version = p_app_version,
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
    app_version = p_app_version,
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

create or replace function public.admin_get_users_presences()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  now_ts timestamptz := now();
  heartbeat_interval_seconds integer := 20;
  reconnecting_after_seconds integer := 35;
  offline_after_seconds integer := 60;
  payload jsonb;
begin
  with slot_counts as (
    select
      current_user_id as user_id,
      count(*)::integer as slot_count
    from public.slot_queue_state
    where current_user_id is not null
    group by current_user_id
  ),
  queue_counts as (
    select
      user_id,
      count(*)::integer as queue_count
    from public.slot_queue_entries
    where status not in ('finished', 'left_queue')
    group by user_id
  ),
  base as (
    select
      p.id as user_id,
      p.username as name,
      p.email,
      p.role as role,
      coalesce(k.kick_username, p.username) as channel,
      p.status as account_status,
      coalesce(ups.total_points, 0) as points,
      ups.last_heartbeat_at,
      ups.connected_at,
      coalesce(ups.last_heartbeat_at, ups.connected_at) as last_seen,
      ups.disconnected_at,
      ups.active_device_id as device_id,
      ups.active_session_id as session_id,
      coalesce(ups.app_version, acs.app_version) as version,
      coalesce(acs.rotation_enabled, false) as rotation_enabled,
      coalesce(acs.is_live, false) as live_online,
      coalesce(acs.rotation_channel_slug, k.kick_username, p.username) as rotation_channel,
      coalesce(acs.last_seen_at, ups.last_heartbeat_at, ups.connected_at) as app_last_seen,
      coalesce(sc.slot_count, 0) as slot_count,
      coalesce(qc.queue_count, 0) as queue_count,
      case
        when ups.last_heartbeat_at is null then 'offline'
        when greatest(0, floor(extract(epoch from (now_ts - ups.last_heartbeat_at)))::integer) <= reconnecting_after_seconds then 'online'
        when greatest(0, floor(extract(epoch from (now_ts - ups.last_heartbeat_at)))::integer) <= offline_after_seconds then 'reconnecting'
        else 'offline'
      end as app_status
    from public.profiles p
    left join public.kick_accounts k on k.profile_id = p.id
    left join public.user_points_state ups on ups.user_id = p.id
    left join public.auto_slot_client_status acs on acs.user_id = p.id
    left join slot_counts sc on sc.user_id = p.id
  )
  select jsonb_build_object(
    'summary', jsonb_build_object(
      'totalUsers', count(*),
      'onlineUsers', count(*) filter (where app_status = 'online'),
      'reconnectingUsers', count(*) filter (where app_status = 'reconnecting'),
      'offlineUsers', count(*) filter (where app_status = 'offline'),
      'rotationEnabledUsers', count(*) filter (where rotation_enabled),
      'liveOnlineUsers', count(*) filter (where live_online),
      'connectedUsers', count(*) filter (where app_status in ('online', 'reconnecting')),
      'heartbeatIntervalSeconds', heartbeat_interval_seconds,
      'reconnectingAfterSeconds', reconnecting_after_seconds,
      'offlineAfterSeconds', offline_after_seconds,
      'generatedAt', now_ts
    ),
    'users', coalesce(jsonb_agg(
      jsonb_build_object(
        'userId', user_id,
        'name', name,
        'email', email,
        'role', role,
        'channel', channel,
        'accountStatus', account_status,
        'appStatus', app_status,
        'rotationEnabled', rotation_enabled,
        'liveOnline', live_online,
        'slotCount', slot_count,
        'queueCount', queue_count,
        'points', points,
        'lastHeartbeat', last_heartbeat_at,
        'connectedAt', connected_at,
        'lastSeen', last_seen,
        'version', version,
        'deviceId', device_id,
        'sessionId', session_id,
        'rotationChannel', rotation_channel,
        'lastDisconnectedAt', disconnected_at,
        'appLastSeen', app_last_seen
      )
      order by coalesce(last_heartbeat_at, connected_at) desc nulls last, name asc
    ), '[]'::jsonb)
  )
  into payload
  from base;

  return payload;
end;
$$;
