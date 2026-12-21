-- AKTUALIZÁCIA 4: IBAN a názov účtu klubu, ktoré mení správca v appke (Nastavenia › Účet klubu). Nič nemaže.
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
create policy club_settings_admin on public.club_settings for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop trigger if exists audit_club_settings on public.club_settings;
create trigger audit_club_settings after update on public.club_settings for each row execute function public.audit();
notify pgrst, 'reload schema';
select iban, account_name from public.club_settings;
