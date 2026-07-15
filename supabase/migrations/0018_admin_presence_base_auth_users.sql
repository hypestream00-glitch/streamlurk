-- StreamLurk -- base da presenca admin usa auth.users para nao perder contas sem profile
-- Executar apos 0017_fix_admin_presence_email.sql.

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
      au.id as user_id,
      coalesce(p.username, au.raw_user_meta_data ->> 'username', split_part(coalesce(au.email, ''), '@', 1), 'usuario') as name,
      coalesce(acs.email, au.email) as email,
      coalesce(p.role, 'user') as role,
      coalesce(k.kick_username, p.username, au.raw_user_meta_data ->> 'username') as channel,
      coalesce(p.status, 'pending') as account_status,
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
    from auth.users au
    left join public.profiles p on p.id = au.id
    left join public.kick_accounts k on k.profile_id = au.id
    left join public.user_points_state ups on ups.user_id = au.id
    left join public.auto_slot_client_status acs on acs.user_id = au.id
    left join slot_counts sc on sc.user_id = au.id
    left join queue_counts qc on qc.user_id = au.id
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
