// Ukážkový režim: vymyslené dáta uložené iba v tomto prehliadači (localStorage).
import { CONFIG } from './config.js';
const KEY = 'acsn-prispevky-demo-v10';
export const mode = 'demo';

const GROUPS = [
  ['Gabika', '4–6 r.', 40, 400], ['Sofia', '7–10 r.', 40, 400], ['Lucia', '11–12 r.', 40, 400],
  ['Maroš', '12+ r.', 40, 400], ['Silvia', '12+ r.', null, 300], ['Zuzana', '12+ r.', null, 300], ['Janko T.', '12+ r.', null, 300], ['Atléti', '', null, 300], ['Vedenie/tréneri', '', null, 300],
].map(([name, age_label, monthly_fee, annual_fee], i) => ({ id: i + 1, name, trainer_name: name, age_label, monthly_fee, annual_fee, sort: i + 1, is_staff: name === 'Vedenie/tréneri', club_id: 1 }));

function seed() {
  const y = new Date().getFullYear(), cm = new Date().getMonth() + 1;
  const kids = [
    ['Ema', 'Nováková', 1, 2019], ['Samuel', 'Kráľ', 1, 2020], ['Mia', 'Tóthová', 1, 2020],
    ['Lukáš', 'Novák', 2, 2016], ['Sára', 'Horváthová', 2, 2017], ['Viktória', 'Lukáčová', 2, 2016], ['Martin', 'Kováč', 2, 2017], ['Lea', 'Šimková', 2, 2018],
    ['Adam', 'Kováč', 3, 2014], ['Jakub', 'Tóth', 3, 2013], ['Zoja', 'Mináriková', 3, 2014],
    ['Nina', 'Vargová', 4, 2011], ['Hana', 'Hudáková', 4, 2010], ['Dávid', 'Minárik', 4, 2012],
    ['Tomáš', 'Varga', 5, 2009], ['Filip', 'Baláž', 5, 2008], ['Laura', 'Szabóová', 6, 2007], ['Matej', 'Molnár', 7, 2006], ['Peter', 'Kollár', 8, 2004], ['Tamara', 'Bieliková', 8, 2005], ['Ján', 'Hraško', 9, 1975],
  ];
  const parents = ['Jana', 'Peter', 'Eva', 'Martin', 'Zuzana', 'Marek'];
  const members = kids.map(([first_name, last_name, group_id, birth_year], i) => ({
    id: i + 1, first_name, last_name, birth_year, group_id,
    parent_name: `${parents[i % 6]} ${last_name}`, phone: `0905 ${String(100000 + i * 37421).slice(0, 3)} ${String(100 + i * 7).slice(0, 3)}`, email: '',
    joined_on: i === 1 ? `${y}-09-01` : `${y - 2}-09-01`, left_on: null, plan: i === 12 ? 'annual' : 'monthly', plans: {}, annual_amount: null, note: '',
  }));
  const marks = [], payments = []; let pid = 1;
  members.forEach((m, i) => {
    const g = GROUPS[m.group_id - 1];
    if (!g.monthly_fee || m.plan === 'annual') {
      if (i % 2 === 0) payments.push({ id: pid++, member_id: m.id, year: y, month: 0, amount: g.annual_fee, method: 'transfer', paid_on: `${y}-01-20` });
      return;
    }
    const from = m.joined_on.startsWith(String(y)) ? 9 : 1;
    for (let mo = from; mo <= cm; mo++) {
      if (mo >= cm - (i % 4 === 1 ? 2 : 0) && i % 3 === 0) continue; // ešte nezaplatené -> dlh
      const sick = (i * 7 + mo * 3) % 11 === 0;
      marks.push({ member_id: m.id, year: y, month: mo, sick }); // zaškrtnuté = zaplatené v hotovosti
      payments.push({ id: pid++, member_id: m.id, year: y, month: mo, amount: sick ? 30 : 40, method: 'cash', paid_on: `${y}-${String(mo).padStart(2, '0')}-15`, note: 'hotovosť – tréner' });
    }
  });
  const users = [
    { id: 'admin', name: 'Správca klubu', role: 'admin', groupIds: [], code: '000000', club_id: 1 },
    ...GROUPS.map((g) => ({ id: `g${g.id}`, name: g.name, role: 'trainer', groupIds: [g.id], code: '123456', club_id: 1 })),
  ];
  const clubs = [{ id: 1, name: CONFIG.CLUB_NAME, slug: 'ac-stavbar-nitra', iban: CONFIG.IBAN, account_name: CONFIG.CLUB_NAME, admin_email: 'admin' }];
  return { clubs, groups: GROUPS, members, marks, payments, users, audit: [], user: null, seq: 1000 };
}

