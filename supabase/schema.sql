-- Databáza pre aplikáciu Členské príspevky (viac klubov; prvý klub AC Stavbár Nitra)
-- Spustiť raz v Supabase: SQL Editor -> New query -> vložiť celý súbor -> Run.

create table public.groups (
  id bigint generated always as identity primary key,
  name text not null,
  trainer_name text,
  age_label text,
  monthly_fee numeric(8,2),          -- null = skupina platí iba ročne
  annual_fee numeric(8,2) not null,
  login_email text unique,           -- prihlasovací účet skupiny; heslo účtu = kód skupiny
  is_staff boolean not null default false, -- skupina Vedenie/tréneri (nie atléti)
  sort int default 0
);

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text,
  email text,
  role text not null default 'trainer' check (role in ('admin','trainer'))
);

create table public.trainer_groups (
  user_id uuid references public.profiles(id) on delete cascade,
  group_id bigint references public.groups(id) on delete cascade,
  primary key (user_id, group_id)
);

create table public.members (
  id bigint generated always as identity primary key,
  first_name text not null,
  last_name text not null,
  birth_year int,
  group_id bigint references public.groups(id),
  parent_name text,                           -- rodič / zákonný zástupca
  phone text,
  email text,
  joined_on date not null default current_date,
  left_on date,
  plan text not null default 'monthly' check (plan in ('monthly','annual')),
  plans jsonb not null default '{}'::jsonb,   -- spôsob platby podľa roka, napr. {"2027":"annual"}
  annual_amount numeric(8,2),                 -- iná ročná suma (napr. nástup počas roka), inak podľa skupiny
  note text
);

-- Tréner za každý mesiac zaškrtne: chodil (plná suma, 40 €) alebo chýbal (30 €)
create table public.month_marks (
  member_id bigint references public.members(id) on delete cascade,
  year int not null,
  month int not null check (month between 1 and 12),
  sick boolean not null,
  marked_by uuid default auth.uid() references public.profiles(id),
  marked_at timestamptz default now(),
  primary key (member_id, year, month)
);

create table public.payments (
  id bigint generated always as identity primary key,
  member_id bigint not null references public.members(id) on delete cascade,
  year int not null,
  month int not null check (month between 0 and 12),  -- 0 = ročný príspevok
  amount numeric(8,2) not null,
  method text not null check (method in ('cash','transfer')),
  paid_on date not null default current_date,
  note text,
  recorded_by uuid default auth.uid() references public.profiles(id),
  recorded_at timestamptz default now()
);
create index on public.payments (year);
create index on public.month_marks (year);

create table public.audit_log (
  id bigint generated always as identity primary key,
  at timestamptz default now(),
  user_id uuid default auth.uid(),
  table_name text,
  action text,
  old_row jsonb,
  new_row jsonb
);

-- Pomocné funkcie pre práva -------------------------------------------------
create function public.is_admin() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role = 'admin');
$$;
create function public.my_group(gid bigint) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from trainer_groups where user_id = auth.uid() and group_id = gid);
$$;
create function public.my_member(mid bigint) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from members m join trainer_groups t on t.group_id = m.group_id
                 where m.id = mid and t.user_id = auth.uid());
$$;
-- Nový účet: ak jeho e-mail patrí skupine, dostane prístup iba k nej; účet správcu dostane rolu admin.
create function public.handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
declare g groups%rowtype;
begin
  select * into g from groups where login_email = new.email;
  insert into profiles (id, email, name, role)
  values (new.id, new.email, coalesce(g.name, case when new.email = 'spravca@prispevky.acstavbar.sk' then 'Správca klubu' end, new.email),
          case when new.email = 'spravca@prispevky.acstavbar.sk' then 'admin' else 'trainer' end);
  if g.id is not null then insert into trainer_groups values (new.id, g.id); end if;
  return new;
end $$;

