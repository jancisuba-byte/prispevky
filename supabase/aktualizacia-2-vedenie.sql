-- AKTUALIZÁCIA 2: premenovanie skupiny Vedenie na Vedenie/tréneri. Nič nemaže, kód skupiny sa nemení.
update public.groups set name = 'Vedenie/tréneri', trainer_name = 'Vedenie/tréneri'
where login_email = 'vedenie@prispevky.acstavbar.sk';
update public.profiles set name = 'Vedenie/tréneri' where email = 'vedenie@prispevky.acstavbar.sk';
select name from public.groups order by sort;
