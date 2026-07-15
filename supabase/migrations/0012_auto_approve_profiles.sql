-- StreamLurk -- auto aprovacao de contas
-- Objetivo: eliminar aprovacao manual, mantendo bloqueio/admin no painel.

-- Novos perfis passam a nascer aprovados por padrao.
alter table public.profiles
  alter column status set default 'approved';

-- Backfill: qualquer conta pendente vira aprovada imediatamente.
update public.profiles
set status = 'approved', blocked_reason = null
where status = 'pending';

-- Ajusta o gatilho de criacao para ambos os fluxos (Kick e convite).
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
    values (new.id, v_username, 'user', 'approved')
    on conflict (id) do nothing;

    return new;
  end if;

  v_invite_code := new.raw_user_meta_data ->> 'invite_code';
  v_username := coalesce(new.raw_user_meta_data ->> 'username', split_part(new.email, '@', 1));

  if v_invite_code is null then
    raise exception 'invite_code e obrigatorio para o cadastro';
  end if;

  select id into v_invite_id
  from public.invites
  where code = v_invite_code and used = false
  for update;

  if v_invite_id is null then
    raise exception 'invite_code invalido ou ja utilizado';
  end if;

  insert into public.profiles (id, username, role, status)
  values (new.id, v_username, 'user', 'approved');

  update public.invites
  set used = true, used_by = new.id
  where id = v_invite_id;

  return new;
end;
$$ language plpgsql security definer;