-- Správca mení kód skupiny priamo v aplikácii (kód = heslo účtu skupiny).
create function public.set_group_code(gid bigint, code text) returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  if not is_admin() then raise exception 'Kód môže meniť iba správca.'; end if;
  if code !~ '^[0-9]{6,}$' then raise exception 'Kód musí mať aspoň 6 číslic.'; end if;
  update auth.users set encrypted_password = crypt(code, gen_salt('bf'))
   where email = (select login_email from groups where id = gid);
  if not found then raise exception 'Skupina nemá prihlasovací účet.'; end if;
end $$;
revoke all on function public.set_group_code(bigint, text) from public, anon;
grant execute on function public.set_group_code(bigint, text) to authenticated;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

-- História zmien
create function public.audit() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into audit_log (table_name, action, old_row, new_row)
  values (tg_table_name, tg_op, case when tg_op <> 'INSERT' then to_jsonb(old) end, case when tg_op <> 'DELETE' then to_jsonb(new) end);
  return coalesce(new, old);
end $$;
create trigger audit_members after insert or update or delete on public.members for each row execute function public.audit();
create trigger audit_payments after insert or update or delete on public.payments for each row execute function public.audit();
create trigger audit_marks after insert or update or delete on public.month_marks for each row execute function public.audit();
create trigger audit_groups after insert or update or delete on public.groups for each row execute function public.audit();

-- Štvorček „zaplatené na celý rok“: tréner (svojim deťom) alebo správca.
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

-- Správca pridá v appke novú skupinu: vytvorí sa skupina aj jej prihlásenie s kódom.
create or replace function public.create_group(p_name text, p_age text, p_monthly numeric, p_annual numeric, p_code text)
returns bigint language plpgsql security definer set search_path = public, extensions as $$
declare
  base text; mail text; n int := 1; gid bigint; uid uuid;
begin
  if not is_admin() then raise exception 'Skupinu môže pridať iba správca.'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'Zadajte názov skupiny.'; end if;
  if p_annual is null or p_annual <= 0 then raise exception 'Zadajte ročný príspevok.'; end if;
  if p_code !~ '^[0-9]{6,}$' then raise exception 'Kód musí mať aspoň 6 číslic.'; end if;
  base := regexp_replace(translate(lower(trim(p_name)), 'áäčďéěíĺľňóôŕřšťúůýž', 'aacdeeillnoorrstuuyz'), '[^a-z0-9]', '', 'g');
  if base = '' then base := 'skupina'; end if;
  mail := base || '@prispevky.acstavbar.sk';
  while exists (select 1 from auth.users where email = mail) or exists (select 1 from groups where login_email = mail) loop
    n := n + 1; mail := base || n || '@prispevky.acstavbar.sk';
  end loop;
  insert into groups (name, trainer_name, age_label, monthly_fee, annual_fee, login_email, sort)
  values (trim(p_name), trim(p_name), nullif(trim(coalesce(p_age, '')), ''), p_monthly, p_annual, mail,
          coalesce((select max(sort) from groups), 0) + 1)
  returning id into gid;
  uid := gen_random_uuid();
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change, email_change_token_new)
  values ('00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', mail,
    crypt(p_code, gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '');
  insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), uid, uid::text, jsonb_build_object('sub', uid::text, 'email', mail, 'email_verified', true),
    'email', now(), now(), now());
  return gid; -- prepojenie účtu so skupinou spraví trigger on_auth_user_created
end $$;
revoke all on function public.create_group(text, text, numeric, numeric, text) from public, anon;
grant execute on function public.create_group(text, text, numeric, numeric, text) to authenticated;

-- Práva (Row Level Security) ---------------------------------------------------
alter table public.groups enable row level security;
alter table public.profiles enable row level security;
alter table public.trainer_groups enable row level security;
alter table public.members enable row level security;
alter table public.month_marks enable row level security;
alter table public.payments enable row level security;
alter table public.audit_log enable row level security;

-- zoznam skupín vidno aj na prihlasovacej obrazovke, mení iba admin
create policy groups_read on public.groups for select to anon, authenticated using (true);
create policy groups_admin on public.groups for all to authenticated using (is_admin()) with check (is_admin());

