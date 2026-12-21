-- AKTUALIZÁCIA 1: správca môže v appke pridať novú skupinu.
-- Supabase -> SQL Editor -> New query -> vložiť celé -> Run. Nič nemaže, údaje zostanú.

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

notify pgrst, 'reload schema';
