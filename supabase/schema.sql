-- Databáza pre aplikáciu Členské príspevky – AC Stavbár Nitra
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

-- Potom v Authentication -> Users -> Add user vytvorte 10 účtov (zaškrtnúť Auto Confirm):
-- spravca@prispevky.acstavbar.sk a 9 e-mailov skupín vyššie. Heslo = počiatočný kód (aspoň 6 číslic).
-- Účty sa samy prepoja so skupinami; ďalšie kódy mení správca v aplikácii (Nastavenia -> Kódy skupín).
