// Clubo – členské príspevky pre športové kluby. Jednoduchá PWA bez frameworku.
import { CONFIG } from './config.js';
import { MONTHS, ANNUAL, chargesFor, sumDebt, planFor, canMonthly, canAnnual, joinedMidYear, eur } from './fees.js';
import { readText, parseStatement, matchMembers, allocate, norm } from './statement.js';
import { readTable, parseRoster, checkBirthNumber } from './roster.js';
import { makeXlsx } from './xlsx.js';
import sportovci from '../public/sportovci.svg'; // pozadie úvodnej stránky (vlastné siluety)

let api; // dátová vrstva (demo alebo supabase)
const S = { loginClub: null, data: null, year: new Date().getFullYear(), groupId: null, q: '', scroll: null, route: 'skupiny' };
const $ = (sel, el = document) => el.querySelector(sel);
const app = () => $('#app');
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const fmtDate = (d) => (d ? d.split('-').reverse().join('.') : '');
const isAdmin = () => S.data?.me?.role === 'admin';

// ---------- odvodené údaje ----------
const groupOf = (m) => S.data.groups.find((g) => g.id === m.group_id);
const memberName = (m) => `${m.first_name} ${m.last_name}`;
const byear = (m) => m.birth_year || (m.birth_date ? String(m.birth_date).slice(0, 4) : '');
const yearTag = (m) => (byear(m) ? ` <span class="yr">${esc(byear(m))}</span>` : ''); // rok narodenia pri mene
const club = () => S.data?.settings || { iban: CONFIG.IBAN, account_name: CONFIG.CLUB_NAME };
const clubName = () => S.data?.club?.name || CONFIG.CLUB_NAME;
const fmtIban = (v) => String(v || '').replace(/\s/g, '').replace(/(.{4})/g, '$1 ').trim();
const payNote = (m) => `${memberName(m)}${m.birth_year ? ' ' + m.birth_year : ''}`; // čo píšu rodičia do poznámky k platbe
const marksOf = (mid) => new Map(S.data.marks.filter((s) => s.member_id === mid).map((s) => [s.month, s.sick]));
const paysOf = (mid) => S.data.payments.filter((p) => p.member_id === mid);
const chargesOf = (m) => chargesFor(m, groupOf(m), S.year, marksOf(m.id), paysOf(m.id));
const isStaff = (g) => !!g?.is_staff; // skupina Vedenie/tréneri
const myGroups = () => S.data.groups.filter((g) => isAdmin() || S.data.me.groupIds.includes(g.id));
const activeMembers = () => S.data.members.filter((m) => chargesOf(m).length);

function toast(msg, bad = false) {
  const t = document.createElement('div');
  t.className = 'toast' + (bad ? ' bad' : '');
  t.textContent = msg;
  document.body.append(t);
  setTimeout(() => t.remove(), bad ? 5000 : 2500);
}
async function act(fn, okMsg) {
  try { await fn(); if (okMsg) toast(okMsg); await reload(); } catch (e) { toast(e.message || String(e), true); }
}
async function reload() { if (!(await api.session())) return; const d = await api.load(S.year); if (!(await api.session())) return; S.data = d; render(); }

// ---------- navigácia ----------
// Nepoužívame location.hash: v niektorých zobrazeniach (napr. náhľad v Claude) odkazy s # nefungujú.
function go(route) { S.route = route; window.scrollTo?.(0, 0); render(); }
document.addEventListener('click', (e) => {
  const a = e.target.closest?.('a[href^="#/"]');
  if (!a) return;
  e.preventDefault();
  go(a.getAttribute('href').slice(2));
});

// ---------- rámec ----------
function shell(title, body, { back } = {}) {
  const adminTabs = [['skupiny', 'Skupiny'], ['prehlad', 'Prehľad'], ['clenovia', 'Atléti'], ['vedenie', 'Vedenie/Tréneri'], ['preteky', 'Preteky'], ['nastavenia', 'Nastavenia']];
  const trainerTabs = [['skupiny', 'Moja skupina'], ['preteky', 'Preteky']];
  const top = S.route.split('/')[0];
  app().innerHTML = `
    <header class="top">
      ${back ? `<a class="back" href="#/${back}" aria-label="Späť">‹</a>` : ''}
      <div class="brand"><b>${esc(clubName())}</b><h1>${esc(title)}</h1></div>
      <select id="year" aria-label="Rok">${[S.year - 1, S.year, S.year + 1].map((y) => `<option ${y === S.year ? 'selected' : ''}>${y}</option>`).join('')}</select>
      <button class="logout" id="out">Odhlásiť</button>
    </header>
    <nav class="atabs">${(isAdmin() ? adminTabs : trainerTabs).map(([r, l]) => `<a href="#/${r}" class="${top === r || (r === 'preteky' && top.startsWith('pretek')) ? 'on' : ''}">${l}</a>`).join('')}</nav>
    ${api.mode === 'demo' ? '<div class="demo">Ukážkový režim – vymyslené dáta, uložené iba v tomto prehliadači.</div>' : ''}
    <main>${body}</main>`;
  $('#year').onchange = async (e) => { S.year = Number(e.target.value); S.scroll = null; await reload(); };
  $('#out').onclick = async () => { if (S.data?.club) S.loginClub = S.data.club.slug; await api.signOut(); S.data = null; S.groupId = null; S.scroll = null; S.route = 'skupiny'; viewLogin(); };
}

function sheet(html, onMount) {
  const d = document.createElement('div');
  d.className = 'sheet-bg';
  d.innerHTML = `<div class="sheet" role="dialog">${html}</div>`;
  d.onclick = (e) => { if (e.target === d || e.target.closest('[data-close]')) d.remove(); };
  document.body.append(d);
  onMount?.(d, () => d.remove());
}

function chipClass(c) {
  if (c.paid) return 'paid';
  if (c.paidAmount > 0) return 'part';
  if (c.due) return 'owe';
  return 'future';
}
// ako bolo zaplatené: hotovosť (tréner) / účet (správca, výpis)
const howPaid = (m, month) => {
  const ms = new Set(paysOf(m.id).filter((p) => p.month === month).map((p) => p.method));
  return [ms.has('cash') && 'hotovosť', ms.has('transfer') && 'účet'].filter(Boolean).join(' + ');
};
const payState = (c, m) => (c.paid ? `✓ ${howPaid(m, c.month) || 'zaplatené'}` : c.paidAmount ? `zapl. ${eur(c.paidAmount)} ${howPaid(m, c.month)}` : c.due ? 'nezaplatené' : '');

// ---------- Skupina: tabuľka deti × mesiace ----------
function viewGroups() {
  const groups = myGroups();
  if (!groups.length) return shell('Skupiny', '<p class="empty">Zatiaľ nemáte pridelenú žiadnu skupinu. Požiadajte správcu klubu.</p>');
  if (!groups.some((g) => g.id === S.groupId)) S.groupId = groups[0].id;
  const g = groups.find((x) => x.id === S.groupId);
  const members = activeMembers().filter((m) => m.group_id === g.id).sort((a, b) => a.last_name.localeCompare(b.last_name, 'sk') || a.first_name.localeCompare(b.first_name, 'sk'));
  const gs = groups.length > 1 ? `<div class="seg">${groups.map((x) => `<button data-group="${x.id}" class="${x.id === g.id ? 'on' : ''}">${esc(x.name)}</button>`).join('')}</div>` : '';
  const fee = canMonthly(g) ? `${eur(g.monthly_fee)}/mes. alebo ${eur(g.annual_fee)}/rok` : `iba ročne ${eur(g.annual_fee)}`;
  const head = `${gs}<div class="ghead"><div><b>${esc(g.name)}</b> · ${esc(g.age_label || '')}</div><div class="muted">${fee} · ${members.length} ${isStaff(g) ? 'členov' : 'atlétov'}</div></div>`;

  const addBtn = `<div class="btns"><a class="btn primary" href="#/clen-edit/${isStaff(g) ? 'new-staff' : 'new'}">${isStaff(g) ? '+ Pridať trénera / člena vedenia' : '+ Pridať atléta'}</a><a class="btn" href="#/import/${g.id}">${isStaff(g) ? '📄 Nahrať vedúcich / trénerov z Excelu' : '📄 Nahrať atlétov z Excelu'}</a></div>`;
  const yearBox = (m) => {
    const c = chargesOf(m);
    const on = planFor(m, g, S.year) === 'annual' && c[0]?.paid;
    return `<label class="yr ${on ? 'on' : ''}" title="Zaplatené na celý rok ${S.year}"><input type="checkbox" data-yr="${m.id}" ${on ? 'checked' : ''}> celý rok</label>`;
  };
  const nameCell = (m) => { const d = sumDebt(chargesOf(m)); return `<th class="nm" scope="row"><a href="#/clen/${m.id}">${esc(m.first_name)}<br>${esc(m.last_name)}</a>${byear(m) ? `<small class="yr">nar. ${esc(byear(m))}</small>` : ''}${d ? `<small class="owe">dlh ${eur(d)}</small>` : ''}${yearBox(m)}</th>`; };
  const bindYear = () => app().querySelectorAll('[data-yr]').forEach((b) => (b.onchange = () => act(() => api.setAnnualPaid(Number(b.dataset.yr), S.year, b.checked), b.checked ? 'Zaplatené na celý rok' : 'Ročná platba zrušená')));

  if (!canMonthly(g)) {
    shell('Skupiny', `${head}
      <table class="tbl"><tr><th>Meno</th><th>Zaplatené</th><th>Ročne ${S.year}</th></tr>
      ${members.map((m) => { const c = chargesOf(m)[0]; return `<tr><td><a href="#/clen/${m.id}">${esc(memberName(m))}</a>${yearTag(m)}</td><td>${yearBox(m)}</td><td class="st ${chipClass(c)}">${eur(c.amount)} – ${c.paid ? `zaplatené (${howPaid(m, c.month)})` : c.paidAmount ? `zaplatené ${eur(c.paidAmount)} (${howPaid(m, c.month)})` : 'nezaplatené'}</td></tr>`; }).join('') || `<tr><td colspan="3">V skupine zatiaľ nikto nie je.</td></tr>`}
      </table>
      ${addBtn}`);
    bindGroupTabs(); bindYear();
    return;
  }

  const cy = new Date().getFullYear(), cm = new Date().getMonth() + 1;
  const curMonth = S.year === cy ? cm : S.year < cy ? 12 : 1;
  const ths = MONTHS.map((n, i) => `<th class="mo ${i + 1 === curMonth && S.year === cy ? 'now' : ''}" data-col="${i + 1}">${n}</th>`).join('');
  const rows = members.map((m) => {
    const ch = chargesOf(m);
    if (planFor(m, g, S.year) === 'annual') {
      const c = ch[0];
      return `<tr>${nameCell(m)}<td colspan="12" class="annual ${chipClass(c)}"><span>${c.paid ? '✓ ' : ''}platí ročne ${eur(c.amount)} – ${c.paid ? `zaplatené (${howPaid(m, c.month)})` : c.paidAmount ? `zaplatené ${eur(c.paidAmount)} (${howPaid(m, c.month)})` : 'nezaplatené'}</span></td></tr>`;
    }
    const tds = MONTHS.map((_, i) => {
      const c = ch.find((x) => x.month === i + 1);
      if (!c) return '<td class="off">–</td>';
      const full = c.marked && !c.sick, sick = c.sick;
      return `<td class="cell ${chipClass(c)} ${c.marked ? '' : 'unmarked'}">
        <button class="f full ${full ? 'on' : ''}" data-mark="${m.id}:${c.month}:${full ? 'x' : 0}" aria-pressed="${full}" aria-label="${esc(m.first_name)} ${MONTHS[i]}: chodil ${eur(g.monthly_fee)}">${Number(g.monthly_fee)} €</button>
        <button class="f sick ${sick ? 'on' : ''}" data-mark="${m.id}:${c.month}:${sick ? 'x' : 1}" aria-pressed="${sick}" aria-label="${esc(m.first_name)} ${MONTHS[i]}: chýbal ${eur(CONFIG.SICK_FEE)}">${CONFIG.SICK_FEE} €</button>
        <span class="ps">${payState(c, m)}</span></td>`;
    }).join('');
    return `<tr>${nameCell(m)}${tds}</tr>`;
  }).join('');

  shell('Skupiny', `${head}
    <p class="hint">Zaškrtnite, keď rodič <b>zaplatil v hotovosti</b>: <b>${eur(g.monthly_fee)}</b> = chodil normálne · <b>${eur(CONFIG.SICK_FEE)}</b> = chýbal (aspoň 3/4 mesiaca). Ťuknutím na zaškrtnuté zrušíte. Platby na účet zapisuje správca z výpisu.</p>
    <div class="grid-wrap" id="gw"><table class="grid"><thead><tr><th class="nm">Meno</th>${ths}</tr></thead>
    <tbody>${rows || '<tr><td colspan="13" class="empty">V skupine zatiaľ nie sú atléti.</td></tr>'}</tbody></table></div>
    <p class="legend"><span class="chip paid">zaplatené</span><span class="chip owe">nezaplatené</span><span class="chip future">ešte nesplatné</span></p>
    ${addBtn}`);
  bindGroupTabs();

  // posunúť tak, aby bol vidieť aktuálny mesiac a tri pred ním
  const gw = $('#gw');
  if (S.scroll != null) gw.scrollLeft = S.scroll;
  else {
    const col = gw.querySelector(`[data-col="${Math.max(1, curMonth - 3)}"]`);
    const nm = gw.querySelector('th.nm');
    if (col && nm) gw.scrollLeft = col.offsetLeft - nm.offsetWidth;
  }
  gw.onscroll = () => { S.scroll = gw.scrollLeft; };
  bindYear();
  app().querySelectorAll('[data-mark]').forEach((b) => (b.onclick = () => {
    const [mid, month, v] = b.dataset.mark.split(':');
    act(() => api.setMark(Number(mid), S.year, Number(month), v === 'x' ? null : v === '1'));
  }));
}
function bindGroupTabs() {
  app().querySelectorAll('[data-group]').forEach((b) => (b.onclick = () => { S.groupId = Number(b.dataset.group); S.scroll = null; render(); }));
}

