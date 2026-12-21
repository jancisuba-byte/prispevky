-- AKTUALIZÁCIA 7: appka pre viac klubov. Každý klub má vlastné skupiny, atlétov, platby a kódy.
-- Doterajšie dáta sa stanú klubom č. 1 (AC Stavbár Nitra). Nič sa nemaže, kódy ostávajú.
-- Bezpečné spustiť aj viackrát.

create table if not exists public.clubs (
  id bigint generated always as identity primary key,
  name text not null,
  slug text not null unique,             -- krátky názov do odkazu, napr. ac-stavbar-nitra
  iban text not null default '',
  account_name text not null default '',
  admin_email text not null unique,      -- prihlasovací účet správcu klubu
  active boolean not null default true,  -- zablokovaný klub sa nedá použiť
  created_at timestamptz not null default now()
);
insert into public.clubs (name, slug, iban, account_name, admin_email)
select 'AC Stavbár Nitra', 'ac-stavbar-nitra',
       coalesce((select iban from public.club_settings where id = 1), 'SK5965000000000020236790'),
       coalesce((select account_name from public.club_settings where id = 1), 'AC Stavbár Nitra'),
       'spravca@prispevky.acstavbar.sk'
where not exists (select 1 from public.clubs);

alter table public.groups add column if not exists club_id bigint references public.clubs(id) on delete cascade;
update public.groups set club_id = (select min(id) from public.clubs) where club_id is null;
alter table public.groups alter column club_id set not null;
alter table public.profiles add column if not exists club_id bigint references public.clubs(id) on delete cascade;
update public.profiles set club_id = (select min(id) from public.clubs) where club_id is null;
alter table public.audit_log add column if not exists club_id bigint;
update public.audit_log set club_id = (select min(id) from public.clubs) where club_id is null;

-- Pomocné funkcie: všetko správcu sa viaže na jeho klub ------------------------
create or replace function public.my_club() returns bigint language sql stable security definer set search_path = public as $$
  select p.club_id from profiles p join clubs c on c.id = p.club_id where p.id = auth.uid() and c.active;
$$;
create or replace function public.admin_group(gid bigint) returns boolean language sql stable security definer set search_path = public as $$
  select is_admin() and exists (select 1 from groups where id = gid and club_id = my_club());
$$;
create or replace function public.admin_member(mid bigint) returns boolean language sql stable security definer set search_path = public as $$
  select is_admin() and exists (select 1 from members m join groups g on g.id = m.group_id where m.id = mid and g.club_id = my_club());
$$;
create or replace function public.my_group(gid bigint) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from trainer_groups t join groups g on g.id = t.group_id join clubs c on c.id = g.club_id
                 where t.user_id = auth.uid() and t.group_id = gid and c.active);
$$;
create or replace function public.my_member(mid bigint) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from members m where m.id = mid and my_group(m.group_id));
$$;

-- Nový prihlasovací účet: správca klubu alebo účet skupiny
create or replace function public.handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
declare g groups%rowtype; c clubs%rowtype;
begin
  select * into g from groups where login_email = new.email;
  select * into c from clubs where admin_email = new.email;
  insert into profiles (id, email, name, role, club_id)
  values (new.id, new.email, coalesce(g.name, case when c.id is not null then 'Správca klubu' end, new.email),
          case when c.id is not null then 'admin' else 'trainer' end, coalesce(c.id, g.club_id));
  if g.id is not null then insert into trainer_groups values (new.id, g.id); end if;
  return new;
end $$;

-- História zmien si pamätá klub
create or replace function public.audit() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into audit_log (table_name, action, old_row, new_row, club_id)
  values (tg_table_name, tg_op, case when tg_op <> 'INSERT' then to_jsonb(old) end, case when tg_op <> 'DELETE' then to_jsonb(new) end,
          coalesce(my_club(), (select club_id from profiles where id = auth.uid())));
  return coalesce(new, old);
end $$;

-- Vytvorí prihlasovací účet (e-mail + kód) priamo v databáze
create or replace function public.make_login(mail text, code text) returns void language plpgsql security definer set search_path = public, extensions as $$
declare uid uuid := gen_random_uuid();
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change, email_change_token_new)
  values ('00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', mail,
    crypt(code, gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '');
  insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), uid, uid::text, jsonb_build_object('sub', uid::text, 'email', mail, 'email_verified', true),
    'email', now(), now(), now());
end $$;
revoke all on function public.make_login(text, text) from public, anon, authenticated;

create or replace function public.slugify(t text) returns text language sql immutable as $$
  select trim(both '-' from regexp_replace(translate(lower(trim(t)), 'áäčďéěíĺľňóôŕřšťúůýž', 'aacdeeillnoorrstuuyz'), '[^a-z0-9]+', '-', 'g'));
$$;

