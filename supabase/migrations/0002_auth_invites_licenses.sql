-- StreamLurk — Módulo 3: autenticação, convites, papéis e estrutura de licenças
-- Executar no SQL Editor do Supabase (ou via `supabase db push`)

create extension if not exists "pgcrypto";

-- ============ INVITES ============
-- Cada cadastro exige um código de convite não utilizado. Sem convite válido, o
-- cadastro é rejeitado pelo próprio banco (ver handle_new_user mais abaixo).
create table if not exists public.invites (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  used boolean not null default false,
  used_by uuid,
  created_by uuid,
  created_at timestamptz not null default now()
);

alter table public.invites enable row level security;

-- ============ PROFILES ============
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null unique,
  role text not null default 'user' check (role in ('admin', 'user')),
  status text not null default 'pending' check (status in ('pending', 'approved', 'blocked')),
  blocked_reason text,
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

alter table public.invites
  add constraint invites_used_by_fkey foreign key (used_by) references public.profiles (id),
  add constraint invites_created_by_fkey foreign key (created_by) references public.profiles (id);

create policy "profiles_select_own_or_admin"
  on public.profiles for select
  using (auth.uid() = id or exists (
    select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'
  ));

create policy "profiles_update_admin_only"
  on public.profiles for update
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'));

create policy "invites_select_admin_only"
  on public.invites for select
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'));

create policy "invites_write_admin_only"
  on public.invites for all
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'));

-- ============ LICENSES ============
-- Estrutura apenas: sem fluxo de pagamento ainda. Um admin atribui/gerencia
-- manualmente por enquanto (UI de administração chega em módulo futuro).
create table if not exists public.licenses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  status text not null default 'active' check (status in ('active', 'expired', 'blocked')),
  expires_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.licenses enable row level security;

create policy "licenses_select_own_or_admin"
  on public.licenses for select
  using (user_id = auth.uid() or exists (
    select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'
  ));

create policy "licenses_write_admin_only"
  on public.licenses for all
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'));

-- ============ CADASTRO COM CONVITE (atômico) ============
-- Lê invite_code/username de raw_user_meta_data (enviados via
-- supabase.auth.signUp({ options: { data: { username, invite_code } } })),
-- valida e consome o convite dentro da MESMA transação da criação do usuário.
-- Se o convite for inválido ou já usado, a exceção desfaz tudo — o usuário
-- nem chega a ser criado em auth.users.
create or replace function public.handle_new_user()
returns trigger as $$
declare
  v_invite_code text;
  v_username text;
  v_invite_id uuid;
begin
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

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- ============ SEED ============
-- Convite inicial para conseguir criar a primeira conta.
-- Troque o código antes de usar em produção.
insert into public.invites (code) values ('STREAMLURK-FOUNDER') on conflict (code) do nothing;