-- profil: každý vidí seba, admin všetkých a mení roly
create policy profiles_read on public.profiles for select to authenticated using (id = auth.uid() or is_admin());
create policy profiles_admin on public.profiles for update to authenticated using (is_admin()) with check (is_admin());

create policy tg_read on public.trainer_groups for select to authenticated using (user_id = auth.uid() or is_admin());
create policy tg_admin on public.trainer_groups for all to authenticated using (is_admin()) with check (is_admin());

-- členov vidí tréner iba vo svojich skupinách, mení admin
create policy members_read on public.members for select to authenticated using (is_admin() or my_group(group_id));
create policy members_admin on public.members for all to authenticated using (is_admin()) with check (is_admin());
-- tréner môže pridať nové dieťa, ale iba do svojej skupiny (upraviť a ukončiť ho môže iba správca)
create policy members_trainer_ins on public.members for insert to authenticated with check (my_group(group_id));

-- 40 € / 30 € zaškrtáva tréner svojim členom (aj admin)
create policy marks_read on public.month_marks for select to authenticated using (is_admin() or my_member(member_id));
create policy marks_ins on public.month_marks for insert to authenticated with check (is_admin() or my_member(member_id));
create policy marks_upd on public.month_marks for update to authenticated using (is_admin() or my_member(member_id)) with check (is_admin() or my_member(member_id));
create policy marks_del on public.month_marks for delete to authenticated using (is_admin() or my_member(member_id));

-- úhrady: tréner iba vidí stav svojich členov; zapisuje a maže iba admin
create policy pay_read on public.payments for select to authenticated using (is_admin() or my_member(member_id));
create policy pay_ins on public.payments for insert to authenticated with check (is_admin());
create policy pay_admin_upd on public.payments for update to authenticated using (is_admin()) with check (is_admin());
create policy pay_admin_del on public.payments for delete to authenticated using (is_admin());

create policy audit_read on public.audit_log for select to authenticated using (is_admin());

-- Prístup cez API iba pre prihlásených (práva riadkov stráži RLS vyššie)
revoke all on all tables in schema public from anon;
grant select on public.groups to anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- Základné skupiny klubu
insert into public.groups (name, trainer_name, age_label, monthly_fee, annual_fee, login_email, sort) values
  ('Gabika', 'Gabika', '4–6 r.', 40, 400, 'gabika@prispevky.acstavbar.sk', 1),
  ('Sofia', 'Sofia', '7–10 r.', 40, 400, 'sofia@prispevky.acstavbar.sk', 2),
  ('Lucia', 'Lucia', '11–12 r.', 40, 400, 'lucia@prispevky.acstavbar.sk', 3),
  ('Maroš', 'Maroš', '12+ r.', 40, 400, 'maros@prispevky.acstavbar.sk', 4),
  ('Silvia', 'Silvia', '12+ r.', null, 300, 'silvia@prispevky.acstavbar.sk', 5),
  ('Zuzana', 'Zuzana', '12+ r.', null, 300, 'zuzana@prispevky.acstavbar.sk', 6),
  ('Janko T.', 'Janko T.', '12+ r.', null, 300, 'janko@prispevky.acstavbar.sk', 7),
  ('Atléti', null, null, null, 300, 'atleti@prispevky.acstavbar.sk', 8),
  ('Vedenie/tréneri', null, null, null, 300, 'vedenie@prispevky.acstavbar.sk', 9);
update public.groups set is_staff = true where login_email = 'vedenie@prispevky.acstavbar.sk';

-- Účet klubu (IBAN, názov účtu) – mení správca v appke
create table if not exists public.club_settings (
  id int primary key default 1 check (id = 1),
  iban text not null default '',
  account_name text not null default '',
  updated_at timestamptz not null default now()
);
insert into public.club_settings (id, iban, account_name)
values (1, 'SK5965000000000020236790', 'AC Stavbár Nitra') on conflict (id) do nothing;
alter table public.club_settings enable row level security;
grant select, update on public.club_settings to authenticated;
drop policy if exists club_settings_read on public.club_settings;
create policy club_settings_read on public.club_settings for select to authenticated using (true);
drop policy if exists club_settings_admin on public.club_settings;
create policy club_settings_admin on public.club_settings for update to authenticated using (is_admin()) with check (is_admin());
drop trigger if exists audit_club_settings on public.club_settings;
create trigger audit_club_settings after update on public.club_settings for each row execute function public.audit();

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

