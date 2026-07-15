-- StreamLurk -- modo de origem da fila automatica (AUTO/MANUAL)
-- Executar apos 0020.

alter table if exists public.auto_slot_global_config
  add column if not exists queue_source_mode text not null default 'REGISTERED_KICK_USERS';

alter table if exists public.auto_slot_global_config
  drop constraint if exists auto_slot_global_config_queue_source_mode_check;

alter table if exists public.auto_slot_global_config
  add constraint auto_slot_global_config_queue_source_mode_check
  check (queue_source_mode in ('REGISTERED_KICK_USERS', 'MANUAL'));

update public.auto_slot_global_config
set queue_source_mode = 'REGISTERED_KICK_USERS'
where queue_source_mode is null;
