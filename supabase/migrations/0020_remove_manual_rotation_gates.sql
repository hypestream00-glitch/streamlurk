-- Remove dependencias de controle manual de rotacao no fluxo premium.
-- A elegibilidade passa a depender de app online + live Kick valida.

alter table if exists public.premium_slot_settings
  alter column require_rotation_enabled set default false;

update public.premium_slot_settings
set require_rotation_enabled = false
where require_rotation_enabled is distinct from false;