-- Registrácia nového klubu (môže ktokoľvek). Vytvorí klub a prihlásenie správcu s kódom.
create or replace function public.register_club(p_name text, p_iban text, p_account text, p_code text) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare base text; s text; n int := 1; mail text;
begin
  if coalesce(trim(p_name), '') = '' then raise exception 'Zadajte názov klubu.'; end if;
  if p_code !~ '^[0-9]{6,}$' then raise exception 'Kód správcu musí mať aspoň 6 číslic.'; end if;
  if (select count(*) from clubs where created_at > now() - interval '1 day') >= 20 then
    raise exception 'Dnes sa už zaregistrovalo veľa klubov. Skúste to zajtra.'; end if;
  if exists (select 1 from clubs where lower(name) = lower(trim(p_name))) then raise exception 'Klub s týmto názvom už existuje.'; end if;
  base := coalesce(nullif(slugify(p_name), ''), 'klub'); s := base;
  while exists (select 1 from clubs where slug = s) loop n := n + 1; s := base || '-' || n; end loop;
  mail := 'spravca-' || s || '@prispevky.acstavbar.sk';
  insert into clubs (name, slug, iban, account_name, admin_email)
  values (trim(p_name), s, upper(regexp_replace(coalesce(p_iban, ''), '\s', '', 'g')), coalesce(nullif(trim(p_account), ''), trim(p_name)), mail);
  perform make_login(mail, p_code); -- profil správcu s klubom vytvorí trigger
  return s;
end $$;
revoke all on function public.register_club(text, text, text, text) from public;
grant execute on function public.register_club(text, text, text, text) to anon, authenticated;

-- Správca mení údaje svojho klubu (názov, IBAN, názov účtu)
create or replace function public.save_club(p_name text, p_iban text, p_account text) returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() or my_club() is null then raise exception 'Iba správca klubu.'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'Zadajte názov klubu.'; end if;
  update clubs set name = trim(p_name), iban = upper(regexp_replace(coalesce(p_iban, ''), '\s', '', 'g')), account_name = coalesce(trim(p_account), '')
   where id = my_club();
end $$;
revoke all on function public.save_club(text, text, text) from public, anon;
grant execute on function public.save_club(text, text, text) to authenticated;

create or replace function public.set_group_code(gid bigint, code text) returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  if not admin_group(gid) then raise exception 'Kód môže meniť iba správca klubu.'; end if;
  if code !~ '^[0-9]{6,}$' then raise exception 'Kód musí mať aspoň 6 číslic.'; end if;
  update auth.users set encrypted_password = crypt(code, gen_salt('bf'))
   where email = (select login_email from groups where id = gid);
  if not found then raise exception 'Skupina nemá prihlasovací účet.'; end if;
end $$;

-- Kód správcu klubu (mení správca sám)
create or replace function public.set_admin_code(code text) returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  if not is_admin() or my_club() is null then raise exception 'Iba správca klubu.'; end if;
  if code !~ '^[0-9]{6,}$' then raise exception 'Kód musí mať aspoň 6 číslic.'; end if;
  update auth.users set encrypted_password = crypt(code, gen_salt('bf')) where id = auth.uid();
end $$;
revoke all on function public.set_admin_code(text) from public, anon;
grant execute on function public.set_admin_code(text) to authenticated;

create or replace function public.create_group(p_name text, p_age text, p_monthly numeric, p_annual numeric, p_code text)
returns bigint language plpgsql security definer set search_path = public, extensions as $$
declare base text; mail text; n int := 1; gid bigint; cid bigint := my_club(); cslug text;
begin
  if not is_admin() or cid is null then raise exception 'Skupinu môže pridať iba správca klubu.'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'Zadajte názov skupiny.'; end if;
  if p_annual is null or p_annual <= 0 then raise exception 'Zadajte ročný príspevok.'; end if;
  if p_code !~ '^[0-9]{6,}$' then raise exception 'Kód musí mať aspoň 6 číslic.'; end if;
  select slug into cslug from clubs where id = cid;
  base := coalesce(nullif(replace(slugify(p_name), '-', ''), ''), 'skupina');
  if cslug <> 'ac-stavbar-nitra' then base := cslug || '-' || base; end if;
  mail := base || '@prispevky.acstavbar.sk';
  while exists (select 1 from auth.users where email = mail) or exists (select 1 from groups where login_email = mail) loop
    n := n + 1; mail := base || n || '@prispevky.acstavbar.sk';
  end loop;
  insert into groups (name, trainer_name, age_label, monthly_fee, annual_fee, login_email, sort, club_id)
  values (trim(p_name), trim(p_name), nullif(trim(coalesce(p_age, '')), ''), p_monthly, p_annual, mail,
          coalesce((select max(sort) from groups where club_id = cid), 0) + 1, cid)
  returning id into gid;
  perform make_login(mail, p_code); -- prepojenie účtu so skupinou spraví trigger
  return gid;
end $$;

