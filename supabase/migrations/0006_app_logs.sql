-- StreamLurk — tabela de logs do app
-- Executar após as migrações existentes.

create table if not exists public.app_logs (
  id uuid primary key default gen_random_uuid(),
  level text not null check (level in ('info', 'warn', 'error')),
  scope text not null,
  message text not null,
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.app_logs enable row level security;

create policy "app_logs_select_admin_only"
  on public.app_logs for select
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'));

create policy "app_logs_insert_authenticated"
  on public.app_logs for insert
  to authenticated
  with check (true);
