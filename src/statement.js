// Načítanie výpisu z účtu (CSV alebo XML camt.05x) a návrh spárovania platieb s atlétmi.
// Všetko beží v prehliadači, výpis sa nikam neodosiela.

export const norm = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Prečíta súbor ako text: UTF-8, a ak to nejde, Windows-1250 (staršie exporty slovenských bánk). */
export async function readText(file) {
  const buf = await file.arrayBuffer();
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { return new TextDecoder('windows-1250').decode(buf); }
}

function parseAmount(v) {
  if (v == null) return NaN;
  let s = String(v).replace(/[\s\u00a0]/g, '').replace(/(EUR|€)/gi, '');
  if (/,\d{1,2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  else s = s.replace(/,/g, '');
  return Number(s);
}
function parseDate(v) {
  const s = String(v ?? '').trim();
  let m = s.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  m = s.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return '';
}
function hash(s) { let h = 5381; for (const c of s) h = ((h * 33) ^ c.charCodeAt(0)) >>> 0; return h.toString(36); }
const withRef = (e) => ({ ...e, ref: 'vypis:' + (e.bankRef || hash([e.date, e.amount, e.note, e.payer].join('|'))) });

// ---------- CSV ----------
export function splitCsv(text, sep) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true;
    else if (c === sep) { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim()));
}
const COLS = {
  credit: /^(kredit|prijem|prijate|pripisane|credit|ma dat)/,
  debit: /^(debet|vydaj|odpisane|debit|dal)/,
  amount: /(suma|ciastka|amount|objem|hodnota)/,
  date: /(datum|date|zauctovan|splatnost|valuta)/,
  note: /(sprava|poznamk|popis|informac|ucel|remittance|detail|referenc|text)/,
  payer: /(nazov|meno|protistran|odosielatel|platitel|counterparty|name|protiucet nazov|partner)/,
  vs: /(variabil|^vs$)/,
};
function parseCsv(text) {
  const first = text.split(/\r?\n/).slice(0, 15).join('\n');
  const sep = [';', '\t', ','].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const rows = splitCsv(text.replace(/^\ufeff/, ''), sep);
  const hi = rows.findIndex((r) => r.filter((c) => Object.values(COLS).some((re) => re.test(norm(c)))).length >= 2);
  if (hi < 0) throw new Error('Vo výpise sa nenašla hlavička so stĺpcami (dátum, suma…).');
  const head = rows[hi].map(norm);
  const find = (key, skip = []) => head.findIndex((h, i) => !skip.includes(i) && COLS[key].test(h));
  const ci = { credit: find('credit'), debit: find('debit'), date: find('date'), vs: find('vs') };
  ci.amount = ci.credit >= 0 ? ci.credit : find('amount');
  ci.payer = find('payer', [ci.date, ci.amount]);
  const noteCols = head.map((h, i) => (COLS.note.test(h) && ![ci.date, ci.amount, ci.payer, ci.vs].includes(i) ? i : -1)).filter((i) => i >= 0);
  if (ci.amount < 0) throw new Error('Vo výpise sa nenašiel stĺpec so sumou.');
  const out = [];
  for (const r of rows.slice(hi + 1)) {
    let amount = parseAmount(r[ci.amount]);
    if (ci.credit < 0 && ci.debit >= 0 && !(amount > 0)) continue;
    if (!(amount > 0)) continue; // iba prijaté platby
    out.push(withRef({
      date: parseDate(r[ci.date]), amount: Math.round(amount * 100) / 100,
      note: noteCols.map((i) => r[i]).filter(Boolean).join(' ').trim(),
      payer: ci.payer >= 0 ? (r[ci.payer] || '').trim() : '', vs: ci.vs >= 0 ? (r[ci.vs] || '').trim() : '',
    }));
  }
  return out;
}

// ---------- XML camt.053 / camt.054 ----------
function parseCamt(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('Súbor XML sa nedá prečítať.');
  const all = (el, name) => [...el.getElementsByTagNameNS('*', name)];
  const one = (el, ...path) => { let cur = [el]; for (const p of path) cur = cur.flatMap((c) => all(c, p)); return cur[0]?.textContent?.trim() || ''; };
  const out = [];
  for (const n of all(doc, 'Ntry')) {
    if (one(n, 'CdtDbtInd') !== 'CRDT') continue;
    const amount = parseAmount(one(n, 'Amt'));
    if (!(amount > 0)) continue;
    const notes = all(n, 'Ustrd').map((x) => x.textContent.trim());
    const e2e = one(n, 'EndToEndId');
    const vs = (e2e.match(/VS\/?(\d+)/i) || [])[1] || one(n, 'CdtrRefInf', 'Ref') || '';
    out.push(withRef({
      date: parseDate(one(n, 'BookgDt') || one(n, 'ValDt')), amount: Math.round(amount * 100) / 100,
      note: notes.join(' '), payer: one(n, 'Dbtr', 'Nm') || one(n, 'RltdPties', 'Nm'), vs,
      bankRef: one(n, 'AcctSvcrRef') || one(n, 'NtryRef') || '',
    }));
  }
  return out;
}