let db; try { db = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { db = null; }
db = db || seed();
if (!db.races) { // preteky (pribudli neskôr) – ukážkový pretek
  const y = new Date().getFullYear();
  db.races = [{ id: 900, club_id: 1, name: 'Halové majstrovstvá kraja', race_date: `${y + 1}-02-14`, place: 'Nitra', year_from: 2011, year_to: 2014, note: '', created_by: 'admin' }];
  db.entries = [{ race_id: 900, member_id: 10, disciplines: '60 m, skok do diaľky' }];
}
const persist = () => { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch { /* bez úložiska ostane ukážka iba v pamäti */ } };
const log = (table_name, action, new_row) => { db.audit.unshift({ id: ++db.seq, at: new Date().toISOString(), user_id: db.user, table_name, action, new_row }); db.audit = db.audit.slice(0, 200); };
const me = () => db.users.find((u) => u.id === db.user);
const clubOfGroup = (gid) => db.groups.find((g) => g.id === gid)?.club_id;
const myMember = (mid) => { const u = me(); const m = db.members.find((x) => x.id === mid); return !!m && (u.role === 'admin' ? clubOfGroup(m.group_id) === u.club_id : u.groupIds.includes(m.group_id)); };
const myClub = () => db.clubs.find((c) => c.id === me().club_id);
const slugify = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'klub';

export async function clubs() { return structuredClone(db.clubs.filter((c) => c.active !== false).map(({ id, name, slug }) => ({ id, name, slug }))); }
export async function clubLogin(q) {
  const n = String(q).trim().toLowerCase();
  const c = db.clubs.find((x) => x.active !== false && (x.name.toLowerCase() === n || x.slug === n));
  return c && !c.admin_email.includes('@') ? c.admin_email : null;
}
/** Ukážka: potvrdenie e-mailu (v ostrej appke klikne správca na odkaz v e-maile). */
export async function demoConfirm(email) {
  const c = db.clubs.find((x) => x.admin_email === email); if (c) c.active = true; persist();
}
/** Ukážka: opätovné poslanie potvrdenia (nič neposiela). */
export async function resendConfirm(email) {
  if (!db.clubs.some((x) => x.admin_email === email && !x.active)) throw new Error('Pre tento e-mail nečaká žiadna registrácia.');
}
export async function loginOptions(club) {
  const cid = club ? club.id : 1;
  return [
    ...db.groups.filter((g) => g.club_id === cid).sort((a, b) => a.sort - b.sort).map((g) => ({ id: `g${g.id}`, label: g.name, sub: g.age_label })),
    { id: club ? await clubLogin(club.slug) : 'admin', label: 'Správca klubu', admin: true },
  ];
}
export async function registerClub(c) {
  if (!String(c.name || '').trim()) throw new Error('Zadajte názov klubu.');
  if (String(c.code).length < 6) throw new Error('Heslo musí mať aspoň 6 znakov.');
  if (db.users.some((u) => u.id === c.email)) throw new Error('Tento e-mail je už zaregistrovaný.');
  if (db.clubs.some((x) => x.name.toLowerCase() === c.name.trim().toLowerCase())) throw new Error('Klub s týmto názvom už existuje.');
  let slug = slugify(c.name), n = 1; const base = slug;
  while (db.clubs.some((x) => x.slug === slug)) slug = `${base}-${++n}`;
  const id = Math.max(...db.clubs.map((x) => x.id)) + 1;
  db.clubs.push({ id, name: c.name.trim(), slug, iban: '', account_name: c.name.trim(), admin_email: c.email, active: false });
  db.users.push({ id: c.email, name: 'Správca klubu', role: 'admin', groupIds: [], code: c.code, club_id: id });
  persist(); return { confirm: true };
}
export async function setAdminCode(code) {
  if (me().role !== 'admin') throw new Error('Iba správca.');
  if (String(code).length < 6) throw new Error('Heslo musí mať aspoň 6 znakov.');
  me().code = String(code); persist();
}
export async function session() { return db.user ? me() : null; }
export async function signIn(userId, code) {
  const u = db.users.find((x) => x.id === userId);
  if (!u || String(code) !== u.code) throw new Error('Nesprávny kód');
  if (db.clubs.find((c) => c.id === u.club_id)?.active === false) throw new Error('Email not confirmed');
  db.user = userId; persist();
}
export async function signOut() { db.user = null; persist(); }
export async function createGroup(g) {
  if (me().role !== 'admin') throw new Error('Skupinu môže pridať iba správca.');
  if (!g.name) throw new Error('Zadajte názov skupiny.');
  if (!/^[0-9]{6,}$/.test(g.code)) throw new Error('Kód musí mať aspoň 6 číslic.');
  const id = Math.max(...db.groups.map((x) => x.id)) + 1;
  db.groups.push({ id, name: g.name, trainer_name: g.name, age_label: g.age_label, monthly_fee: g.monthly_fee, annual_fee: g.annual_fee, sort: id, club_id: me().club_id });
  db.users.push({ id: `g${id}`, name: g.name, role: 'trainer', groupIds: [id], code: g.code, club_id: me().club_id });
  log('groups', 'INSERT', { name: g.name }); persist(); return id;
}
export async function setGroupCode(groupId, code) {
  if (me().role !== 'admin' || clubOfGroup(groupId) !== me().club_id) throw new Error('Iba správca.');
  if (!/^[0-9]{6,}$/.test(code)) throw new Error('Kód musí mať aspoň 6 číslic.');
  db.users.find((u) => u.id === `g${groupId}`).code = code; persist();
}
export function resetDemo() { db = seed(); persist(); }

export async function load(year) {
  const u = me();
  const groups = db.groups.filter((g) => g.club_id === u.club_id).sort((a, b) => a.sort - b.sort);
  const gids = new Set(groups.map((g) => g.id));
  const members = db.members.filter((m) => (u.role === 'admin' ? gids.has(m.group_id) : u.groupIds.includes(m.group_id)));
  const ids = new Set(members.map((m) => m.id));
  const club = myClub();
  return structuredClone({
    me: u, groups, members, club,
    settings: { iban: club.iban, account_name: club.account_name },
    private: u.role === 'admin' ? (db.private || {}) : {},
    marks: db.marks.filter((s) => s.year === year && ids.has(s.member_id)),
    payments: db.payments.filter((p) => p.year === year && ids.has(p.member_id)),
    races: db.races.filter((r) => r.club_id === u.club_id).sort((a, b) => String(a.race_date || '9').localeCompare(String(b.race_date || '9'))),
    entries: db.entries.filter((e) => db.races.some((r) => r.id === e.race_id && r.club_id === u.club_id)),
  });
}
export async function setMark(member_id, year, month, sick) {
  if (!myMember(member_id)) throw new Error('Nemáte právo.');
  const CASH = 'hotovosť – tréner';
  db.marks = db.marks.filter((s) => !(s.member_id === member_id && s.year === year && s.month === month));
  db.payments = db.payments.filter((p) => !(p.member_id === member_id && p.year === year && p.month === month && p.note === CASH));
  if (sick !== null) {
    db.marks.push({ member_id, year, month, sick });
    const m = db.members.find((x) => x.id === member_id), g = db.groups.find((x) => x.id === m.group_id);
    if (g.monthly_fee && (m.plans || {})[year] !== 'annual') {
      const fee = sick ? CONFIG.SICK_FEE : g.monthly_fee;
      const other = db.payments.filter((p) => p.member_id === member_id && p.year === year && p.month === month).reduce((a, p) => a + Number(p.amount), 0);
      if (other < fee) { const row = { id: ++db.seq, member_id, year, month, amount: fee - other, method: 'cash', paid_on: new Date().toISOString().slice(0, 10), note: CASH, recorded_by: db.user }; db.payments.push(row); log('payments', 'INSERT', row); }
    }
  }
  log('month_marks', sick === null ? 'DELETE' : 'INSERT', { member_id, year, month, sick }); persist();
}
export async function setAnnualPaid(member_id, year, paid) {
  if (!myMember(member_id)) throw new Error('Nemáte právo.');
  const m = db.members.find((x) => x.id === member_id), g = db.groups.find((x) => x.id === m.group_id);
  db.payments = db.payments.filter((p) => !(p.member_id === member_id && p.year === year && p.month === 0));
  if (paid) {
    m.plans = { ...(m.plans || {}), [year]: 'annual' };
    const row = { id: ++db.seq, member_id, year, month: 0, amount: m.annual_amount ?? g.annual_fee, method: me().role === 'admin' ? 'transfer' : 'cash', paid_on: new Date().toISOString().slice(0, 10), recorded_by: db.user };
    db.payments.push(row); log('payments', 'INSERT', row);
  } else {
    if (g.monthly_fee) m.plans = { ...(m.plans || {}), [year]: 'monthly' };
    log('payments', 'DELETE', { member_id, year, month: 0, amount: m.annual_amount ?? g.annual_fee });
  }
  persist();
}
export async function saveSettings(st) {
  if (me().role !== 'admin') throw new Error('Iba správca.');
  const c = myClub(); Object.assign(c, { name: st.name || c.name, iban: st.iban, account_name: st.account_name }); log('clubs', 'UPDATE', c); persist();
}
export async function addPayments(rows) {
  if (me().role !== 'admin') throw new Error('Úhrady zapisuje iba správca.');
  for (const r of rows) { const row = { ...r, id: ++db.seq, recorded_by: db.user }; db.payments.push(row); log('payments', 'INSERT', row); }
  persist();
}
export async function deletePayment(id) {
  if (me().role !== 'admin') throw new Error('Mazať úhrady môže iba správca.');
  log('payments', 'DELETE', db.payments.find((p) => p.id === id));
  db.payments = db.payments.filter((p) => p.id !== id); persist();
}
function save(table, row) {
  if (me().role !== 'admin') throw new Error('Iba správca.');
  const list = db[table];
  if (row.id) { const i = list.findIndex((x) => x.id === row.id); list[i] = { ...list[i], ...row }; log(table, 'UPDATE', list[i]); persist(); return list[i]; }
  const n = { ...row, id: ++db.seq }; list.push(n); log(table, 'INSERT', n); persist(); return n;
}
export async function saveMember(m) {
  const u = me();
  for (const k of ['annual_amount', 'birth_year', 'birth_date', 'joined_on', 'left_on']) if (m[k] === '') throw new Error(`invalid input syntax: ${k} ""`); // ako Postgres: číslo a dátum nesmú byť prázdny text
  if (u.role !== 'admin') {
    if (!u.groupIds.includes(m.group_id)) throw new Error('Tréner môže pridať a upraviť atléta iba vo svojej skupine.');
    if (m.id) {
      const old = db.members.find((x) => x.id === m.id);
      if (!old || !u.groupIds.includes(old.group_id)) throw new Error('Tréner upravuje iba atlétov svojej skupiny.');
      const i = db.members.indexOf(old);
      db.members[i] = { ...old, ...m, left_on: old.left_on, annual_amount: old.annual_amount }; // ukončenie a sumu mení iba správca
      log('members', 'UPDATE', db.members[i]); persist(); return db.members[i];
    }
    const n = { ...m, id: ++db.seq }; db.members.push(n); log('members', 'INSERT', n); persist(); return n;
  }
  return save('members', m);
}
export async function addMembers(rows) {
  const u = me();
  if (u.role !== 'admin' && rows.some((r) => !u.groupIds.includes(r.group_id))) throw new Error('Tréner môže pridať atlétov iba do svojej skupiny.');
  db.private = db.private || {};
  for (const { birth_number, ...r } of rows) {
    const n = { plans: {}, plan: 'monthly', left_on: null, annual_amount: null, note: '', ...r, id: ++db.seq }; db.members.push(n); log('members', 'INSERT', n);
    if (birth_number) db.private[n.id] = birth_number;
  }
  persist();
}
export async function setBirthNumber(member_id, birth_number, isNew) {
  if (!myMember(member_id)) throw new Error('Nemáte právo.');
  db.private = db.private || {};
  if (birth_number) db.private[member_id] = birth_number; else if (!isNew && me().role === 'admin') delete db.private[member_id];
  persist();
}
export const saveGroup = async (g) => save('groups', g);

// ---------- preteky ----------
export async function saveRace(r) {
  const u = me(), mine = (x) => u.role === 'admin' || x.created_by === u.id;
  if (r.id) {
    const i = db.races.findIndex((x) => x.id === r.id && x.club_id === u.club_id); if (i < 0) throw new Error('Nenašiel sa.');
    if (!mine(db.races[i])) throw new Error('Pretek mení správca alebo ten, kto ho založil.');
    db.races[i] = { ...db.races[i], ...r }; persist(); return db.races[i];
  }
  const n = { ...r, id: ++db.seq, club_id: u.club_id, created_by: u.id }; db.races.push(n); persist(); return n;
}
export async function deleteRace(id) {
  const u = me(), r = db.races.find((x) => x.id === id && x.club_id === u.club_id);
  if (!r || !(u.role === 'admin' || r.created_by === u.id)) throw new Error('Pretek zmaže správca alebo ten, kto ho založil.');
  db.races = db.races.filter((r) => !(r.id === id && r.club_id === me().club_id)); db.entries = db.entries.filter((e) => e.race_id !== id); persist();
}
export async function addEntries(race_id, member_ids) {
  const r = db.races.find((x) => x.id === race_id && x.club_id === me().club_id); if (!r) throw new Error('Pretek sa nenašiel.');
  for (const mid of member_ids) {
    if (!myMember(mid)) throw new Error('Nemáte právo.');
    const m = db.members.find((x) => x.id === mid), y = Number(m.birth_year || String(m.birth_date || '').slice(0, 4)) || null;
    if (r.year_from || r.year_to) {
      if (!y) throw new Error('Atlét nemá zadaný rok narodenia.');
      if ((r.year_from && y < r.year_from) || (r.year_to && y > r.year_to)) throw new Error(`Pretek je iba pre ročníky ${r.year_from || '…'} – ${r.year_to || '…'}.`);
    }
  }
  for (const mid of member_ids) if (!db.entries.some((e) => e.race_id === race_id && e.member_id === mid)) db.entries.push({ race_id, member_id: mid });
  persist();
}
export async function setDisciplines(race_id, member_id, disciplines) {
  if (!myMember(member_id)) throw new Error('Nemáte právo.');
  const e = db.entries.find((x) => x.race_id === race_id && x.member_id === member_id); if (e) e.disciplines = disciplines; persist();
}
export async function removeEntry(race_id, member_id) {
  if (!myMember(member_id)) throw new Error('Nemáte právo.');
  db.entries = db.entries.filter((e) => !(e.race_id === race_id && e.member_id === member_id)); persist();
}
export async function auditLog() { return structuredClone(db.audit.slice(0, 100)); }
