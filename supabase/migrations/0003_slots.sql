-- StreamLurk — gerenciamento dos 15 slots de lives pelo painel admin
-- Executar no SQL Editor do Supabase (ou via `supabase db push`)

-- ============ SLOTS ============
-- Config administrável de cada um dos 15 slots. Campos de runtime (status,
-- viewerCount, isLoaded, isMuted, loadedAt) NÃO ficam aqui — são estado local
-- de cada instância do app, nunca persistido nem compartilhado.
create table if not exists public.slots (
  id smallint primary key check (id between 1 and 15),
  channel text,
  streamer_name text,
  is_premium boolean not null default false,
  is_enabled boolean not null default true,
  updated_by uuid references public.profiles (id),
  updated_at timestamptz not null default now()
);

alter table public.slots enable row level security;

-- Qualquer usuário autenticado (comunidade) pode ler os 15 slots — é o que
-- alimenta a tela pública de Lives.
create policy "slots_select_authenticated"
  on public.slots for select
  using (auth.role() = 'authenticated');

-- Só admin pode criar/editar/remover configuração de slot.
create policy "slots_write_admin_only"
  on public.slots for all
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'))
  with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'));

-- Realtime: é isso que faz a tela pública de Lives atualizar sozinha quando
-- o admin altera um canal em qualquer sessão.
alter publication supabase_realtime add table public.slots;

-- ============ SEED ============
-- Garante que os 15 slots sempre existam. Slot 1 nasce Premium (o admin
-- pode trocar isso depois pelo painel — is_premium é editável).
insert into public.slots (id, is_premium, is_enabled)
select gen.id, gen.id = 1, true
from generate_series(1, 15) as gen(id)
on conflict (id) do nothing;
