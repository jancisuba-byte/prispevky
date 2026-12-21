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
