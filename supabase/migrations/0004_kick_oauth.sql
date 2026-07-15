-- StreamLurk — Login via OAuth da Kick
-- Executar no SQL Editor do Supabase (ou via `supabase db push`), depois de
-- 0002_auth_invites_licenses.sql e 0003_slots.sql

-- ============ KICK_ACCOUNTS ============
-- Vincula 1:1 um profile a uma identidade Kick. access_token/refresh_token
-- chegam aqui já CRIPTOGRAFADOS (AES-256-GCM) pelo main process — o Postgres
-- nunca vê o token em texto plano.
create table if not exists public.kick_accounts (
  profile_id uuid primary key references public.profiles (id) on delete cascade,
  kick_user_id text not null unique,
  kick_username text not null,
  kick_display_name text,
  kick_avatar_url text,
  access_token_encrypted text not null,
  refresh_token_encrypted text,
  token_expires_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.kick_accounts enable row level security;

-- Leitura: o próprio usuário (username/avatar exibidos na sidebar) ou admin.
create policy "kick_accounts_select_own_or_admin"
  on public.kick_accounts for select
  using (profile_id = auth.uid() or exists (
    select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'
  ));

-- Nenhuma policy de insert/update/delete de propósito: toda escrita nesta
-- tabela acontece só pelo main process usando a service_role key (que
-- ignora RLS por design). Sem policy de escrita, o client anônimo/
-- autenticado comum não consegue gravar nada aqui.

-- ============ CADASTRO VIA KICK (sem convite) ============
-- Substitui handle_new_user para aceitar dois caminhos:
--  1) login via Kick (raw_user_meta_data tem kick_user_id) → sem convite,
--     profile criado direto com status 'pending'.
--  2) fluxo antigo por convite (email/senha) → comportamento IDÊNTICO ao
--     que já existia desde o Módulo 3, sem nenhuma mudança de regra.
create or replace function public.handle_new_user()
returns trigger as $$
declare
  v_kick_user_id text;
  v_invite_code text;
  v_username text;
  v_invite_id uuid;
begin
  v_kick_user_id := new.raw_user_meta_data ->> 'kick_user_id';

  if v_kick_user_id is not null then
    v_username := coalesce(
      new.raw_user_meta_data ->> 'username',
      'streamer_' || substr(v_kick_user_id, 1, 8)
    );

    insert into public.profiles (id, username, role, status)
    values (new.id, v_username, 'user', 'pending')
    on conflict (id) do nothing;

    return new;
  end if;

  -- Fluxo antigo (fallback admin): exige convite, comportamento inalterado.
  v_invite_code := new.raw_user_meta_data ->> 'invite_code';
  v_username := coalesce(new.raw_user_meta_data ->> 'username', split_part(new.email, '@', 1));

  if v_invite_code is null then
    raise exception 'invite_code é obrigatório para o cadastro';
  end if;

  select id into v_invite_id
  from public.invites
  where code = v_invite_code and used = false
  for update;

  if v_invite_id is null then
    raise exception 'invite_code inválido ou já utilizado';
  end if;

  insert into public.profiles (id, username, role, status)
  values (new.id, v_username, 'user', 'pending');

  update public.invites
  set used = true, used_by = new.id
  where id = v_invite_id;

  return new;
end;
$$ language plpgsql security definer;

-- A trigger on_auth_user_created já existe (criada em
-- 0002_auth_invites_licenses.sql) e já aponta para esta função — o
-- `create or replace` acima é suficiente, não é preciso recriar a trigger.
