-- ZALOŽENIE 10 PRIHLÁSENÍ NARAZ (Supabase -> SQL Editor -> New query -> vložiť -> Run)
-- 1) Nižšie prepíšte každé 000000 na kód danej skupiny (aspoň 6 číslic, pre každú iný).
-- 2) Spustite. Účty sa samy prepoja so skupinami, správca dostane rolu správcu.
-- Účet, ktorý už existuje, sa preskočí (kód sa mu nezmení). Kódy neskôr mení správca v appke.
do $$
declare
  ucty text[][] := array[
    ['spravca@prispevky.acstavbar.sk', '000000'],   -- správca klubu
    ['gabika@prispevky.acstavbar.sk',  '000000'],
    ['sofia@prispevky.acstavbar.sk',   '000000'],
    ['lucia@prispevky.acstavbar.sk',   '000000'],
    ['maros@prispevky.acstavbar.sk',   '000000'],
    ['silvia@prispevky.acstavbar.sk',  '000000'],
    ['zuzana@prispevky.acstavbar.sk',  '000000'],
    ['janko@prispevky.acstavbar.sk',   '000000'],
    ['atleti@prispevky.acstavbar.sk',  '000000'],
    ['vedenie@prispevky.acstavbar.sk', '000000']
  ];
  i int;
  mail text;
  kod text;
  uid uuid;
begin
  for i in 1 .. array_length(ucty, 1) loop
    mail := ucty[i][1];
    kod := ucty[i][2];
    if kod !~ '^[0-9]{6,}$' then
      raise exception 'Kód pre % musí mať aspoň 6 číslic.', mail;
    end if;
    if kod = '000000' then
      raise exception 'Prepíšte kód 000000 pri % na vlastný kód.', mail;
    end if;
    if exists (select 1 from auth.users where email = mail) then
      raise notice 'Účet % už existuje, preskakujem.', mail;
      continue;
    end if;
    uid := gen_random_uuid();
    insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change, email_change_token_new)
    values ('00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', mail,
      extensions.crypt(kod, extensions.gen_salt('bf')), now(),
      '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '');
    insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    values (gen_random_uuid(), uid, uid::text,
      jsonb_build_object('sub', uid::text, 'email', mail, 'email_verified', true), 'email', now(), now(), now());
  end loop;
end $$;

-- Kontrola: malo by vypísať 10 riadkov (správca s rolou admin a 9 skupín).
select p.email, p.role, g.name as skupina
from public.profiles p
left join public.trainer_groups t on t.user_id = p.id
left join public.groups g on g.id = t.group_id
order by p.role, g.sort;
