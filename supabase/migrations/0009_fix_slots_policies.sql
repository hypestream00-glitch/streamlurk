-- StreamLurk -- corrigir recursao de RLS em profiles/slots
-- Execute no SQL Editor do Supabase.

-- Helper sem RLS para checar se o usuario atual e admin.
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

-- Recria policies de profiles sem subquery recursiva em profiles.
drop policy if exists "profiles_select_own_or_admin" on public.profiles;
create policy "profiles_select_own_or_admin"
  on public.profiles for select
  using (auth.uid() = id or public.is_admin(auth.uid()));

drop policy if exists "profiles_update_admin_only" on public.profiles;
create policy "profiles_update_admin_only"
  on public.profiles for update
  using (public.is_admin(auth.uid()))
  with check (public.is_admin(auth.uid()));

-- Recria policies de slots sem FOR ALL (que afetava SELECT).
drop policy if exists "slots_write_admin_only" on public.slots;

create policy "slots_insert_admin_only"
  on public.slots for insert
  with check (public.is_admin(auth.uid()));

create policy "slots_update_admin_only"
  on public.slots for update
  using (public.is_admin(auth.uid()))
  with check (public.is_admin(auth.uid()));

create policy "slots_delete_admin_only"
  on public.slots for delete
  using (public.is_admin(auth.uid()));
