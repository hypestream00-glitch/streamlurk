-- StreamLurk — campos administrativos adicionais para slots
-- Executar após as migrações anteriores.

alter table public.slots
  add column if not exists avatar_url text,
  add column if not exists default_muted boolean not null default true,
  add column if not exists priority integer not null default 0;

update public.slots
set priority = coalesce(priority, 0),
    default_muted = coalesce(default_muted, true);