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
/** Zoznam na prihlasovacej obrazovke: skupiny (každá má vlastný účet) + správca. */
export async function loginOptions() {
  const groups = ok(await sb.from('groups').select('name,age_label,login_email').order('sort'));
  return [
    ...groups.filter((g) => g.login_email).map((g) => ({ id: g.login_email, label: g.name, sub: g.age_label })),
    { id: CONFIG.ADMIN_EMAIL, label: 'Správca klubu', admin: true },
  ];
}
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
  // účet klubu; kým nie je spustená aktualizácia 4, platí IBAN z config.js
  const st = await sb.from('club_settings').select('iban,account_name').eq('id', 1).maybeSingle();
  const settings = st.data || { iban: CONFIG.IBAN, account_name: CONFIG.CLUB_NAME, missing: true };
  // rodné čísla – databáza ich vráti iba správcovi
  const pr = profile.role === 'admin' ? await sb.from('member_private').select('member_id,birth_number') : { data: [] };
  const privateData = Object.fromEntries((pr.data || []).map((x) => [x.member_id, x.birth_number]));
  return {
    me: { ...profile, groupIds: tg.map((t) => t.group_id) },
    groups, members, marks, payments, settings, private: privateData,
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
export const saveMember = (m) => save('members', m);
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
  else ok(await sb.from('member_private').upsert({ member_id, birth_number, updated_at: new Date().toISOString() }));
}
export const saveGroup = (g) => save('groups', g);

export async function auditLog() {
  return ok(await sb.from('audit_log').select('*').order('at', { ascending: false }).limit(100));
}