// ---------- Karta dieťaťa ----------
function viewMember(id) {
  const m = S.data.members.find((x) => x.id === id);
  if (!m) return shell('Člen', '<p class="empty">Člen sa nenašiel.</p>', { back: 'skupiny' });
  const g = groupOf(m), ch = chargesOf(m);
  const unpaid = ch.filter((c) => !c.paid);
  const pays = paysOf(m.id).sort((a, b) => a.month - b.month);
  shell(memberName(m), `
    <section class="card">
      <div><b>${esc(memberName(m))}</b> ${m.birth_date ? `· nar. ${fmtDate(m.birth_date)}` : m.birth_year ? `· nar. ${m.birth_year}` : ''}</div>
      ${isAdmin() && S.data.private?.[m.id] ? `<div class="small">🔒 Rodné číslo: ${esc(S.data.private[m.id])}</div>` : ''}
      ${m.address_street || m.address_city ? `<div class="small">${esc([[m.address_street, m.address_no].filter(Boolean).join(' '), [m.address_zip, m.address_city].filter(Boolean).join(' ')].filter(Boolean).join(', '))}</div>` : ''}
      <div class="muted">Skupina ${esc(g?.name)} · ${planFor(m, g, S.year) === 'annual' ? 'platí ročne' : 'platí mesačne'} · člen od ${esc(m.joined_on)}${m.left_on ? ` do ${esc(m.left_on)}` : ''}</div>
      ${m.parent_name || m.phone ? `<div>${isStaff(g) ? '' : 'Zákonný zástupca: '}${esc(m.parent_name || '')} ${m.phone ? `<a class="call" href="tel:${esc(m.phone.replace(/\s/g, ''))}">📞 ${esc(m.phone)}</a>` : ''}</div>` : ''}
      ${m.email ? `<div>${esc(m.email)}</div>` : ''}
      ${m.note ? `<div class="muted">${esc(m.note)}</div>` : ''}
      <div class="small">Platba na účet ${esc(fmtIban(club().iban))}${club().account_name ? ` (${esc(club().account_name)})` : ''}, do poznámky: <b>${esc(payNote(m))}</b></div>
      ${isAdmin() || myGroups().some((x) => x.id === m.group_id) ? `<a class="btn" href="#/clen-edit/${m.id}">Upraviť / doplniť údaje</a>` : ''}
    </section>
    <h3>Príspevky ${S.year} · dlh ${eur(sumDebt(ch))}</h3>
    <div class="chips">${ch.map((c) => `<span class="chip ${chipClass(c)}" title="${esc(c.label)}">${c.month === ANNUAL ? `Rok ${eur(c.amount)}` : `${MONTHS[c.month - 1]} ${eur(c.amount)}`}${c.paidAmount ? `<small>${howPaid(m, c.month)}</small>` : ''}</span>`).join('') || '<span class="muted">V tomto roku nebol členom.</span>'}</div>
    ${isAdmin() && unpaid.length ? `
      <h3>Zapísať úhradu</h3>
      <form id="pick"><ul class="picks">${unpaid.map((c, i) => `<li><label><input type="checkbox" value="${i}" ${c.due ? 'checked' : ''}>
        ${esc(c.label)}${c.sick ? ' (chýbal)' : ''}${c.marked ? '' : ' <span class="muted">(nezaškrtnuté)</span>'} <b>${eur(c.amount - c.paidAmount)}</b>${c.due ? '' : ' <span class="muted">dopredu</span>'}</label></li>`).join('')}</ul></form>
      <div class="total">Spolu: <b id="sum"></b></div>
      <div class="form row">
        <label>Spôsob <select id="meth"><option value="transfer">na účet</option><option value="cash">hotovosť</option></select></label>
        <label>Dátum <input type="date" id="dt" value="${today()}"></label>
      </div>
      <div class="btns"><button class="primary" id="mark">Označiť ako zaplatené</button></div>` : ''}
    <h3>Úhrady</h3>
    ${paymentsTable(pays)}`, { back: 'skupiny' });
  bindPaymentDelete();
  if (!isAdmin() || !unpaid.length) return;
  const picked = () => [...app().querySelectorAll('#pick input:checked')].map((i) => unpaid[Number(i.value)]);
  const total = () => picked().reduce((s, c) => s + c.amount - c.paidAmount, 0);
  $('#pick').onchange = () => { $('#sum').textContent = eur(total()); };
  $('#sum').textContent = eur(total());
  $('#mark').onclick = () => {
    const sel = picked();
    if (!sel.length) return toast('Vyberte aspoň jeden mesiac.', true);
    const method = $('#meth').value, paid_on = $('#dt').value || today();
    act(() => api.addPayments(sel.map((c) => ({ member_id: m.id, year: S.year, month: c.month, amount: c.amount - c.paidAmount, method, paid_on }))), 'Úhrada zapísaná');
  };
}

function paymentsTable(pays) {
  if (!pays.length) return '<p class="muted">Žiadne úhrady.</p>';
  return `<table class="tbl"><tr><th>Dátum</th><th>Za</th><th>Suma</th><th>Spôsob</th>${isAdmin() ? '<th></th>' : ''}</tr>
    ${pays.map((p) => `<tr><td>${esc(p.paid_on)}</td><td>${p.month === ANNUAL ? 'rok' : MONTHS[p.month - 1]}</td><td>${eur(p.amount)}</td><td>${p.method === 'cash' ? 'hotovosť' : 'účet'}</td>${isAdmin() ? `<td><button class="x" data-delpay="${p.id}" aria-label="Zmazať">✕</button></td>` : ''}</tr>`).join('')}</table>`;
}
function bindPaymentDelete() {
  app().querySelectorAll('[data-delpay]').forEach((b) => (b.onclick = () => {
    sheet('<h2>Zmazať úhradu?</h2><p>Použite len pri chybnom zápise.</p><div class="btns"><button class="danger" data-yes>Zmazať</button><button data-close>Zrušiť</button></div>', (d, close) => {
      $('[data-yes]', d).onclick = () => { close(); act(() => api.deletePayment(Number(b.dataset.delpay)), 'Úhrada zmazaná'); };
    });
  }));
}

