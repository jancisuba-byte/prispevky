-- AKTUALIZÁCIA 3: odlíšenie skupiny Vedenie/tréneri od atlétov. Nič nemaže.
alter table public.groups add column if not exists is_staff boolean not null default false;
update public.groups set is_staff = true where login_email = 'vedenie@prispevky.acstavbar.sk';
notify pgrst, 'reload schema';
select name, is_staff from public.groups order by sort;
