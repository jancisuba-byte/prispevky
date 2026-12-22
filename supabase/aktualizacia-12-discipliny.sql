-- AKTUALIZÁCIA 12: disciplíny pri prihlásenom atlétovi (napr. „60 m, skok do diaľky“).
-- Zapisuje správca alebo tréner atléta. Dáta sa nemažú. Spustite celé v Supabase › SQL Editor › Run.
alter table public.race_entries add column if not exists disciplines text not null default '';

drop policy if exists entries_change on public.race_entries;
create policy entries_change on public.race_entries for update to authenticated
  using (public.race_in_my_club(race_id) and (public.admin_member(member_id) or public.my_member(member_id)))
  with check (public.race_in_my_club(race_id) and (public.admin_member(member_id) or public.my_member(member_id)));

notify pgrst, 'reload schema';
select 'Aktualizácia 12 hotová' as stav;
