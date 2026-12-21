-- AKTUALIZÁCIA 6: dátum narodenia, adresa a rodné číslo atléta (rodné číslo vidí iba správca). Nič nemaže.
-- Údaje o atlétovi: dátum narodenia a adresa (vidí tréner svojej skupiny aj správca).
alter table public.members add column if not exists birth_date date;
alter table public.members add column if not exists address_street text;
alter table public.members add column if not exists address_no text;
alter table public.members add column if not exists address_city text;
alter table public.members add column if not exists address_zip text;

-- Rodné číslo je citlivý údaj (GDPR): samostatná tabuľka, ČÍTAŤ a meniť ho môže IBA správca.
-- Tréner ho smie iba zadať pri pridaní dieťaťa do svojej skupiny, potom ho už nevidí.
create table if not exists public.member_private (
  member_id bigint primary key references public.members(id) on delete cascade,
  birth_number text not null,
  updated_at timestamptz not null default now()
);
alter table public.member_private enable row level security;
grant select, insert, update, delete on public.member_private to authenticated;
drop policy if exists private_admin on public.member_private;
create policy private_admin on public.member_private for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists private_trainer_ins on public.member_private;
create policy private_trainer_ins on public.member_private for insert to authenticated with check (public.my_member(member_id));
notify pgrst, 'reload schema';
select 'aktualizácia 6 hotová' as stav;
