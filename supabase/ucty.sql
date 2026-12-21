-- ZALOŽENIE 10 PRIHLÁSENÍ S NÁHODNÝMI KÓDMI (Supabase -> SQL Editor -> New query -> vložiť -> Run)
-- Skript každej skupine a správcovi vymyslí iný 6-miestny kód a na konci ich vypíše v Results.
-- Kódy si hneď zapíšte. Ak účet už existuje, dostane nový kód (starý prestane platiť).
-- Neskôr mení kódy správca v appke (Nastavenia -> Kódy skupín).
create temp table if not exists nove_kody (poradie int, skupina text, kod text);
truncate nove_kody;

do $$
declare
  ucty text[][] := array[
    ['Správca klubu', 'spravca@prispevky.acstavbar.sk'],
    ['Gabika',        'gabika@prispevky.acstavbar.sk'],
    ['Sofia',         'sofia@prispevky.acstavbar.sk'],
    ['Lucia',         'lucia@prispevky.acstavbar.sk'],
    ['Maroš',         'maros@prispevky.acstavbar.sk'],
    ['Silvia',        'silvia@prispevky.acstavbar.sk'],
    ['Zuzana',        'zuzana@prispevky.acstavbar.sk'],
    ['Janko T.',      'janko@prispevky.acstavbar.sk'],
    ['Atléti',        'atleti@prispevky.acstavbar.sk'],
    ['Vedenie/tréneri', 'vedenie@prispevky.acstavbar.sk']
  ];
  i int;
  mail text;
  novy text;
  uid uuid;
begin
  for i in 1 .. array_length(ucty, 1) loop
    mail := ucty[i][2];
    loop -- náhodný 6-miestny kód, každý iný
      novy := lpad((floor(random() * 900000) + 100000)::int::text, 6, '0');
      exit when not exists (select 1 from nove_kody where nove_kody.kod = novy);
    end loop;
    insert into nove_kody values (i, ucty[i][1], novy);

    select id into uid from auth.users where email = mail;
    if uid is not null then
      update auth.users set encrypted_password = extensions.crypt(novy, extensions.gen_salt('bf')),
        email_confirmed_at = coalesce(email_confirmed_at, now()), updated_at = now()
      where id = uid;
      continue;
    end if;

    uid := gen_random_uuid();
    insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change, email_change_token_new)
    values ('00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', mail,
      extensions.crypt(novy, extensions.gen_salt('bf')), now(),
      '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '');
    insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    values (gen_random_uuid(), uid, uid::text,
      jsonb_build_object('sub', uid::text, 'email', mail, 'email_verified', true), 'email', now(), now(), now());
  end loop;
end $$;

-- VÝSLEDOK: skupina a jej prihlasovací kód. Zapíšte si ho a dajte každému trénerovi iba jeho kód.
select skupina, kod as prihlasovaci_kod from nove_kody order by poradie;