create or replace function public.set_annual_paid(mid bigint, yr int, paid boolean) returns void language plpgsql security definer set search_path = public as $$
declare m members%rowtype; g groups%rowtype;
begin
  if not (admin_member(mid) or my_member(mid)) then raise exception 'Nemáte právo.'; end if;
  select * into m from members where id = mid;
  select * into g from groups where id = m.group_id;
  delete from payments where member_id = mid and year = yr and month = 0;
  if paid then
    update members set plans = plans || jsonb_build_object(yr::text, 'annual') where id = mid;
    insert into payments (member_id, year, month, amount, method, note)
    values (mid, yr, 0, coalesce(m.annual_amount, g.annual_fee), case when admin_member(mid) then 'transfer' else 'cash' end, case when admin_member(mid) then 'ročne – správca' else 'hotovosť – tréner' end);
  elsif g.monthly_fee is not null then
    update members set plans = plans || jsonb_build_object(yr::text, 'monthly') where id = mid;
  end if;
end $$;
create or replace function public.set_month_paid(mid bigint, yr int, mon int, sick boolean) returns void
language plpgsql security definer set search_path = public as $$
declare m members%rowtype; g groups%rowtype; fee numeric; other numeric;
begin
  if not (admin_member(mid) or my_member(mid)) then raise exception 'Nemáte právo.'; end if;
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

-- Práva: správca vidí a mení iba svoj klub ----------------------------------------
alter table public.clubs enable row level security;
revoke all on public.clubs from anon, authenticated;
grant select (id, name, slug, active, admin_email) on public.clubs to anon;   -- zoznam klubov na prihlásenie
grant select on public.clubs to authenticated;
drop policy if exists clubs_list on public.clubs;
create policy clubs_list on public.clubs for select to anon using (active);
drop policy if exists clubs_read on public.clubs;
create policy clubs_read on public.clubs for select to authenticated using (id = (select club_id from profiles where id = auth.uid()));

drop policy if exists groups_read on public.groups;
create policy groups_read on public.groups for select to anon using (exists (select 1 from clubs c where c.id = club_id and c.active));
drop policy if exists groups_read_auth on public.groups;
create policy groups_read_auth on public.groups for select to authenticated using (club_id = my_club() or my_group(id));
drop policy if exists groups_admin on public.groups;
create policy groups_admin on public.groups for all to authenticated using (admin_group(id)) with check (is_admin() and club_id = my_club());
drop policy if exists profiles_read on public.profiles;
create policy profiles_read on public.profiles for select to authenticated using (id = auth.uid() or (is_admin() and club_id = my_club()));
drop policy if exists profiles_admin on public.profiles;
create policy profiles_admin on public.profiles for update to authenticated using (is_admin() and club_id = my_club()) with check (is_admin() and club_id = my_club());
drop policy if exists tg_read on public.trainer_groups;
create policy tg_read on public.trainer_groups for select to authenticated using (user_id = auth.uid() or admin_group(group_id));
drop policy if exists tg_admin on public.trainer_groups;
create policy tg_admin on public.trainer_groups for all to authenticated using (admin_group(group_id)) with check (admin_group(group_id));
drop policy if exists members_read on public.members;
create policy members_read on public.members for select to authenticated using (admin_group(group_id) or my_group(group_id));
drop policy if exists members_admin on public.members;
create policy members_admin on public.members for all to authenticated using (admin_group(group_id)) with check (admin_group(group_id));
drop policy if exists marks_read on public.month_marks;
create policy marks_read on public.month_marks for select to authenticated using (admin_member(member_id) or my_member(member_id));
drop policy if exists marks_ins on public.month_marks;
create policy marks_ins on public.month_marks for insert to authenticated with check (admin_member(member_id) or my_member(member_id));
drop policy if exists marks_upd on public.month_marks;
create policy marks_upd on public.month_marks for update to authenticated using (admin_member(member_id) or my_member(member_id)) with check (admin_member(member_id) or my_member(member_id));
drop policy if exists marks_del on public.month_marks;
create policy marks_del on public.month_marks for delete to authenticated using (admin_member(member_id) or my_member(member_id));
drop policy if exists pay_read on public.payments;
create policy pay_read on public.payments for select to authenticated using (admin_member(member_id) or my_member(member_id));
drop policy if exists pay_ins on public.payments;
create policy pay_ins on public.payments for insert to authenticated with check (admin_member(member_id));
drop policy if exists pay_admin_upd on public.payments;
create policy pay_admin_upd on public.payments for update to authenticated using (admin_member(member_id)) with check (admin_member(member_id));
drop policy if exists pay_admin_del on public.payments;
create policy pay_admin_del on public.payments for delete to authenticated using (admin_member(member_id));
drop policy if exists audit_read on public.audit_log;
create policy audit_read on public.audit_log for select to authenticated using (is_admin() and club_id = my_club());
drop policy if exists private_admin on public.member_private;
create policy private_admin on public.member_private for all to authenticated using (admin_member(member_id)) with check (admin_member(member_id));
-- starý spoločný účet klubu sa už nepoužíva (IBAN je pri klube)
drop policy if exists club_settings_read on public.club_settings;
create policy club_settings_read on public.club_settings for select to authenticated using (my_club() = (select min(id) from clubs));
drop policy if exists club_settings_admin on public.club_settings;
create policy club_settings_admin on public.club_settings for update to authenticated using (false);

notify pgrst, 'reload schema';
select c.name as klub, c.slug, count(g.id) as skupin from public.clubs c left join public.groups g on g.club_id = c.id group by c.id order by c.id;