-- Registrácia klubu cez e-mail (aktualizácia 8)
-- Klub vznikne pri registrácii, ale zapne sa až po kliknutí na odkaz v potvrdzovacom e-maile.

-- Nový účet: správca nového klubu (z registrácie), správca existujúceho klubu alebo účet skupiny
create or replace function public.handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
declare g groups%rowtype; c clubs%rowtype; cname text := nullif(trim(new.raw_user_meta_data->>'club_name'), '');
        base text; s text; n int := 1;
begin
  select * into g from groups where login_email = new.email;
  select * into c from clubs where admin_email = new.email;
  if c.id is null and g.id is null and cname is not null then
    if exists (select 1 from clubs where lower(name) = lower(cname)) then raise exception 'Klub s týmto názvom už existuje.'; end if;
    base := coalesce(nullif(slugify(cname), ''), 'klub'); s := base;
    while exists (select 1 from clubs where slug = s) loop n := n + 1; s := base || '-' || n; end loop;
    insert into clubs (name, slug, account_name, admin_email, active)
    values (cname, s, cname, new.email, new.email_confirmed_at is not null)
    returning * into c;
  end if;
  insert into profiles (id, email, name, role, club_id)
  values (new.id, new.email, coalesce(g.name, case when c.id is not null then 'Správca klubu' end, new.email),
          case when c.id is not null then 'admin' else 'trainer' end, coalesce(c.id, g.club_id));
  if g.id is not null then insert into trainer_groups values (new.id, g.id); end if;
  return new;
end $$;

-- Po potvrdení e-mailu sa klub zapne
create or replace function public.handle_user_confirmed() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.email_confirmed_at is null and new.email_confirmed_at is not null then
    update clubs set active = true where admin_email = new.email;
  end if;
  return new;
end $$;
drop trigger if exists on_auth_user_confirmed on auth.users;
create trigger on_auth_user_confirmed after update of email_confirmed_at on auth.users for each row execute function public.handle_user_confirmed();

-- Je názov klubu voľný? (kontrola pred registráciou)
create or replace function public.club_name_free(p_name text) returns boolean language sql stable security definer set search_path = public as $$
  select not exists (select 1 from clubs where lower(name) = lower(trim(p_name)));
$$;
grant execute on function public.club_name_free(text) to anon, authenticated;

-- Prihlásenie názvom klubu: vráti prihlasovací účet iba pri kluboch bez skutočného e-mailu (napr. AC Stavbár Nitra).
-- Skutočné e-maily správcov sa nikomu neukazujú – títo správcovia sa prihlasujú e-mailom.
create or replace function public.club_login(p_club text) returns text language sql stable security definer set search_path = public as $$
  select admin_email from clubs
   where active and (lower(name) = lower(trim(p_club)) or slug = lower(trim(p_club)))
     and admin_email like '%@prispevky.acstavbar.sk' limit 1;
$$;
grant execute on function public.club_login(text) to anon, authenticated;

-- E-maily správcov už nie sú verejné
revoke select (admin_email) on public.clubs from anon;

-- Stará registrácia bez e-mailu sa už nedá použiť
revoke execute on function public.register_club(text, text, text, text) from anon, authenticated;

-- Heslo správcu: aspoň 6 znakov
create or replace function public.set_admin_code(code text) returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  if not is_admin() or my_club() is null then raise exception 'Iba správca klubu.'; end if;
  if length(code) < 6 then raise exception 'Heslo musí mať aspoň 6 znakov.'; end if;
  update auth.users set encrypted_password = crypt(code, gen_salt('bf')) where id = auth.uid();
end $$;


