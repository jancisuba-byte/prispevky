-- AKTUALIZÁCIA 8: registrácia klubu cez e-mail s potvrdením. Nič nemaže.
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

notify pgrst, 'reload schema';
select 'aktualizácia 8 hotová' as stav;
