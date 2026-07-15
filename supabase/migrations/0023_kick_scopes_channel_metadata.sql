-- StreamLurk -- metadados OAuth Kick v2 (escopos + canal)
-- Executar apos 0022.

alter table if exists public.kick_accounts
  add column if not exists kick_channel_id text;

alter table if exists public.kick_accounts
  add column if not exists kick_channel_slug text;

alter table if exists public.kick_accounts
  add column if not exists granted_scopes text[] not null default '{}'::text[];

alter table if exists public.kick_accounts
  add column if not exists oauth_version integer not null default 2;

alter table if exists public.kick_accounts
  add column if not exists reauthorization_required boolean not null default false;

alter table if exists public.kick_accounts
  add column if not exists reauthorization_reason text;

update public.kick_accounts
set kick_channel_slug = coalesce(kick_channel_slug, kick_username)
where kick_channel_slug is null;
