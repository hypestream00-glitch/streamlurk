-- StreamLurk -- fila de rotacao automatica por slot
-- Executar apos 0009.

create table if not exists public.slot_rotations (
  id uuid primary key default gen_random_uuid(),
  slot_id smallint not null references public.slots (id) on delete cascade,
  channel text not null,
  duration_minutes integer not null check (duration_minutes > 0),
  position integer not null check (position >= 1),
  is_active boolean not null default false,
  starts_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint slot_rotations_channel_not_blank check (length(btrim(channel)) > 0),
  constraint slot_rotations_slot_position_unique unique (slot_id, position)
);

create index if not exists slot_rotations_slot_idx on public.slot_rotations (slot_id);
create index if not exists slot_rotations_active_idx on public.slot_rotations (slot_id, is_active);

drop trigger if exists slot_rotations_set_updated_at on public.slot_rotations;
create trigger slot_rotations_set_updated_at
  before update on public.slot_rotations
  for each row execute procedure public.set_updated_at();

alter table public.slot_rotations enable row level security;

create or replace function public.is_admin(p_uid uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = p_uid
      and p.role = 'admin'
  );
$$;

revoke all on function public.is_admin(uuid) from public;
grant execute on function public.is_admin(uuid) to authenticated;

drop policy if exists "slot_rotations_select_authenticated" on public.slot_rotations;
create policy "slot_rotations_select_authenticated"
  on public.slot_rotations for select
  using (auth.role() = 'authenticated');

drop policy if exists "slot_rotations_insert_admin_only" on public.slot_rotations;
create policy "slot_rotations_insert_admin_only"
  on public.slot_rotations for insert
  with check (public.is_admin(auth.uid()));

drop policy if exists "slot_rotations_update_admin_only" on public.slot_rotations;
create policy "slot_rotations_update_admin_only"
  on public.slot_rotations for update
  using (public.is_admin(auth.uid()))
  with check (public.is_admin(auth.uid()));

drop policy if exists "slot_rotations_delete_admin_only" on public.slot_rotations;
create policy "slot_rotations_delete_admin_only"
  on public.slot_rotations for delete
  using (public.is_admin(auth.uid()));

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'slot_rotations'
  ) then
    alter publication supabase_realtime add table public.slot_rotations;
  end if;
end
$$;
