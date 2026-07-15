-- StreamLurk -- migrar origem da fila automatica para usuarios conectados
-- Executar apos 0021.

alter table if exists public.auto_slot_global_config
  alter column queue_source_mode set default 'CONNECTED_USERS';

update public.auto_slot_global_config
set queue_source_mode = 'CONNECTED_USERS'
where queue_source_mode is null
  or queue_source_mode = 'REGISTERED_KICK_USERS';

alter table if exists public.auto_slot_global_config
  drop constraint if exists auto_slot_global_config_queue_source_mode_check;

alter table if exists public.auto_slot_global_config
  add constraint auto_slot_global_config_queue_source_mode_check
  check (queue_source_mode in ('CONNECTED_USERS', 'MANUAL'));