// ---------- Prehľad (admin) ----------
function viewOverview() {
  if (!isAdmin()) return viewGroups();
  const rows = S.data.groups.map((g) => {
    const ms = activeMembers().filter((m) => m.group_id === g.id);
    const ch = ms.flatMap(chargesOf);
    const due = ch.filter((c) => c.due).reduce((s, c) => s + c.amount, 0);
    return { g, n: ms.length, due, debt: sumDebt(ch) };
  });
  const t = rows.reduce((a, r) => ({ n: a.n + (isStaff(r.g) ? 0 : r.n), staff: a.staff + (isStaff(r.g) ? r.n : 0), debt: a.debt + r.debt }), { n: 0, staff: 0, debt: 0 }); // atléti bez Vedenia/trénerov
  const pays = S.data.payments;
  const cash = pays.filter((p) => p.method === 'cash').reduce((s, p) => s + Number(p.amount), 0);
  const bank = pays.filter((p) => p.method === 'transfer').reduce((s, p) => s + Number(p.amount), 0);
  const debtors = activeMembers().map((m) => ({ m, d: sumDebt(chargesOf(m)) })).filter((x) => x.d > 0).sort((a, b) => b.d - a.d);
  shell('Prehľad klubu', `
    <div class="kpis"><div><small>Aktívni atléti</small><b>${t.n}</b>${t.staff ? `<small>+ ${t.staff} vedenie/tréneri</small>` : ''}</div><div><small>Prijaté ${S.year}</small><b>${eur(cash + bank)}</b><small>účet ${eur(bank)} · hotovosť ${eur(cash)}</small></div><div class="owe"><small>Dlhy k dnešku</small><b>${eur(t.debt)}</b></div></div>
    <table class="tbl"><tr><th>Skupina</th><th>Členov</th><th>Splatné</th><th>Dlh</th></tr>
    ${rows.map((r) => `<tr><td>${esc(r.g.name)}</td><td>${r.n}</td><td>${eur(r.due)}</td><td class="${r.debt ? 'owe' : ''}">${eur(r.debt)}</td></tr>`).join('')}</table>
    <h3>Dlžníci</h3>
    <ul class="list">${debtors.map(({ m, d }) => `<li class="card link"><a href="#/clen/${m.id}"><span class="name">${esc(memberName(m))}${yearTag(m)}</span><span class="debt owe">${eur(d)}</span><div class="muted">${esc(groupOf(m)?.name)}</div></a></li>`).join('') || '<li class="empty">Nikto nedlhuje.</li>'}</ul>
    <div class="btns"><a class="btn primary" href="#/vypis">Nahrať výpis z účtu</a><button id="csv">Stiahnuť úhrady (CSV pre hospodárku)</button></div>`);
  $('#csv').onclick = exportCsv;
}

// ---------- Nahratie zoznamu z Excelu ----------
function viewImport(gidStr) {
  const g = S.data.groups.find((x) => x.id === Number(gidStr));
  if (!g || !myGroups().some((x) => x.id === g.id)) return viewGroups();
  const who = isStaff(g) ? 'vedúcich / trénerov' : 'atlétov';
  const st = S.imp && S.imp.gid === g.id ? S.imp : null;
  if (!st) {
    shell(`Nahrať ${who}`, `
      <section class="card">
        <p>Skupina <b>${esc(g.name)}</b>. Vyberte súbor z Excelu (<b>.xlsx</b>) alebo <b>.csv</b>.</p>
        <p class="muted">V prvom riadku majú byť nadpisy stĺpcov: <b>Dieťa (Meno Priezvisko)</b>, <b>Dátum narodenia</b>, <b>Rodné číslo</b>, <b>Ulica</b>, <b>Popisné číslo</b>, <b>Mesto</b>, <b>PSČ</b>, <b>Telefónne číslo</b>, <b>E-mail</b> – ako vo vzorovom Exceli. Meno a priezvisko môžu byť aj v dvoch stĺpcoch, adresa aj v jednom stĺpci „Adresa“.</p>
        <table class="tbl small"><tr><th>Dieťa (Meno Priezvisko)</th><th>Dátum narodenia</th><th>Mesto</th></tr><tr><td>Ema Nováková</td><td>03.06.2019</td><td>Nitra</td></tr></table>
        <p class="muted small">🔒 Rodné čísla uvidí po nahratí iba správca.</p>
        <label class="btn primary file">Vybrať súbor<input type="file" id="rfile" accept=".xlsx,.csv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" hidden></label>
      </section>`, { back: 'skupiny' });
    $('#rfile').onchange = async (e) => {
      const f = e.target.files[0]; if (!f) return;
      try {
        const list = parseRoster(await readTable(f));
        if (!list.length) throw new Error('V súbore sa nenašli žiadne mená.');
        const key = (m) => `${norm(m.first_name)}|${norm(m.last_name)}`;
        const have = new Map(S.data.members.filter((m) => !m.left_on).map((m) => [key(m), m]));
        S.imp = { gid: g.id, name: f.name, joined: today(), rows: list.map((r) => {
          const dup = have.get(key(r));
          const same = dup && (!r.birth_year || !dup.birth_year || Number(dup.birth_year) === r.birth_year);
          return { ...r, dup: same ? groupOf(dup)?.name || '?' : '', on: !same && !!r.first_name && !!r.last_name };
        }) };
        render();
      } catch (err) { toast(err.message || String(err), true); }
    };
    return;
  }
  const n = st.rows.filter((r) => r.on).length;
  shell(`Nahrať ${who}`, `
    <p class="muted">${esc(st.name)} · skupina <b>${esc(g.name)}</b> · nájdených ${st.rows.length}</p>
    <table class="tbl imp"><tr><th></th><th>Meno</th><th>Narodený</th><th></th></tr>
    ${st.rows.map((r, i) => `<tr class="${r.on ? '' : 'off'}"><td><input type="checkbox" data-ri="${i}" ${r.on ? 'checked' : ''} ${r.first_name && r.last_name ? '' : 'disabled'}></td>
      <td>${esc(r.first_name)} <b>${esc(r.last_name)}</b><div class="muted small">${esc([[r.address_street, r.address_no].filter(Boolean).join(' '), [r.address_zip, r.address_city].filter(Boolean).join(' ')].filter(Boolean).join(', '))} ${esc(r.phone)} ${esc(r.email)}${r.birth_number ? ' · RČ ✓' : ''}</div></td>
      <td>${r.birth_date ? fmtDate(r.birth_date) : r.birth_year ?? '<span class="owe">—</span>'}</td>
      <td class="small">${r.dup ? `<span class="owe">už je v appke (${esc(r.dup)})</span>` : !r.first_name || !r.last_name ? '<span class="owe">chýba meno alebo priezvisko</span>' : ''}${r.bn_error ? `<span class="owe">${esc(r.bn_error)} Rodné číslo sa nezapíše, opraví ho správca.</span>` : ''}</td></tr>`).join('')}
    </table>
    <form class="card form" id="impf">
      <label>Členmi od <input type="date" name="joined" value="${esc(st.joined)}"></label>
      <p class="muted small">Od tohto dňa sa im rátajú príspevky. Pri doterajších členoch nechajte dnešný dátum, aby nemali dlh za minulé mesiace.</p>
    </form>
    <div class="btns sticky"><button class="primary" id="impgo" ${n ? '' : 'disabled'}>Pridať označených (${n})</button><button id="impnew">Iný súbor</button></div>`, { back: 'skupiny' });
  app().querySelectorAll('[data-ri]').forEach((c) => (c.onchange = () => { st.rows[Number(c.dataset.ri)].on = c.checked; st.joined = $('#impf [name=joined]').value || today(); render(); }));
  $('#impnew').onclick = () => { S.imp = null; render(); };
  $('#impgo').onclick = () => {
    const joined_on = $('#impf [name=joined]').value || today();
    const rows = st.rows.filter((r) => r.on).map((r) => ({
      first_name: r.first_name, last_name: r.last_name, birth_year: r.birth_year, birth_date: r.birth_date, group_id: g.id,
      address_street: r.address_street || null, address_no: r.address_no || null, address_city: r.address_city || null, address_zip: r.address_zip || null,
      parent_name: r.parent_name || null, phone: r.phone || null, email: r.email || null, joined_on, birth_number: r.birth_number || '',
    }));
    act(async () => { await api.addMembers(rows); S.imp = null; S.groupId = g.id; S.route = 'skupiny'; }, `Pridaných: ${rows.length}`);
  };
}

// ---------- Výpis z účtu (správca) ----------
// Správca nahrá mesačný výpis (CSV alebo XML camt.053), appka navrhne spárovanie podľa mena v poznámke.
const periodText = (it) => (it.month === ANNUAL ? `celý rok ${S.year}` : MONTHS[it.month - 1]);

/** Vypočíta rozdelenie všetkých platieb výpisu postupne (aby dve platby nezaplatili ten istý mesiac). */
function planStatement() {
  const extra = [], planOver = {};
  const memberNow = (m) => (planOver[m.id] ? { ...m, plans: { ...(m.plans || {}), [S.year]: 'annual' } } : m);
  const charges = (m) => chargesFor(memberNow(m), groupOf(m), S.year, marksOf(m.id), [...paysOf(m.id), ...extra.filter((x) => x.member_id === m.id)]);
  for (const r of S.stmt.rows) {
    r.alloc = null;
    if (r.done || !r.ids.length) continue;
    const ms = r.ids.map((id) => S.data.members.find((m) => m.id === id)).filter(Boolean);
    const g = (m) => groupOf(m);
    r.alloc = allocate(r.e.amount, ms, {
      chargesOf: charges,
      annualOk: (m) => canAnnual(g(m)) && !joinedMidYear(m, S.year),
      annualFee: (m) => (m.annual_amount != null && m.annual_amount !== '' ? Number(m.annual_amount) : Number(g(m).annual_fee)),
    });
    if (r.checked) for (const it of r.alloc.items) {
      extra.push({ member_id: it.member.id, month: it.month, amount: it.amount });
      if (it.switchToAnnual) planOver[it.member.id] = true;
    }
  }
}

