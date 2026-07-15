-- StreamLurk -- metadados editoriais dos slots (titulo e descricao)
-- Executar apos 0007.

alter table public.slots
  add column if not exists title text,
  add column if not exists description text;
