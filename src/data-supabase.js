// Dátová vrstva nad Supabase (Postgres v EÚ). Práva stráži databáza (RLS).
import { createClient } from '@supabase/supabase-js';
import { CONFIG } from './config.js';

const sb = createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY);
const ok = ({ data, error }) => {
  if (error) throw new Error(/birth_date|address_|member_private/.test(error.message) ? 'V databáze chýba aktualizácia 6 (údaje atléta). Spustite ju v Supabase SQL Editore.' : error.message);
  return data;
};

export const mode = 'supabase';

export async function session() {
  const { data } = await sb.auth.getSession();
  return data.session ? data.session.user : null;
}
/** Zoznam klubov na úvodnej obrazovke. null = databáza ešte nemá kluby (aktualizácia 7), appka beží ako jeden klub. */
export async function clubs() {
  const r = await sb.from('clubs').select('id,name,slug').order('name');
  return r.error ? null : r.data;
}
/** Zoznam na prihlasovacej obrazovke: skupiny klubu (každá má vlastný účet) + správca. */
export async function loginOptions(club) {
  let q = sb.from('groups').select('name,age_label,login_email').order('sort');
  if (club) q = q.eq('club_id', club.id);
  const groups = ok(await q);
  return [
    ...groups.filter((g) => g.login_email).map((g) => ({ id: g.login_email, label: g.name, sub: g.age_label })),
    { id: club ? await clubLogin(club.slug).catch(() => CONFIG.ADMIN_EMAIL) : CONFIG.ADMIN_EMAIL, label: 'Správca klubu', admin: true },
  ];
}
/** Prihlasovací účet správcu podľa názvu klubu; null = správca sa prihlasuje svojím e-mailom. */
export async function clubLogin(nameOrSlug) {
  const r = await sb.rpc('club_login', { p_club: nameOrSlug });
  if (r.error) throw new Error('V databáze chýba aktualizácia 8. Zatiaľ sa prihláste e-mailom správcu (spravca@prispevky.acstavbar.sk).');
  return r.data || null;
}
/** Registrácia nového klubu; vráti jeho skratku (slug). */
export async function registerClub(c) {
  const free = await sb.rpc('club_name_free', { p_name: c.name });
  if (free.error) throw new Error('V databáze chýba aktualizácia 8 (registrácia cez e-mail).');
  if (!free.data) throw new Error('Klub s týmto názvom už existuje.');
  const r = await sb.auth.signUp({ email: c.email, password: c.code, options: { data: { club_name: c.name }, emailRedirectTo: location.origin + location.pathname } });
  if (r.error) throw new Error(/already|registered/i.test(r.error.message) ? 'Tento e-mail je už zaregistrovaný.' : /rate limit/i.test(r.error.message) ? 'Príliš veľa e-mailov naraz. Skúste to o hodinu.' : r.error.message);
  if (r.data.session) await sb.auth.signOut(); // potvrdenie e-mailu je vypnuté – aj tak chceme, aby sa prihlásil
  return { confirm: true };
}
export async function resendConfirm(email) {
  const r = await sb.auth.resend({ type: 'signup', email, options: { emailRedirectTo: location.origin + location.pathname } });
  if (r.error) throw new Error(/rate|seconds/i.test(r.error.message) ? 'Počkajte chvíľu a skúste znova.' : r.error.message);
}
export async function setAdminCode(code) { ok(await sb.rpc('set_admin_code', { code: String(code) })); }
export async function signIn(email, code) {
  ok(await sb.auth.signInWithPassword({ email, password: String(code) }));
}
export async function signOut() { await sb.auth.signOut(); }
export async function createGroup(g) {
  return ok(await sb.rpc('create_group', { p_name: g.name, p_age: g.age_label, p_monthly: g.monthly_fee, p_annual: g.annual_fee, p_code: g.code }));
}
export async function setGroupCode(group_id, code) {
  ok(await sb.rpc('set_group_code', { gid: group_id, code: String(code) }));
}

export async function load(year) {
  const user = await session();
  const [profile, tg, groups, members, marks, payments] = await Promise.all([
    sb.from('profiles').select('*').eq('id', user.id).single().then(ok),
    sb.from('trainer_groups').select('group_id').eq('user_id', user.id).then(ok),
    sb.from('groups').select('*').order('sort').then(ok),
    sb.from('members').select('*').order('last_name').then(ok),
    sb.from('month_marks').select('member_id,year,month,sick').eq('year', year).then(ok),
    sb.from('payments').select('*').eq('year', year).then(ok),
  ]);
  // klub a jeho účet; bez aktualizácie 7 sa berie spoločný účet (aktualizácia 4) alebo config.js
  const cl = await sb.from('clubs').select('*').eq('id', profile.club_id ?? -1).maybeSingle();
  let club = cl.data, settings;
  if (club) settings = { iban: club.iban, account_name: club.account_name };
  else {
    const st = await sb.from('club_settings').select('iban,account_name').eq('id', 1).maybeSingle();
    settings = st.data || { iban: CONFIG.IBAN, account_name: CONFIG.CLUB_NAME, missing: true };
  }
  // rodné čísla – databáza ich vráti iba správcovi
  isAdminNow = profile.role === 'admin';
  const pr = profile.role === 'admin' ? await sb.from('member_private').select('member_id,birth_number') : { data: [] };
  const privateData = Object.fromEntries((pr.data || []).map((x) => [x.member_id, x.birth_number]));
  // preteky (aktualizácia 11); bez nej races = null
  const [rc, re] = await Promise.all([
    sb.from('races').select('*').order('race_date', { ascending: true, nullsFirst: false }),
    sb.from('race_entries').select('*'),
  ]);
  return {
    me: { ...profile, groupIds: tg.map((t) => t.group_id) },
    groups, members, marks, payments, settings, private: privateData, club,
    races: rc.error ? null : rc.data, entries: re.error ? [] : re.data,
  };
}