function viewStatement() {
  const st = S.stmt;
  const members = [...activeMembers()].sort((a, b) => a.last_name.localeCompare(b.last_name, 'sk') || a.first_name.localeCompare(b.first_name, 'sk'));
  if (!st) {
    shell('Výpis z účtu', `
      <section class="card">
        <p>Nahrajte mesačný výpis z účtu klubu (z internet bankingu Poštovej banky / 365.bank) ako <b>CSV</b> alebo <b>XML</b> (camt.053).</p>
        <p class="muted">Appka nájde prijaté platby a podľa mena atléta v poznámke ich navrhne priradiť. Nič sa nezapíše, kým to nepotvrdíte. Výpis sa nikam neposiela, spracuje sa iba v tomto prehliadači.</p>
        <label class="btn primary file">Vybrať súbor výpisu<input type="file" id="stfile" accept=".csv,.xml,.txt,text/csv,text/xml,application/xml" hidden></label>
      </section>
      <p class="muted small">Rodičia píšu do poznámky k platbe <b>meno, priezvisko a rok narodenia</b> atléta, napr. „Ema Nováková 2019“. Za súrodencov stačí oboch v jednej poznámke. Presný text je pri každom atlétovi na jeho karte.</p>`, { back: 'prehlad' });
    $('#stfile').onchange = async (e) => {
      const f = e.target.files[0]; if (!f) return;
      try {
        const entries = parseStatement(await readText(f));
        const done = new Set(S.data.payments.map((p) => String(p.note || '').split(' ')[0]).filter((n) => n.startsWith('vypis:')));
        S.stmt = { name: f.name, rows: entries.map((e) => {
          const mm = matchMembers(e, activeMembers());
          return { e, ids: mm.ids, sure: mm.sure, done: done.has(e.ref), checked: mm.sure && !done.has(e.ref) };
        }) };
        if (!entries.length) toast('Vo výpise sa nenašli žiadne prijaté platby.', true);
        render();
      } catch (err) { toast(err.message || String(err), true); }
    };
    return;
  }
  planStatement();
  const opts = (ids) => `<option value="">— nepriradiť —</option>
    ${ids.length > 1 ? `<option value="${ids.join(',')}" selected>${esc(ids.map((id) => memberName(S.data.members.find((m) => m.id === id))).join(' + '))}</option>` : ''}
    ${members.map((m) => `<option value="${m.id}" ${ids.length === 1 && ids[0] === m.id ? 'selected' : ''}>${esc(m.last_name + ' ' + m.first_name)} (${esc(groupOf(m)?.name)})</option>`).join('')}`;
  const card = (r, i) => {
    const a = r.alloc;
    const wrongYear = r.e.date && !r.e.date.startsWith(String(S.year));
    const what = a ? a.items.map((it) => `${r.ids.length > 1 ? esc(it.member.first_name) + ' ' : ''}${periodText(it)} ${eur(it.amount)}`).join(', ') : '';
    return `<section class="card st ${r.checked ? 'on' : ''}">
      <div class="strow"><b>${eur(r.e.amount)}</b><span class="muted">${fmtDate(r.e.date)}</span></div>
      <div>${esc(r.e.payer || '')}</div>
      <div class="muted">${esc(r.e.note || '(bez poznámky)')}${r.e.vs ? ` · VS ${esc(r.e.vs)}` : ''}</div>
      <label>Atlét <select data-who="${i}">${opts(r.ids)}</select></label>
      ${a ? `<div class="small">${a.items.length ? 'Zapíše sa: ' + what : '<span class="owe">Nemá nič nezaplatené v roku ' + S.year + '.</span>'}${a.left > 0 ? ` · <span class="owe">preplatok ${eur(a.left)}</span>` : ''}</div>` : ''}
      ${wrongYear ? `<div class="small owe">Platba je z iného roka než ${S.year} – skontrolujte rok hore.</div>` : ''}
      ${a && a.items.length ? `<label class="chk"><input type="checkbox" data-ok="${i}" ${r.checked ? 'checked' : ''}> Zapísať</label>` : ''}
    </section>`;
  };
  const idx = st.rows.map((r, i) => [r, i]);
  const sure = idx.filter(([r]) => !r.done && r.sure);
  const check = idx.filter(([r]) => !r.done && !r.sure && r.ids.length);
  const none = idx.filter(([r]) => !r.done && !r.sure && !r.ids.length);
  const done = idx.filter(([r]) => r.done);
  const n = st.rows.filter((r) => r.checked && r.alloc?.items.length).length;
  const sec = (title, list, hint) => (list.length ? `<h3>${title} (${list.length})</h3>${hint ? `<p class="muted small">${hint}</p>` : ''}${list.map(([r, i]) => card(r, i)).join('')}` : '');
  shell('Výpis z účtu', `
    <p class="muted">${esc(st.name)} · prijatých platieb: ${st.rows.length} · zapisuje sa do roku <b>${S.year}</b></p>
    ${sec('Spárované (meno, priezvisko, rok narodenia)', sure)}
    ${sec('Na kontrolu', check, 'Meno sa našlo iba čiastočne. Skontrolujte atléta a zaškrtnite Zapísať.')}
    ${sec('Nespárované', none, 'Meno sa nenašlo. Ak viete, komu platba patrí, vyberte atléta.')}
    ${done.length ? `<p class="muted">Už zapísané skôr: ${done.length} ${done.length === 1 ? 'platba' : 'platby'} (preskočené).</p>` : ''}
    <div class="btns sticky"><button class="primary" id="stsave" ${n ? '' : 'disabled'}>Zapísať označené (${n})</button><button id="stnew">Iný výpis</button></div>`, { back: 'prehlad' });
  app().querySelectorAll('[data-who]').forEach((s) => (s.onchange = () => {
    const r = st.rows[Number(s.dataset.who)];
    r.ids = s.value ? s.value.split(',').map(Number) : [];
    r.checked = r.ids.length > 0; r.sure = r.sure && r.checked;
    render();
  }));
  app().querySelectorAll('[data-ok]').forEach((c) => (c.onchange = () => { st.rows[Number(c.dataset.ok)].checked = c.checked; render(); }));
  $('#stnew').onclick = () => { S.stmt = null; render(); };
  $('#stsave').onclick = () => act(async () => {
    const rows = [], switched = new Set();
    for (const r of st.rows) {
      if (!r.checked || !r.alloc?.items.length) continue;
      for (const it of r.alloc.items) {
        if (it.switchToAnnual && !switched.has(it.member.id)) {
          switched.add(it.member.id);
          const m = it.member;
          await api.saveMember({ ...m, plans: { ...(m.plans || {}), [S.year]: 'annual' } });
        }
        rows.push({ member_id: it.member.id, year: S.year, month: it.month, amount: it.amount, method: 'transfer', paid_on: r.e.date || today(),
          note: `${r.e.ref} ${(r.e.payer + ' ' + r.e.note).trim()}`.slice(0, 300) });
      }
      r.done = true; r.checked = false;
    }
    if (rows.length) await api.addPayments(rows);
  }, 'Platby z výpisu zapísané');
}

