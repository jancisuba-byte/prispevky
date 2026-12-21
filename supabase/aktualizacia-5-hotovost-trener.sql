-- AKTUALIZÁCIA 5: zaškrtnutie trénera (40 € / 30 €) = zaplatené v hotovosti. Nič nemaže.
-- Tréner v mriežke zaškrtne 40 € (chodil) alebo 30 € (chýbal) = rodič zaplatil za mesiac v hotovosti.
-- Zapíše značku aj hotovostnú úhradu (doplatok do sumy mesiaca); odškrtnutie oboje zruší.
-- Úhrady z účtu (výpis) ostávajú nedotknuté.
create or replace function public.set_month_paid(mid bigint, yr int, mon int, sick boolean) returns void
language plpgsql security definer set search_path = public as $$
declare m members%rowtype; g groups%rowtype; fee numeric; other numeric;
begin
  if not (is_admin() or my_member(mid)) then raise exception 'Nemáte právo.'; end if;
  if mon < 1 or mon > 12 then raise exception 'Zlý mesiac.'; end if;
  select * into m from members where id = mid;
  select * into g from groups where id = m.group_id;
  delete from payments where member_id = mid and year = yr and month = mon and method = 'cash' and note = 'hotovosť – tréner';
  if sick is null then
    delete from month_marks where member_id = mid and year = yr and month = mon;
    return;
  end if;
  insert into month_marks (member_id, year, month, sick, marked_by, marked_at)
  values (mid, yr, mon, sick, auth.uid(), now())
  on conflict (member_id, year, month) do update set sick = excluded.sick, marked_by = excluded.marked_by, marked_at = excluded.marked_at;
  if g.monthly_fee is null or coalesce(m.plans->>yr::text, '') = 'annual' then return; end if;
  fee := case when sick then 30 else g.monthly_fee end;
  select coalesce(sum(amount), 0) into other from payments where member_id = mid and year = yr and month = mon;
  if other < fee then
    insert into payments (member_id, year, month, amount, method, note) values (mid, yr, mon, fee - other, 'cash', 'hotovosť – tréner');
  end if;
end $$;
revoke all on function public.set_month_paid(bigint, int, int, boolean) from public, anon;
grant execute on function public.set_month_paid(bigint, int, int, boolean) to authenticated;
-- Štvorček „celý rok“ od trénera = hotovosť, od správcu = účet.
-- Zapne ročnú platbu na daný rok a zapíše ročnú úhradu; vypnutie ju zmaže a vráti mesačnú platbu.
create or replace function public.set_annual_paid(mid bigint, yr int, paid boolean) returns void language plpgsql security definer set search_path = public as $$
declare m members%rowtype; g groups%rowtype;
begin
  if not (is_admin() or my_member(mid)) then raise exception 'Nemáte právo.'; end if;
  select * into m from members where id = mid;
  select * into g from groups where id = m.group_id;
  delete from payments where member_id = mid and year = yr and month = 0;
  if paid then
    update members set plans = plans || jsonb_build_object(yr::text, 'annual') where id = mid;
    insert into payments (member_id, year, month, amount, method, note)
    values (mid, yr, 0, coalesce(m.annual_amount, g.annual_fee), case when is_admin() then 'transfer' else 'cash' end, case when is_admin() then 'ročne – správca' else 'hotovosť – tréner' end);
  elsif g.monthly_fee is not null then
    update members set plans = plans || jsonb_build_object(yr::text, 'monthly') where id = mid;
  end if;
end $$;
revoke all on function public.set_annual_paid(bigint, int, boolean) from public, anon;
grant execute on function public.set_annual_paid(bigint, int, boolean) to authenticated;
notify pgrst, 'reload schema';
select 'aktualizácia 5 hotová' as stav;