export function parseStatement(text) {
  return /^\s*(<\?xml|<Document)/.test(text) ? parseCamt(text) : parseCsv(text);
}

// ---------- párovanie ----------
const hasWord = (text, w) => w && new RegExp(`(^| )${w}( |$)`).test(text);

/**
 * Nájde atlétov podľa poznámky k platbe. Rodičia píšu „Meno Priezvisko rok narodenia“.
 * sure = celé meno (a rok narodenia, ak je v poznámke) alebo priezvisko + rok narodenia jednoznačne.
 */
export function matchMembers(entry, members) {
  const text = norm(`${entry.note} ${entry.payer}`);
  const noteText = norm(entry.note);
  const years = new Set((noteText.match(/\b(19|20)\d\d\b/g) || []).map(Number));
  const yearOk = (m) => years.has(Number(m.birth_year));
  const narrow = (list) => (years.size && list.some(yearOk) ? list.filter(yearOk) : list);
  // celé meno; rovnaké meno viackrát (menovci) rozlíši rok narodenia
  const full = members.filter((m) => hasWord(text, norm(m.first_name)) && hasWord(text, norm(m.last_name)));
  if (full.length) {
    const byName = new Map();
    for (const m of full) { const k = norm(memberKey(m)); byName.set(k, [...(byName.get(k) || []), m]); }
    const picked = [...byName.values()].flatMap((list) => (list.length > 1 ? narrow(list) : list));
    const ambiguous = [...byName.values()].some((list) => list.length > 1 && narrow(list).length > 1);
    // napísaný rok narodenia (nie rok platby) nesedí s dieťaťom -> radšej skontrolovať
    const birthLike = [...years].filter((y) => y <= new Date().getFullYear() - 3);
    const yearClash = picked.length === 1 && !!picked[0].birth_year && birthLike.length > 0 && !yearOk(picked[0]);
    return { ids: picked.map((m) => m.id), sure: !ambiguous && !yearClash };
  }
  const byLast = members.filter((m) => hasWord(noteText, norm(m.last_name)));
  if (years.size) {
    const ly = byLast.filter(yearOk);
    if (ly.length === 1) return { ids: [ly[0].id], sure: true };
    const fy = members.filter((m) => hasWord(noteText, norm(m.first_name)) && yearOk(m));
    if (!byLast.length && fy.length === 1) return { ids: [fy[0].id], sure: false };
  }
  if (byLast.length === 1) return { ids: [byLast[0].id], sure: false };
  return { ids: [], sure: false, candidates: byLast.map((m) => m.id) };
}
const memberKey = (m) => `${m.first_name} ${m.last_name}`;

/**
 * Rozdelí sumu na nezaplatené mesiace vybraných atlétov (od najstarších).
 * chargesOf(m) vráti predpis na rok, annualOk(m) či môže platiť ročne, annualFee(m) ročnú sumu.
 */
export function allocate(amount, members, { chargesOf, annualOk, annualFee }) {
  let left = Math.round(amount * 100) / 100;
  const items = [];
  // jeden atlét a suma aspoň ročný príspevok -> ročná platba
  if (members.length === 1) {
    const m = members[0], ch = chargesOf(m);
    const annual = ch.find((c) => c.month === 0);
    const noMonthlyPaid = !ch.some((c) => c.month > 0 && c.paidAmount > 0);
    if (annual && !annual.paid) {
      const pay = Math.min(left, annual.amount - annual.paidAmount);
      items.push({ member: m, month: 0, amount: pay }); left -= pay;
      return { items, left: Math.round(left * 100) / 100 };
    }
    if (!annual && annualOk(m) && noMonthlyPaid && left >= annualFee(m)) {
      items.push({ member: m, month: 0, amount: annualFee(m), switchToAnnual: true }); left -= annualFee(m);
      return { items, left: Math.round(left * 100) / 100 };
    }
  }
  for (const m of members) {
    const open = chargesOf(m).filter((c) => !c.paid).sort((a, b) => (b.due - a.due) || (a.month - b.month));
    for (const c of open) {
      if (left <= 0) break;
      const pay = Math.min(left, c.amount - c.paidAmount);
      items.push({ member: m, month: c.month, amount: pay }); left -= pay;
    }
  }
  return { items, left: Math.round(left * 100) / 100 };
}
