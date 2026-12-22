-- AKTUALIZÁCIA 10: tréner smie upraviť a doplniť údaje atlétov SVOJEJ skupiny.
-- Ukončenie členstva a inú ročnú sumu mení ďalej iba správca. Rodné číslo tréner smie doplniť, ale nevidí ho.
-- Dáta sa nemažú. Spustite celé v Supabase › SQL Editor › Run.

-- 1) úprava atléta trénerom (iba vo svojich skupinách, aj presun iba medzi svojimi skupinami)
drop policy if exists members_trainer_upd on public.members;
create policy members_trainer_upd on public.members for update to authenticated
  using (public.my_group(group_id)) with check (public.my_group(group_id));

-- 2) ukončenie a inú ročnú sumu tréner nezmení
create or replace function public.members_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not admin_group(old.group_id) then
    new.left_on := old.left_on;
    new.annual_amount := old.annual_amount;
  end if;
  return new;
end $$;
drop trigger if exists members_guard on public.members;
create trigger members_guard before update on public.members for each row execute function public.members_guard();

-- 3) doplnenie rodného čísla trénerom (prázdne nič nezmaže; čítať ho môže iba správca)
create or replace function public.trainer_set_birth_number(mid bigint, bn text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (my_member(mid) or admin_member(mid)) then raise exception 'Nemáte právo.'; end if;
  if coalesce(trim(bn), '') = '' then return; end if;
  insert into member_private (member_id, birth_number, updated_at) values (mid, trim(bn), now())
  on conflict (member_id) do update set birth_number = excluded.birth_number, updated_at = now();
end $$;
revoke all on function public.trainer_set_birth_number(bigint, text) from public, anon;
grant execute on function public.trainer_set_birth_number(bigint, text) to authenticated;

notify pgrst, 'reload schema';
select 'Aktualizácia 10 hotová' as stav;