function exportCsv() {
  const lines = [['Dátum', 'Meno', 'Skupina', 'Obdobie', 'Suma', 'Spôsob']];
  for (const p of [...S.data.payments].sort((a, b) => a.paid_on.localeCompare(b.paid_on))) {
    const m = S.data.members.find((x) => x.id === p.member_id);
    lines.push([p.paid_on, m ? memberName(m) : '', m ? groupOf(m)?.name || '' : '', p.month === ANNUAL ? `rok ${p.year}` : `${p.month}/${p.year}`, String(p.amount).replace('.', ','), p.method === 'cash' ? 'hotovosť' : 'účet']);
  }
  const csv = '\ufeff' + lines.map((l) => l.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `uhrady-${S.year}.csv`; a.click();
}

// ---------- Nastavenia (správca) ----------
function viewSettings() {
  shell('Nastavenia', `
    <ul class="list menu">
      <li><a href="#/skupiny-nastavenie">Skupiny a výška príspevkov</a></li>
      <li><a href="#/ucet">🏦 Klub a účet (názov, IBAN, odkaz)</a></li>
      <li><a href="#/kody">Kódy skupín</a></li>
      <li><a href="#/historia">História zmien</a></li></ul>
    ${api.mode === 'demo' ? '<div class="btns"><button class="danger" id="reset">Obnoviť ukážkové dáta</button></div>' : ''}
    <p class="muted small">Príspevky ${esc(clubName())}, platby na účet ${esc(fmtIban(club().iban))}. Chýbal aspoň 3/4 mesiaca = ${eur(CONFIG.SICK_FEE)}, iba pri mesačnej platbe. Nový atlét počas roka platí mesačne.</p>`);
  const r = $('#reset');
  if (r) r.onclick = async () => { api.resetDemo(); await api.signIn('admin', '000000'); S.data = await api.load(S.year); go('skupiny'); toast('Ukážka obnovená'); };
}

// ---------- Účet klubu (správca) ----------
function ibanOk(v) {
  const s = v.replace(/\s/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(s)) return false;
  const r = (s.slice(4) + s.slice(0, 4)).replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let m = 0; for (const d of r) m = (m * 10 + Number(d)) % 97;
  return m === 1;
}
function viewAccount() {
  const c = club();
  const link = S.data.club ? `${location.origin}${location.pathname}?klub=${encodeURIComponent(S.data.club.slug)}` : '';
  shell('Klub a účet', `
    <form id="acc" class="card form">
      ${S.data.club ? `<label>Názov klubu <input name="name" required value="${esc(S.data.club.name)}"></label>` : ''}
      <label>IBAN <input name="iban" value="${esc(fmtIban(c.iban))}" autocomplete="off" inputmode="text" required></label>
      <label>Názov účtu <input name="account_name" value="${esc(c.account_name || '')}" placeholder="napr. AC Stavbár Nitra"></label>
      <p class="muted small">Zobrazí sa pri každom atlétovi spolu s textom do poznámky k platbe, aby ho tréneri mohli poslať rodičom.</p>
      <div class="btns"><button class="primary">Uložiť</button></div>
    </form>
    ${link ? `<section class="card"><b>Odkaz na váš klub</b><p class="muted small">Pošlite ho trénerom. Otvorí rovno skupiny vášho klubu.</p><input id="clink" readonly value="${esc(link)}"><div class="btns"><button id="ccopy">Kopírovať odkaz</button></div></section>` : ''}
    ${c.missing ? '<p class="small owe">V databáze ešte nie je spustená aktualizácia 4 (účet klubu), zatiaľ sa používa pôvodný IBAN.</p>' : ''}`, { back: 'nastavenia' });
  if ($('#ccopy')) $('#ccopy').onclick = async () => { try { await navigator.clipboard.writeText(link); toast('Odkaz skopírovaný'); } catch { $('#clink').select(); } };
  $('#acc').onsubmit = (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const iban = String(fd.get('iban')).replace(/\s/g, '').toUpperCase();
    if (!ibanOk(iban)) return toast('IBAN nie je platný, skontrolujte ho.', true);
    act(() => api.saveSettings({ club: !!S.data.club, name: String(fd.get('name') || '').trim(), iban, account_name: String(fd.get('account_name')).trim() }), 'Uložené');
  };
}

function viewCodes() {
  shell('Kódy skupín', `
    <p class="muted">Každá skupina má vlastný kód (aspoň 6 číslic). Tréner sa ním prihlási iba do svojej skupiny. Nový kód nahradí starý.</p>
    ${S.data.groups.map((g) => `<form class="form card codef" data-g="${g.id}">
      <b>${esc(g.name)}</b>
      <label>Nový kód <input name="code" inputmode="numeric" pattern="[0-9]{6,}" minlength="6" required autocomplete="off" placeholder="napr. 482913"></label>
      <button class="primary">Nastaviť kód</button></form>`).join('')}
    ${api.setAdminCode && (S.data.club || api.mode === 'demo') ? `<form class="form card" id="admcode"><b>Heslo správcu klubu</b>
      <label>Nové heslo (aspoň 6 znakov) <input name="code" type="password" minlength="6" required autocomplete="new-password"></label>
      <button class="primary">Zmeniť heslo</button></form>` : ''}`, { back: 'nastavenia' });
  if ($('#admcode')) $('#admcode').onsubmit = (e) => { e.preventDefault(); act(() => api.setAdminCode(new FormData(e.target).get('code')), 'Heslo zmenené'); };
  app().querySelectorAll('.codef').forEach((form) => (form.onsubmit = (e) => {
    e.preventDefault();
    const code = new FormData(form).get('code');
    act(() => api.setGroupCode(Number(form.dataset.g), code), 'Kód zmenený');
  }));
}

// ---------- Admin: deti ----------
/** Stav platieb v zozname: ročne (zaplatené / nezaplatené) alebo mesačne po mesiacoch. */
function payLine(m) {
  const ch = chargesOf(m);
  if (!ch.length) return `<div class="pl muted small">V roku ${S.year} nebol členom.</div>`;
  const debt = sumDebt(ch);
  if (ch[0].month === ANNUAL) {
    const c = ch[0];
    return `<div class="pl small">${c.paid ? `<span class="badge okt">✓ Zaplatené na celý rok ${S.year}</span> ${howPaid(m, ANNUAL)}` : `<span class="badge ${c.due ? 'owe' : ''}">Nezaplatené</span> ročne ${eur(c.amount)}${c.paidAmount ? `, zaplatené ${eur(c.paidAmount)}` : ''}`}</div>`;
  }
  const byMonth = new Map(ch.map((c) => [c.month, c]));
  const boxes = MONTHS.map((mn, i) => {
    const c = byMonth.get(i + 1);
    if (!c) return `<span class="mini none" title="${mn}: nebol členom">${mn[0]}</span>`;
    const how = c.paidAmount ? howPaid(m, c.month) : '';
    return `<span class="mini ${chipClass(c)}" title="${mn} ${eur(c.amount)}: ${c.paid ? 'zaplatené' : c.paidAmount ? `zaplatené ${eur(c.paidAmount)}` : 'nezaplatené'}${how ? ` (${how})` : ''}">${mn[0]}</span>`;
  }).join('');
  return `<div class="pl small">Platí mesačne · ${debt ? `<span class="badge owe">Nezaplatené ${eur(debt)}</span>` : '<span class="badge okt">✓ Zaplatené</span>'}</div><div class="minis">${boxes}</div>`;
}

function viewMembersAdmin(staff = false) {
  const q = S.q.toLowerCase();
  const list = S.data.members
    .filter((m) => isStaff(groupOf(m)) === staff)
    .filter((m) => !q || memberName(m).toLowerCase().includes(q))
    .sort((a, b) => a.last_name.localeCompare(b.last_name, 'sk'));
  // zaplatené = nemá dlh k dnešku; nezaplatené = má dlh
  const owes = (m) => sumDebt(chargesOf(m)) > 0;
  const active = list.filter((m) => chargesOf(m).length);
  const nOwe = active.filter(owes).length, nOk = active.length - nOwe;
  const f = S.payFilter || 'all';
  const shown = f === 'owe' ? active.filter(owes) : f === 'ok' ? active.filter((m) => !owes(m)) : list;
  const title = staff ? 'Vedenie/Tréneri' : 'Atléti';
  shell(title, `
    <a class="btn primary" href="#/clen-edit/${staff ? 'new-staff' : 'new'}">${staff ? '+ Nový tréner / člen vedenia' : '+ Nový atlét'}</a>
    <input class="search" id="q" placeholder="Hľadať" value="${esc(S.q)}">
    <div class="seg pf">${[['all', `Všetci (${list.length})`], ['ok', `✓ Zaplatené (${nOk})`], ['owe', `Nezaplatené (${nOwe})`]].map(([k, l]) => `<button data-pf="${k}" class="${f === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    <ul class="list">${shown.map((m) => `<li class="card link"><a href="#/clen/${m.id}"><span class="name">${esc(memberName(m))}${yearTag(m)}</span>
      <span class="muted">${esc(groupOf(m)?.name || 'bez skupiny')}${m.left_on ? ` · ukončil ${esc(m.left_on)}` : ''}</span>
      ${payLine(m)}</a></li>`).join('') || '<li class="empty">Zatiaľ nikto.</li>'}</ul>`);
  app().querySelectorAll('[data-pf]').forEach((b) => (b.onclick = () => { S.payFilter = b.dataset.pf; viewMembersAdmin(staff); }));
  const qi = $('#q');
  qi.oninput = () => { S.q = qi.value; const pos = qi.selectionStart; viewMembersAdmin(staff); const n = $('#q'); n.focus(); n.setSelectionRange(pos, pos); };
}

function viewMemberEdit(idStr) {
  const isNew = idStr === 'new' || idStr === 'new-staff';
  const admin = isAdmin();
  const existing = isNew ? null : S.data.members.find((x) => x.id === Number(idStr));
  if (!admin && !isNew && !myGroups().some((g) => g.id === existing?.group_id)) return viewGroups(); // tréner upravuje iba svoju skupinu
  const staff = isNew ? idStr === 'new-staff' : isStaff(existing && groupOf(existing));
  const groups = myGroups().filter((g) => isStaff(g) === staff || (!isNew && g.id === existing?.group_id));
  const back = admin ? (staff ? 'vedenie' : 'clenovia') : 'skupiny';
  const preferred = groups.some((g) => g.id === S.groupId) ? S.groupId : groups[0]?.id;
  const m = isNew ? { first_name: '', last_name: '', birth_year: '', birth_date: '', address_street: '', address_no: '', address_city: '', address_zip: '', group_id: preferred, parent_name: '', phone: '', email: '', joined_on: today(), left_on: '', plan: 'monthly', plans: {}, annual_amount: null, note: '' }
    : existing;
  if (!m) return shell('Člen', '<p class="empty">Nenašlo sa.</p>', { back });
  const plans = m.plans || {};
  const curPlan = plans[S.year] || m.plan || 'monthly';
  shell(isNew ? (staff ? 'Nový tréner / člen vedenia' : 'Nový atlét') : 'Upraviť', `
    <form id="f" class="form">
      <fieldset><legend>${staff ? 'Meno' : 'Dieťa'}</legend>
      <label>Meno <input name="first_name" required value="${esc(m.first_name)}"></label>
      <label>Priezvisko <input name="last_name" required value="${esc(m.last_name)}"></label></fieldset>
      <label>Dátum narodenia${staff ? '' : ' (dieťa)'} <input name="birth_date" type="date" min="1940-01-01" max="${today()}" value="${esc(m.birth_date || '')}"></label>
      ${!m.birth_date && m.birth_year ? `<p class="muted small">Zatiaľ zadaný iba rok narodenia ${esc(m.birth_year)}.</p>` : ''}
      <label>Rodné číslo${staff ? '' : ' (dieťa)'} <input name="birth_number" inputmode="numeric" placeholder="${admin || isNew ? 'napr. 130603/1234' : 'doplňte, iba ak chýba alebo je zlé'}" autocomplete="off" value="${esc(admin && !isNew ? S.data.private?.[m.id] || '' : '')}"></label>
      <p class="muted small">🔒 Rodné číslo vidí iba správca klubu.${!admin ? ' Po uložení ho už tréner neuvidí. Prázdne pole nič nezmaže.' : ''}</p>
      <fieldset><legend>Adresa</legend>
      <div class="row2"><label>Ulica <input name="address_street" value="${esc(m.address_street || '')}"></label>
      <label class="short">Popisné číslo <input name="address_no" value="${esc(m.address_no || '')}"></label></div>
      <div class="row2"><label>Mesto <input name="address_city" value="${esc(m.address_city || '')}"></label>
      <label class="short">PSČ <input name="address_zip" inputmode="numeric" value="${esc(m.address_zip || '')}"></label></div></fieldset>
      <label>Telefónne číslo${staff ? '' : ' (zákonný zástupca)'} <input name="phone" type="tel" value="${esc(m.phone || '')}"></label>
      <label>E-mail${staff ? '' : ' (zákonný zástupca)'} <input name="email" type="email" value="${esc(m.email || '')}"></label>
      <label>Skupina <select name="group_id">${groups.map((g) => `<option value="${g.id}" ${g.id === m.group_id ? 'selected' : ''}>${esc(g.name)}${g.age_label ? ` (${esc(g.age_label)})` : ''}</option>`).join('')}</select></label>
      ${isNew ? '' : `${staff ? '' : `<label>Meno zákonného zástupcu <input name="parent_name" value="${esc(m.parent_name || '')}"></label>`}
      <label>Člen od <input name="joined_on" type="date" required value="${esc(m.joined_on)}"></label>
      <label>Platí v roku ${S.year} <select name="plan"><option value="monthly" ${curPlan === 'monthly' ? 'selected' : ''}>mesačne</option><option value="annual" ${curPlan === 'annual' ? 'selected' : ''}>ročne</option></select></label>
      <p class="muted small" id="planhint"></p>
      ${admin ? `<label>Iná ročná suma (€) <input name="annual_amount" type="number" step="0.01" min="0" placeholder="podľa skupiny" value="${esc(m.annual_amount ?? '')}"></label>
      <label>Ukončil členstvo <input name="left_on" type="date" value="${esc(m.left_on || '')}"></label>` : ''}
      <label>Poznámka <textarea name="note">${esc(m.note || '')}</textarea></label>`}
      <div class="btns"><button class="primary">Uložiť</button><a class="btn" href="${isNew ? `#/${back}` : `#/clen/${m.id}`}">Zrušiť</a></div>
    </form>`, { back });
  const form = $('#f');
  const hint = () => {
    const fd = new FormData(form);
    const g = S.data.groups.find((x) => x.id === Number(fd.get('group_id')));
    const tmp = { ...m, joined_on: fd.get('joined_on') || m.joined_on, plans: { ...plans, [S.year]: fd.get('plan') || curPlan } };
    let h = '';
    if (!canMonthly(g)) h = `Skupina ${g.name} platí iba ročne (${eur(g.annual_fee)}).`;
    else if (!canAnnual(g)) h = 'Skupina platí iba mesačne.';
    else if (fd.get('plan') === 'annual' && joinedMidYear(tmp, S.year)) h = 'Nový atlét počas roka bežne platí mesačne. Ročne nastavte, iba ak naozaj zaplatil celý rok.';
    if (admin && !canMonthly(g) && joinedMidYear(tmp, S.year)) h += ' Prišlo počas roka: ak má platiť menej, vyplňte inú ročnú sumu.';
    const ph = $('#planhint'); if (ph) ph.textContent = h;
  };
  form.onchange = hint; hint();
  form.onsubmit = (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const t = (k) => String(fd.get(k) || '').trim();
    const bn = checkBirthNumber(fd.get('birth_number'));
    if (bn.error) return toast(bn.error, true);
    const birth_date = t('birth_date') || bn.date || (isNew ? '' : m.birth_date || '');
    act(async () => {
      const row = {
        first_name: t('first_name'), last_name: t('last_name'),
        birth_date: birth_date || null, birth_year: birth_date ? Number(birth_date.slice(0, 4)) : (m.birth_year || null),
        address_street: t('address_street'), address_no: t('address_no'), address_city: t('address_city'), address_zip: t('address_zip').replace(/^(\d{3})\s*(\d{2})$/, '$1 $2'),
        group_id: Number(fd.get('group_id')), parent_name: fd.has('parent_name') ? t('parent_name') : (m.parent_name || ''), phone: t('phone'), email: t('email'),
        joined_on: fd.get('joined_on') || m.joined_on || today(), left_on: fd.has('left_on') ? fd.get('left_on') || null : (m.left_on || null),
        plans: { ...plans, [S.year]: fd.get('plan') || curPlan }, plan: fd.get('plan') || curPlan,
        annual_amount: !fd.has('annual_amount') ? (m.annual_amount === '' ? null : m.annual_amount ?? null) : fd.get('annual_amount') === '' ? null : Number(fd.get('annual_amount')), note: t('note'),
      };
      if (!isNew) row.id = m.id;
      const saved = await api.saveMember(row);
      if (isNew || !admin) { if (bn.value) await api.setBirthNumber(saved.id, bn.value, isNew); }
      else if (bn.value !== (S.data.private?.[m.id] || '')) await api.setBirthNumber(saved.id, bn.value, false);
      go(`clen/${saved.id}`);
    }, 'Uložené');
  };
}

// ---------- preteky ----------
function raceYears(r) {
  if (r.year_from && r.year_to) return r.year_from === r.year_to ? `ročník ${r.year_from}` : `ročníky ${r.year_from} – ${r.year_to}`;
  if (r.year_from) return `ročník ${r.year_from} a mladší`;
  if (r.year_to) return `ročník ${r.year_to} a starší`;
  return 'všetky ročníky';
}
const canEditRace = (r) => isAdmin() || (r.created_by && r.created_by === S.data.me.id); // správca alebo kto pretek založil
const raceFits = (r, m) => {
  if (!r.year_from && !r.year_to) return true;
  const y = Number(byear(m));
  return !!y && (!r.year_from || y >= r.year_from) && (!r.year_to || y <= r.year_to);
};
function viewRaces() {
  const admin = isAdmin();
  if (!S.data.races) return shell('Preteky', '<p class="empty">Preteky ešte nie sú zapnuté. Správca musí v Supabase spustiť aktualizáciu 11.</p>');
  const t = today();
  const up = S.data.races.filter((r) => !r.race_date || r.race_date >= t);
  const past = S.data.races.filter((r) => r.race_date && r.race_date < t).reverse();
  const card = (r) => {
    const n = S.data.entries.filter((e) => e.race_id === r.id).length;
    return `<li class="card link"><a href="#/pretek/${r.id}"><span class="name">🏁 ${esc(r.name)}</span>
      <div class="muted">${r.race_date ? fmtDate(r.race_date) : 'bez dátumu'}${r.place ? ` · ${esc(r.place)}` : ''}</div>
      <div><span class="badge">${raceYears(r)}</span> <span class="badge okt">${n} ${n === 1 ? 'prihlásený' : n >= 2 && n <= 4 ? 'prihlásení' : 'prihlásených'}</span></div></a></li>`;
  };
  shell('Preteky', `
    <a class="btn primary" href="#/pretek-edit/new">+ Nový pretek</a>
    ${admin ? '' : '<p class="muted small">Do každého preteku pridávate atlétov svojej skupiny.</p>'}
    <h3>Najbližšie preteky</h3>
    <ul class="list">${up.map(card).join('') || '<li class="empty">Žiadne pripravované preteky.</li>'}</ul>
    ${past.length ? `<h3>Minulé preteky</h3><ul class="list">${past.map(card).join('')}</ul>` : ''}`);
}
function viewRaceEdit(arg) {
  const isNew = arg === 'new';
  const r = isNew ? { name: '', race_date: '', place: '', year_from: '', year_to: '', note: '' } : S.data.races?.find((x) => x.id === Number(arg));
  if (r && !isNew && !canEditRace(r)) return viewRace(r.id);
  if (!S.data.races) return viewRaces();
  if (!r) return shell('Pretek', '<p class="empty">Pretek sa nenašiel.</p>', { back: 'preteky' });
  const yMax = new Date().getFullYear();
  shell(isNew ? 'Nový pretek' : 'Upraviť pretek', `
    <form id="rf" class="form">
      <label>Názov preteku <input name="name" required placeholder="napr. Halové majstrovstvá kraja" value="${esc(r.name)}"></label>
      <label>Dátum <input name="race_date" type="date" value="${esc(r.race_date || '')}"></label>
      <label>Miesto <input name="place" value="${esc(r.place || '')}"></label>
      <fieldset><legend>Pre ročníky (rok narodenia)</legend>
      <div class="row2"><label>od <input name="year_from" type="number" min="1940" max="${yMax}" placeholder="napr. 2011" value="${esc(r.year_from ?? '')}"></label>
      <label>do <input name="year_to" type="number" min="1940" max="${yMax}" placeholder="napr. 2014" value="${esc(r.year_to ?? '')}"></label></div>
      <p class="muted small">Pridať sa dajú iba atléti narodení v týchto rokoch. Prázdne = bez obmedzenia.</p></fieldset>
      <label>Poznámka <textarea name="note" placeholder="napr. disciplíny, odchod autobusu">${esc(r.note || '')}</textarea></label>
      <div class="btns"><button class="primary">Uložiť</button><a class="btn" href="#/${isNew ? 'preteky' : `pretek/${r.id}`}">Zrušiť</a></div>
    </form>
    ${isNew ? '' : '<div class="btns"><button class="danger" id="rdel">Zmazať pretek</button></div>'}`, { back: isNew ? 'preteky' : `pretek/${r.id}` });
  $('#rf').onsubmit = (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const num = (k) => (String(fd.get(k) || '').trim() ? Number(fd.get(k)) : null);
    const row = { name: String(fd.get('name')).trim(), race_date: fd.get('race_date') || null, place: String(fd.get('place') || '').trim(), year_from: num('year_from'), year_to: num('year_to'), note: String(fd.get('note') || '').trim() };
    if (row.year_from && row.year_to && row.year_from > row.year_to) [row.year_from, row.year_to] = [row.year_to, row.year_from];
    if (!isNew) row.id = r.id;
    act(async () => { const saved = await api.saveRace(row); S.route = `pretek/${saved.id}`; }, 'Uložené');
  };
  const del = $('#rdel');
  if (del) del.onclick = () => {
    if (!del.dataset.sure) { del.dataset.sure = '1'; del.textContent = 'Naozaj zmazať aj so zoznamom prihlásených?'; return; }
    act(async () => { await api.deleteRace(r.id); S.route = 'preteky'; }, 'Pretek je zmazaný');
  };
}
function exportRace(r, entered, entryOf) {
  const rows = [
    [`${r.name}${r.race_date ? ` – ${fmtDate(r.race_date)}` : ''}${r.place ? `, ${r.place}` : ''} (${raceYears(r)})`],
    [`Klub: ${clubName()}`],
    [],
    ['P. č.', 'Priezvisko', 'Meno', 'Dátum narodenia', 'Ročník', 'Skupina', 'Disciplíny'],
    ...entered.map((m, i) => [i + 1, m.last_name, m.first_name, m.birth_date ? fmtDate(m.birth_date) : '', Number(byear(m)) || '', groupOf(m)?.name || '', entryOf(m.id)?.disciplines || '']),
  ];
  const data = makeXlsx(rows, { sheet: r.name, widths: [6, 18, 14, 16, 8, 16, 40], header: 3 });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  a.download = `${slugFile(r.name)}${r.race_date ? `-${r.race_date}` : ''}.xlsx`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast('Súbor je stiahnutý – pošlite ho vedeniu.');
}
const slugFile = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'pretek';
function viewRace(id) {
  const r = S.data.races?.find((x) => x.id === id);
  if (!r) return shell('Pretek', '<p class="empty">Pretek sa nenašiel.</p>', { back: 'preteky' });
  const admin = isAdmin();
  const inRace = new Set(S.data.entries.filter((e) => e.race_id === id).map((e) => e.member_id));
  const canEdit = (m) => admin || S.data.me.groupIds.includes(m.group_id);
  const byName = (a, b) => a.last_name.localeCompare(b.last_name, 'sk') || a.first_name.localeCompare(b.first_name, 'sk');
  const entered = S.data.members.filter((m) => inRace.has(m.id)).sort(byName);
  const entryOf = (mid) => S.data.entries.find((e) => e.race_id === id && e.member_id === mid);
  const others = inRace.size - entered.length; // atléti iných skupín, ktorých tréner nevidí
  const pool = S.data.members.filter((m) => !inRace.has(m.id) && canEdit(m) && !isStaff(groupOf(m)) && (!m.left_on || m.left_on >= today()));
  const fit = pool.filter((m) => raceFits(r, m)).sort(byName);
  const noYear = pool.filter((m) => !byear(m)).length;
  const groups = myGroups().filter((g) => fit.some((m) => m.group_id === g.id));
  const S2 = S.raceQ || '';
  shell(r.name, `
    <section class="card">
      <div><b>🏁 ${esc(r.name)}</b></div>
      <div class="muted">${r.race_date ? fmtDate(r.race_date) : 'bez dátumu'}${r.place ? ` · ${esc(r.place)}` : ''}</div>
      <div><span class="badge">${raceYears(r)}</span></div>
      ${r.note ? `<div class="muted">${esc(r.note)}</div>` : ''}
      ${canEditRace(r) ? `<a class="btn" href="#/pretek-edit/${r.id}">Upraviť pretek</a>` : ''}
    </section>
    <h3>Prihlásení (${inRace.size})</h3>
    <ul class="picks entries">${entered.map((m) => { const d = entryOf(m.id)?.disciplines || ''; return `<li><div class="ent"><span style="flex:1"><b>${esc(memberName(m))}</b>${yearTag(m)} <span class="muted small">${esc(groupOf(m)?.name || '')}</span></span>
      ${canEdit(m) ? `<button class="link" data-rm="${m.id}" aria-label="Odobrať">✕ odobrať</button>` : ''}</div>
      ${canEdit(m) ? `<input class="disc" data-disc="${m.id}" placeholder="Disciplíny, napr. 60 m, skok do diaľky" value="${esc(d)}" aria-label="Disciplíny – ${esc(memberName(m))}">` : d ? `<div class="muted small disc-ro">${esc(d)}</div>` : ''}</li>`; }).join('') || '<li class="empty">Zatiaľ nikto.</li>'}</ul>
    ${others > 0 ? `<p class="muted small">+ ${others} z iných skupín.</p>` : ''}
    ${entered.length ? '<div class="btns"><button id="rexp">⬇ Export do Excelu</button></div>' : ''}
    <h3>Pridať atlétov</h3>
    <p class="muted small">Ponúkame iba atlétov, ktorí spĺňajú ${raceYears(r)}.${noYear ? ` ${noYear} ${noYear === 1 ? 'atlét nemá' : 'atléti nemajú'} zadaný rok narodenia, preto ich tu nevidno.` : ''}</p>
    ${fit.length > 8 ? `<input class="search" id="rq" placeholder="Hľadať" value="${esc(S2)}">` : ''}
    <form id="addf">${groups.map((g) => `<div class="rgrp"><b class="small">${esc(g.name)}</b><ul class="picks">${fit.filter((m) => m.group_id === g.id).map((m) => `<li data-n="${esc(memberName(m).toLowerCase())}"><label><input type="checkbox" value="${m.id}"> <span>${esc(memberName(m))}${yearTag(m)}</span></label></li>`).join('')}</ul></div>`).join('') || '<p class="empty">Nikto ďalší nespĺňa ročník.</p>'}
    ${fit.length ? '<div class="btns"><button class="primary" id="addb" disabled>Pridať vybraných</button></div>' : ''}</form>`, { back: 'preteky' });
  app().querySelectorAll('[data-rm]').forEach((b) => (b.onclick = (e) => { e.preventDefault(); act(() => api.removeEntry(id, Number(b.dataset.rm)), 'Odobraté'); }));
  // disciplíny sa uložia po opustení poľa (bez prekreslenia, aby sa dalo písať ďalej)
  app().querySelectorAll('[data-disc]').forEach((inp) => {
    inp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); inp.blur(); } };
    inp.onchange = async () => {
      const mid = Number(inp.dataset.disc), v = inp.value.trim();
      try { await api.setDisciplines(id, mid, v); const en = entryOf(mid); if (en) en.disciplines = v; inp.classList.add('saved'); setTimeout(() => inp.classList.remove('saved'), 1200); toast('Disciplíny uložené'); }
      catch (err) { toast(err.message || String(err), true); }
    };
  });
  if ($('#rexp')) $('#rexp').onclick = () => exportRace(r, entered, entryOf);
  const form = $('#addf'), btn = $('#addb');
  const count = () => { const n = form.querySelectorAll('input:checked').length; if (btn) { btn.disabled = !n; btn.textContent = n ? `Pridať vybraných (${n})` : 'Pridať vybraných'; } };
  form.onchange = count;
  const rq = $('#rq');
  const filter = () => { const q = (rq?.value || '').toLowerCase(); form.querySelectorAll('li[data-n]').forEach((li) => { li.hidden = !!q && !li.dataset.n.includes(q); }); };
  if (rq) { rq.oninput = () => { S.raceQ = rq.value; filter(); }; filter(); }
  form.onsubmit = (e) => {
    e.preventDefault();
    const ids = [...form.querySelectorAll('input:checked')].map((x) => Number(x.value));
    if (ids.length) act(() => api.addEntries(id, ids), ids.length === 1 ? 'Atlét je pridaný' : `Pridaní atléti: ${ids.length}`);
  };
}

function viewGroupSettings() {
  shell('Skupiny a príspevky', `
    <form class="form card" id="newg">
      <b>+ Nová skupina</b>
      <label>Názov <input name="name" required placeholder="napr. Prípravka"></label>
      <label>Vek <input name="age_label" placeholder="napr. 8–10 r."></label>
      <label>Mesačne (€) <input name="monthly_fee" type="number" step="0.01" min="0" placeholder="prázdne = iba ročne"></label>
      <label>Ročne (€) <input name="annual_fee" type="number" step="0.01" min="1" required></label>
      <label>Prihlasovací kód skupiny (aspoň 6 číslic) <input name="code" inputmode="numeric" pattern="[0-9]{6,}" minlength="6" required autocomplete="off"></label>
      <button class="primary">Pridať skupinu</button>
    </form>
    <h3>Existujúce skupiny</h3>
    <p class="muted">Prázdna mesačná suma znamená, že skupina platí iba ročne.</p>
    <p class="muted small">Šípkami ↑ ↓ zmeníte poradie skupín (na prihlásení aj u správcu).</p>
    ${S.data.groups.map((g, i, all) => `<form class="form card" data-g="${g.id}">
      <div class="gord"><b>${i + 1}. ${esc(g.name)}</b><span><button type="button" class="mv" data-mv="${g.id}" data-d="-1" ${i === 0 ? 'disabled' : ''} aria-label="Posunúť vyššie">↑</button><button type="button" class="mv" data-mv="${g.id}" data-d="1" ${i === all.length - 1 ? 'disabled' : ''} aria-label="Posunúť nižšie">↓</button></span></div>
      <label>Názov <input name="name" value="${esc(g.name)}" required></label>
      <label>Vek <input name="age_label" value="${esc(g.age_label || '')}"></label>
      <label>Mesačne (€) <input name="monthly_fee" type="number" step="0.01" value="${esc(g.monthly_fee ?? '')}"></label>
      <label>Ročne (€) <input name="annual_fee" type="number" step="0.01" required value="${esc(g.annual_fee)}"></label>
      <button class="primary">Uložiť</button></form>`).join('')}`, { back: 'nastavenia' });
  $('#newg').onsubmit = (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const g = { name: String(fd.get('name')).trim(), age_label: String(fd.get('age_label')).trim(), monthly_fee: fd.get('monthly_fee') === '' ? null : Number(fd.get('monthly_fee')), annual_fee: Number(fd.get('annual_fee')), code: String(fd.get('code')) };
    act(() => api.createGroup(g), `Skupina ${g.name} pridaná. Kód: ${g.code}`);
  };
  app().querySelectorAll('[data-mv]').forEach((b) => (b.onclick = () => {
    const list = [...S.data.groups], i = list.findIndex((g) => g.id === Number(b.dataset.mv)), j = i + Number(b.dataset.d);
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    const changed = list.map((g, k) => ({ id: g.id, sort: (k + 1) * 10, old: g.sort })).filter((x) => x.sort !== x.old);
    act(async () => { for (const x of changed) await api.saveGroup({ id: x.id, sort: x.sort }); }, 'Poradie zmenené');
  }));
  app().querySelectorAll('[data-g]').forEach((form) => (form.onsubmit = (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    act(() => api.saveGroup({ id: Number(form.dataset.g), name: fd.get('name'), trainer_name: fd.get('name'), age_label: fd.get('age_label'), monthly_fee: fd.get('monthly_fee') === '' ? null : Number(fd.get('monthly_fee')), annual_fee: Number(fd.get('annual_fee')) }), 'Uložené');
  }));
}

async function viewAudit() {
  shell('História zmien', '<p class="muted">Načítavam…</p>', { back: 'nastavenia' });
  const log = await api.auditLog();
  const T = { payments: 'úhrada', month_marks: 'zaškrtnutie', members: 'atlét', groups: 'skupina' };
  const A = { INSERT: 'pridané', UPDATE: 'zmenené', DELETE: 'zmazané' };
  const nm = (mid) => { const m = S.data.members.find((x) => x.id === mid); return m ? memberName(m) + ', ' : ''; };
  const desc = (r) => {
    const x = r.new_row || r.old_row || {};
    if (x.first_name) return `${x.first_name} ${x.last_name}`;
    if (x.amount != null) return `${nm(x.member_id)}${eur(x.amount)} (${x.month === 0 ? 'rok' : MONTHS[x.month - 1]} ${x.year})`;
    if (x.month) return `${nm(x.member_id)}${MONTHS[x.month - 1]} ${x.year}${x.sick === true ? ': chýbal' : x.sick === false ? ': chodil' : ''}`;
    return x.name || '';
  };
  shell('História zmien', `<table class="tbl"><tr><th>Kedy</th><th>Čo</th><th></th></tr>${log.map((r) => `<tr><td>${esc(new Date(r.at).toLocaleString('sk-SK'))}</td><td>${T[r.table_name] || esc(r.table_name)} ${A[r.action] || ''}</td><td>${esc(desc(r))}</td></tr>`).join('') || '<tr><td colspan="3">Zatiaľ nič.</td></tr>'}</table>`, { back: 'nastavenia' });
}

// ---------- prihlásenie: výber skupiny + kód ----------
// ---------- Prihlásenie: klub -> skupina -> kód ----------
const CLUB_KEY = 'prispevky-klub';
const remembered = () => { try { return localStorage.getItem(CLUB_KEY); } catch { return null; } };
const remember = (slug) => { try { localStorage.setItem(CLUB_KEY, slug); } catch { /* */ } };
/** Klub na prihlásenie: z odkazu ?klub=..., alebo zvolený v tejto návšteve. Úvodná stránka žiadny klub sama neotvorí. */
function loginSlug() {
  const q = new URLSearchParams(location.search).get('klub');
  if (q) S.loginClub = q;
  return S.loginClub || null;
}
function leaveClub() {
  S.loginClub = null;
  if (new URLSearchParams(location.search).has('klub')) history.replaceState(null, '', location.pathname);
}
async function viewLogin() {
  app().innerHTML = '<p class="empty">Načítavam…</p>';
  let list = null, club = null, options = [];
  try {
    list = api.clubs ? await api.clubs() : null;
    if (list) {
      const slug = loginSlug();
      if (!slug) return viewLanding(list);
      club = list.find((c) => c.slug === slug);
      if (!club) { leaveClub(); toast('Klub z odkazu sa nenašiel.', true); return viewLanding(list); }
      remember(club.slug);
    }
    options = await api.loginOptions(club);
  } catch (e) { app().innerHTML = `<p class="empty">Nepodarilo sa načítať skupiny: ${esc(e.message)}</p>`; return; }
  const name = club ? club.name : CONFIG.CLUB_NAME;
  app().innerHTML = `<div class="login"><h1>${esc(name)}</h1><p class="muted">Clubo – členské príspevky</p>
    ${api.mode === 'demo' ? '<div class="demo">Ukážka: kód každej skupiny je 123456, správcu 000000.</div>' : ''}
    <p class="muted">Vyberte, kto ste: tréner skupiny alebo správca klubu</p>
    <div class="pick-group">${options.map((o, i) => `<button data-i="${i}" class="${o.admin ? 'adm' : ''}"><b>${esc(o.label)}</b>${o.sub ? `<small>${esc(o.sub)}</small>` : ''}</button>`).join('')}</div>
    ${options.length === 1 ? '<p class="muted small">Klub zatiaľ nemá skupiny. Správca ich pridá v Nastaveniach.</p>' : ''}
    ${list ? '<p><button class="link" id="home">← Úvodná stránka</button></p>' : ''}</div>`;
  if ($('#home')) $('#home').onclick = () => { leaveClub(); viewLanding(list); };
  app().querySelectorAll('[data-i]').forEach((b) => (b.onclick = () => askCode(options[Number(b.dataset.i)])));
}

/** Úvodná stránka appky: nezobrazuje zoznam klubov. */
function viewLanding(list) {
  const last = list.find((c) => c.slug === remembered());
  app().innerHTML = `<div class="landing-bg" style="background-image:url(data:image/svg+xml;base64,${sportovci}), linear-gradient(160deg, #0b5cab 0%, #083f78 100%)"><div class="landing">
    <header class="hero"><div class="hero-ico">🏃</div><h1>Clubo</h1>
    <p class="lead">Jednoduchá evidencia členských príspevkov pre športové kluby.</p></header>
    <ul class="feat">
      <li><span>✅</span>Tréner v mobile odklikne, kto zaplatil v hotovosti.</li>
      <li><span>🏦</span>Správca nahrá výpis z účtu a appka platby priradí sama.</li>
      <li><span>📊</span>Hneď vidno, kto má zaplatené a kto dlží.</li>
    </ul>
    <form id="adm" class="form card"><b>Prihlásenie klubu</b>
      <label>Názov klubu <input name="club" required autocomplete="username" value="${esc(last ? last.name : '')}"></label>
      <p class="muted small" id="admhint">Potom si vyberiete, či ste správca alebo tréner skupiny.</p>
      <label id="pwl" hidden>Heslo <input name="code" type="password" autocomplete="current-password"></label>
      <button class="primary" id="admbtn">Pokračovať</button></form>
    ${api.registerClub ? `<section class="card"><b>Nový klub?</b><p class="muted small">Registrácia je zadarmo. Stačí názov klubu, e-mail a heslo.</p>
      <button id="reg">+ Zaregistrovať klub</button></section>` : ''}
    ${api.mode === 'demo' ? '<div class="demo">Ukážka: klub „AC Stavbár Nitra“, potom Správca klubu s heslom 000000 alebo skupina s kódom 123456.</div>' : ''}</div></div>`;
  const syncForm = () => { // e-mail správcu nového klubu = rovno heslo
    const mail = $('#adm [name=club]').value.includes('@');
    $('#pwl').hidden = !mail; $('#adm [name=code]').required = mail;
    $('#admhint').hidden = mail; $('#admbtn').textContent = mail ? 'Prihlásiť sa' : 'Pokračovať';
  };
  $('#adm [name=club]').oninput = syncForm; syncForm();
  const findClub = (q) => {
    q = String(q).trim();
    const fromLink = (q.match(/[?&]klub=([^&#\s]+)/) || [])[1];
    return (list || []).find((x) => (fromLink && x.slug === decodeURIComponent(fromLink)) || x.slug === q.toLowerCase() || norm(x.name) === norm(q));
  };
  $('#adm').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const who = String(fd.get('club')).trim();
    let email = who.includes('@') ? who.toLowerCase() : null;
    if (!email) {
      const c = findClub(who);
      if (!c) return toast(list ? 'Klub sa nenašiel. Zadajte presný názov klubu (alebo e-mail správcu).' : 'V databáze chýba aktualizácia 7. Zatiaľ sa prihláste e-mailom správcu.', true);
      remember(c.slug); S.loginClub = c.slug; // výber: správca alebo skupina trénera
      return viewLogin();
    }
    try {
      await api.signIn(email, String(fd.get('code')));
      S.groupId = null; S.scroll = null; S.route = 'skupiny';
      await boot();
      if (S.data?.club) { remember(S.data.club.slug); S.loginClub = S.data.club.slug; }
    } catch (err) {
      if (/confirm/i.test(err.message)) {
        toast('Najprv potvrďte e-mail – kliknite na odkaz, ktorý sme vám poslali.', true);
        return viewCheckEmail({ email, name: '', code: String(fd.get('code')) });
      }
      toast('Nesprávne prihlasovacie údaje.', true);
    }
  };

  if ($('#reg')) $('#reg').onclick = viewRegister;
}
function askCode(o, then) {
  const needEmail = o.admin && !o.id; // správca s vlastným e-mailom
  sheet(`<form id="cf" class="form"><h2>${esc(o.label)}</h2>
    ${needEmail ? '<label>E-mail správcu <input id="em" type="email" autocomplete="username" required></label>' : ''}
    <label>${o.admin ? 'Heslo správcu' : 'Kód skupiny'} <input id="code" class="code" type="password" ${o.admin ? '' : 'inputmode="numeric"'} autocomplete="current-password" required></label>
    <div class="btns"><button class="primary">Vstúpiť</button><button type="button" data-close>Zrušiť</button></div></form>`, (d, close) => {
    const inp = $('#code', d); inp.focus();
    $('#cf', d).onsubmit = async (e) => {
      e.preventDefault();
      try {
        await api.signIn(needEmail ? $('#em', d).value.trim().toLowerCase() : o.id, inp.value);
        close(); S.groupId = null; S.scroll = null; S.route = then || 'skupiny';
        await boot();
      } catch (err) { inp.value = ''; toast('Nesprávny kód', true); }
    };
  });
}
function viewRegister() {
  app().innerHTML = `<div class="login"><h1>Nový klub</h1>
    <form id="rf" class="form card">
      <label>Názov klubu <input name="name" required placeholder="napr. AK Slávia Trnava"></label>
      <label>E-mail správcu <input name="email" type="email" required autocomplete="email"></label>
      <label>Heslo (aspoň 6 znakov) <input name="code" type="password" minlength="6" required autocomplete="new-password"></label>
      <label>Heslo znova <input name="code2" type="password" minlength="6" required autocomplete="new-password"></label>
      <p class="muted small">Na e-mail vám príde odkaz na potvrdenie. Klub sa zapne po kliknutí naň. IBAN, skupiny a ich kódy doplníte po prihlásení v Nastaveniach.</p>
      <div class="btns"><button class="primary">Zaregistrovať klub</button><button type="button" id="rback">Späť</button></div>
    </form></div>`;
  $('#rback').onclick = () => viewLogin();
  $('#rf').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const c = { name: String(fd.get('name')).trim(), email: String(fd.get('email')).trim().toLowerCase(), code: String(fd.get('code')) };
    if (c.code !== String(fd.get('code2'))) return toast('Heslá sa nezhodujú.', true);
    const btn = e.target.querySelector('.primary'); btn.disabled = true;
    try {
      await api.registerClub(c);
      viewCheckEmail(c);
    } catch (err) { btn.disabled = false; toast(err.message || String(err), true); }
  };
}
function viewCheckEmail(c) {
  app().innerHTML = `<div class="login"><h1>Skontrolujte e-mail</h1>
    <section class="card"><p>Na adresu <b>${esc(c.email)}</b> sme poslali odkaz na potvrdenie registrácie klubu${c.name ? ` <b>${esc(c.name)}</b>` : ''}.</p>
    <p>Kliknite na odkaz v e-maile. Potom sa na úvodnej stránke prihláste e-mailom a heslom.</p>
    <p class="muted small">E-mail nevidíte? Pozrite aj do priečinka Spam alebo Hromadné.</p></section>
    ${api.demoConfirm ? '<div class="btns col"><button class="primary" id="dconf">Ukážka: potvrdiť e-mail a prihlásiť sa</button></div>' : ''}
    <div class="btns col"><button id="resend">Poslať potvrdenie znova</button><button id="home2">Na úvodnú stránku</button></div></div>`;
  $('#home2').onclick = () => viewLogin();
  $('#resend').onclick = async (e) => {
    e.target.disabled = true;
    try { await api.resendConfirm(c.email); toast('Nový odkaz sme poslali na ' + c.email + '. Použite najnovší e-mail.'); }
    catch (err) { toast(err.message || String(err), true); }
    setTimeout(() => { e.target.disabled = false; }, 30000);
  };
  if ($('#dconf')) $('#dconf').onclick = async () => { await api.demoConfirm(c.email); await api.signIn(c.email, c.code); S.route = 'skupiny-nastavenie'; toast('Klub je zapnutý. Doplňte IBAN a pridajte skupiny.'); await boot(); };
}

// ---------- router ----------
function render() {
  if (!S.data) return; // medzitým odhlásený
  const [route, arg] = S.route.split('/');
  const admin = isAdmin();
  switch (route) {
    case 'clen': return viewMember(Number(arg));
    case 'prehlad': return admin ? viewOverview() : viewGroups();
    case 'nastavenia': return admin ? viewSettings() : viewGroups();
    case 'kody': return admin ? viewCodes() : viewGroups();
    case 'ucet': return admin ? viewAccount() : viewGroups();
    case 'clenovia': return admin ? viewMembersAdmin(false) : viewGroups();
    case 'vedenie': return admin ? viewMembersAdmin(true) : viewGroups();
    case 'clen-edit': return viewMemberEdit(arg);
    case 'skupiny-nastavenie': return admin ? viewGroupSettings() : viewGroups();
    case 'historia': return admin ? viewAudit() : viewGroups();
    case 'vypis': return admin ? viewStatement() : viewGroups();
    case 'import': return viewImport(arg);
    case 'preteky': return viewRaces();
    case 'pretek': return viewRace(Number(arg));
    case 'pretek-edit': return viewRaceEdit(arg);
    default: return viewGroups();
  }
}

async function boot() {
  const user = await api.session();
  if (!user) return viewLogin();
  try { S.data = await api.load(S.year); } catch (e) { app().innerHTML = `<p class="empty">Nepodarilo sa načítať dáta: ${esc(e.message)}</p>`; return; }
  render();
}

function showError(err) {
  const box = document.createElement('div');
  box.className = 'toast bad';
  box.style.bottom = '20px';
  box.textContent = 'Chyba: ' + (err?.message || String(err)) + ' – pošlite túto správu správcovi appky.';
  document.body.append(box);
}

export async function start(backend) {
  api = backend;
  window.addEventListener('error', (e) => showError(e.error || e.message));
  window.addEventListener('unhandledrejection', (e) => showError(e.reason));
  await boot();
}