-- AKTUALIZÁCIA 9: upratanie nepotvrdených registrácií. Maže IBA nepotvrdené (vypnuté) kluby, ktorých správca už neexistuje.

-- 1) upratať kluby po zmazaných testovacích používateľoch
delete from public.clubs c
 where not c.active
   and not exists (select 1 from auth.users u where u.email = c.admin_email)
   and not exists (select 1 from public.groups g where g.club_id = c.id);

-- 2) keď sa zmaže používateľ (Authentication -> Users), zmaže sa aj jeho nepotvrdený klub
create or replace function public.handle_user_deleted() returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from clubs c where c.admin_email = old.email and not c.active
     and not exists (select 1 from groups g where g.club_id = c.id);
  return old;
end $$;
drop trigger if exists on_auth_user_deleted on auth.users;
create trigger on_auth_user_deleted after delete on auth.users for each row execute function public.handle_user_deleted();

-- 3) názov blokuje iba potvrdený klub alebo klub, ktorého správca ešte existuje
create or replace function public.club_name_free(p_name text) returns boolean language sql stable security definer set search_path = public as $$
  select not exists (select 1 from clubs c where lower(c.name) = lower(trim(p_name))
                       and (c.active or exists (select 1 from auth.users u where u.email = c.admin_email)));
$$;

-- 4) nová registrácia s názvom nepotvrdeného klubu po zmazanom používateľovi ho nahradí
create or replace function public.handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
declare g groups%rowtype; c clubs%rowtype; cname text := nullif(trim(new.raw_user_meta_data->>'club_name'), '');
        base text; s text; n int := 1;
begin
  select * into g from groups where login_email = new.email;
  select * into c from clubs where admin_email = new.email;
  if c.id is null and g.id is null and cname is not null then
    delete from clubs x where lower(x.name) = lower(cname) and not x.active
       and not exists (select 1 from auth.users u where u.email = x.admin_email)
       and not exists (select 1 from groups gg where gg.club_id = x.id);
    if exists (select 1 from clubs where lower(name) = lower(cname)) then raise exception 'Klub s týmto názvom už existuje.'; end if;
    base := coalesce(nullif(slugify(cname), ''), 'klub'); s := base;
    while exists (select 1 from clubs where slug = s) loop n := n + 1; s := base || '-' || n; end loop;
    insert into clubs (name, slug, account_name, admin_email, active)
    values (cname, s, cname, new.email, new.email_confirmed_at is not null)
    returning * into c;
  end if;
  insert into profiles (id, email, name, role, club_id)
  values (new.id, new.email, coalesce(g.name, case when c.id is not null then 'Správca klubu' end, new.email),
          case when c.id is not null then 'admin' else 'trainer' end, coalesce(c.id, g.club_id));
  if g.id is not null then insert into trainer_groups values (new.id, g.id); end if;
  return new;
end $$;

notify pgrst, 'reload schema';
select name as klub, active as zapnuty from public.clubs order by id;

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

-- AKTUALIZÁCIA 12: disciplíny pri prihlásenom atlétovi (napr. „60 m, skok do diaľky“).
-- Zapisuje správca alebo tréner atléta. Dáta sa nemažú. Spustite celé v Supabase › SQL Editor › Run.
alter table public.race_entries add column if not exists disciplines text not null default '';

drop policy if exists entries_change on public.race_entries;
create policy entries_change on public.race_entries for update to authenticated
  using (public.race_in_my_club(race_id) and (public.admin_member(member_id) or public.my_member(member_id)))
  with check (public.race_in_my_club(race_id) and (public.admin_member(member_id) or public.my_member(member_id)));

notify pgrst, 'reload schema';
select 'Aktualizácia 12 hotová' as stav;

-- Potom v Authentication -> Users -> Add user vytvorte 10 účtov (zaškrtnúť Auto Confirm):
-- spravca@prispevky.acstavbar.sk a 9 e-mailov skupín vyššie. Heslo = počiatočný kód (aspoň 6 číslic).
-- Účty sa samy prepoja so skupinami; ďalšie kódy mení správca v aplikácii (Nastavenia -> Kódy skupín).
