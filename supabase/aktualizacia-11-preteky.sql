-- AKTUALIZÁCIA 11: PRETEKY
-- Pretek má názov, dátum, miesto a rozsah ročníkov (od – do). Pridať sa dajú iba atléti narodení v tomto rozsahu.
-- Pretek zakladá správca aj tréner; mení a maže ho správca alebo ten, kto ho založil. Tréner pridáva a odoberá atlétov svojej skupiny. Dáta sa nemažú.
-- Spustite celé v Supabase › SQL Editor › Run.

create table if not exists public.races (
  id bigint generated always as identity primary key,
  club_id bigint not null default public.my_club() references public.clubs(id) on delete cascade,
  name text not null,
  race_date date,
  place text,
  year_from int,
  year_to int,
  note text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  check (year_from is null or year_to is null or year_from <= year_to)
);
create table if not exists public.race_entries (
  race_id bigint not null references public.races(id) on delete cascade,
  member_id bigint not null references public.members(id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (race_id, member_id)
);
alter table public.races enable row level security;
alter table public.race_entries enable row level security;
grant select, insert, update, delete on public.races, public.race_entries to authenticated;

alter table public.races add column if not exists created_by uuid default auth.uid();

-- preteky vidí a zakladá celý klub (správca aj tréneri); meniť a mazať smie správca alebo ten, kto pretek založil
drop policy if exists races_admin on public.races;
drop policy if exists races_read on public.races;
create policy races_read on public.races for select to authenticated using (club_id = public.my_club());
drop policy if exists races_add on public.races;
create policy races_add on public.races for insert to authenticated with check (club_id = public.my_club());
drop policy if exists races_change on public.races;
create policy races_change on public.races for update to authenticated
  using (club_id = public.my_club() and (public.is_admin() or created_by = auth.uid()))
  with check (club_id = public.my_club());
drop policy if exists races_remove on public.races;
create policy races_remove on public.races for delete to authenticated
  using (club_id = public.my_club() and (public.is_admin() or created_by = auth.uid()));

-- prihlásení atléti: správca všetkých, tréner iba svojich
create or replace function public.race_in_my_club(rid bigint) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from races r where r.id = rid and r.club_id = my_club());
$$;
drop policy if exists entries_read on public.race_entries;
create policy entries_read on public.race_entries for select to authenticated using (public.race_in_my_club(race_id));
drop policy if exists entries_add on public.race_entries;
create policy entries_add on public.race_entries for insert to authenticated
  with check (public.race_in_my_club(race_id) and (public.admin_member(member_id) or public.my_member(member_id)));
drop policy if exists entries_remove on public.race_entries;
create policy entries_remove on public.race_entries for delete to authenticated
  using (public.race_in_my_club(race_id) and (public.admin_member(member_id) or public.my_member(member_id)));

-- kontrola ročníka pri pridaní atléta
create or replace function public.race_entry_check() returns trigger language plpgsql security definer set search_path = public as $$
declare r races%rowtype; y int;
begin
  select * into r from races where id = new.race_id;
  select coalesce(m.birth_year, extract(year from m.birth_date)::int) into y from members m where m.id = new.member_id;
  if (r.year_from is not null or r.year_to is not null) then
    if y is null then raise exception 'Atlét nemá zadaný rok narodenia.'; end if;
    if y < coalesce(r.year_from, y) or y > coalesce(r.year_to, y) then
      raise exception 'Pretek je iba pre ročníky % – %.', coalesce(r.year_from::text, '…'), coalesce(r.year_to::text, '…');
    end if;
  end if;
  return new;
end $$;
drop trigger if exists race_entry_check on public.race_entries;
create trigger race_entry_check before insert on public.race_entries for each row execute function public.race_entry_check();

notify pgrst, 'reload schema';
select 'Aktualizácia 11 hotová' as stav;