/** Tréner zaškrtne mesiac = zaplatené v hotovosti. sick: true = chýbal (30 €), false = chodil (plná suma), null = zrušiť. */
export async function setMark(member_id, year, month, sick) {
  const r = await sb.rpc('set_month_paid', { mid: member_id, yr: year, mon: month, sick });
  if (r.error) throw new Error(/set_month_paid/.test(r.error.message) ? 'V databáze chýba aktualizácia 5. Spustite ju v Supabase SQL Editore.' : r.error.message);
}
export async function setAnnualPaid(member_id, year, paid) {
  ok(await sb.rpc('set_annual_paid', { mid: member_id, yr: year, paid }));
}
export async function saveSettings(s) {
  if (s.club) return ok(await sb.rpc('save_club', { p_name: s.name, p_iban: s.iban, p_account: s.account_name }));
  const r = await sb.from('club_settings').update({ iban: s.iban, account_name: s.account_name, updated_at: new Date().toISOString() }).eq('id', 1).select();
  if (r.error) throw new Error(/club_settings/.test(r.error.message) ? 'V databáze chýba aktualizácia 4 (účet klubu). Spustite ju v Supabase SQL Editore.' : r.error.message);
  if (!r.data?.length) throw new Error('Uložiť môže iba správca (alebo chýba aktualizácia 4 v databáze).');
}
export async function addPayments(rows) { ok(await sb.from('payments').insert(rows)); }
export async function deletePayment(id) { ok(await sb.from('payments').delete().eq('id', id)); }

const strip = (o) => { const c = { ...o }; delete c.id; return c; };
async function save(table, row) {
  if (row.id) return ok(await sb.from(table).update(strip(row)).eq('id', row.id).select().single());
  return ok(await sb.from(table).insert(strip(row)).select().single());
}
let isAdminNow = false;
export async function saveMember(m) {
  try { return await save('members', m); }
  catch (e) {
    if (m.id && !isAdminNow && /0 rows|no\) rows|multiple|coerce/i.test(e.message)) throw new Error('V databáze chýba aktualizácia 10 (tréner upravuje atlétov). Spustite ju v SQL Editore.');
    throw e;
  }
}
export async function addMembers(rows) {
  const clean = rows.map(({ birth_number, ...r }) => r);
  const ins = ok(await sb.from('members').insert(clean).select('id'));
  const priv = ins.map((x, i) => ({ member_id: x.id, birth_number: rows[i].birth_number })).filter((x) => x.birth_number);
  if (priv.length) ok(await sb.from('member_private').insert(priv));
}
/** Rodné číslo: pri novom dieťati ho smie zadať aj tréner, meniť a čítať iba správca. */
export async function setBirthNumber(member_id, birth_number, isNew) {
  if (!birth_number) { if (!isNew) ok(await sb.from('member_private').delete().eq('member_id', member_id)); return; }
  if (isNew) ok(await sb.from('member_private').insert({ member_id, birth_number }));
  else if (!isAdminNow) {
    const r = await sb.rpc('trainer_set_birth_number', { mid: member_id, bn: birth_number });
    if (r.error) throw new Error(/function|schema cache/i.test(r.error.message) ? 'V databáze chýba aktualizácia 10 (tréner dopĺňa údaje).' : r.error.message);
  } else ok(await sb.from('member_private').upsert({ member_id, birth_number, updated_at: new Date().toISOString() }));
}
export const saveGroup = (g) => save('groups', g);

// ---------- preteky ----------
const raceErr = (e) => new Error(/races|race_entries|schema cache/i.test(e.message) ? 'V databáze chýba aktualizácia 11 (preteky).' : e.message);
export async function saveRace(r) { try { return await save('races', r); } catch (e) { throw raceErr(e); } }
export async function deleteRace(id) { ok(await sb.from('races').delete().eq('id', id)); }
export async function addEntries(race_id, member_ids) {
  const r = await sb.from('race_entries').insert(member_ids.map((member_id) => ({ race_id, member_id })));
  if (r.error) throw raceErr(r.error);
}
export async function setDisciplines(race_id, member_id, disciplines) {
  const r = await sb.from('race_entries').update({ disciplines }).eq('race_id', race_id).eq('member_id', member_id).select('race_id');
  if (r.error) throw new Error(/disciplines/i.test(r.error.message) ? 'V databáze chýba aktualizácia 12 (disciplíny).' : r.error.message);
  if (!r.data?.length) throw new Error('Disciplíny sa neuložili (chýba aktualizácia 12 alebo nemáte právo).');
}
export async function removeEntry(race_id, member_id) { ok(await sb.from('race_entries').delete().eq('race_id', race_id).eq('member_id', member_id)); }

export async function auditLog() {
  return ok(await sb.from('audit_log').select('*').order('at', { ascending: false }).limit(100));
}
