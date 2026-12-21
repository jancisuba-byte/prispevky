// Nahratie zoznamu atlétov / trénerov z Excelu (.xlsx) alebo CSV. Beží iba v prehliadači.
import { unzipSync, strFromU8 } from 'fflate';
import { norm, readText, splitCsv } from './statement.js';

/** Prečíta prvý hárok .xlsx ako pole riadkov (pole textov). */
function readXlsx(buf) {
  let files;
  try { files = unzipSync(new Uint8Array(buf)); } catch { throw new Error('Súbor sa nedá otvoriť. Uložte ho v Exceli ako .xlsx alebo .csv.'); }
  const xml = (name) => (files[name] ? new DOMParser().parseFromString(strFromU8(files[name]), 'application/xml') : null);
  const all = (el, name) => [...el.getElementsByTagNameNS('*', name)];
  // prvý hárok podľa workbook.xml a jeho väzieb
  let sheetPath = 'xl/worksheets/sheet1.xml';
  const wb = xml('xl/workbook.xml'), rels = xml('xl/_rels/workbook.xml.rels');
  const first = wb && all(wb, 'sheet')[0];
  if (first && rels) {
    const rid = first.getAttribute('r:id') || first.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
    const rel = all(rels, 'Relationship').find((r) => r.getAttribute('Id') === rid);
    if (rel) { const t = rel.getAttribute('Target').replace(/^\//, ''); sheetPath = t.startsWith('xl/') ? t : 'xl/' + t; }
  }
  const sheet = xml(sheetPath);
  if (!sheet) throw new Error('V súbore sa nenašiel hárok s údajmi.');
  const ss = xml('xl/sharedStrings.xml');
  const strings = ss ? all(ss, 'si').map((si) => all(si, 't').map((t) => t.textContent).join('')) : [];
  const col = (ref) => [...ref.replace(/\d+/g, '')].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  const rows = [];
  for (const r of all(sheet, 'row')) {
    const row = [];
    for (const c of all(r, 'c')) {
      const t = c.getAttribute('t'), v = all(c, 'v')[0]?.textContent ?? '';
      const val = t === 's' ? strings[Number(v)] ?? '' : t === 'inlineStr' ? all(c, 't').map((x) => x.textContent).join('') : v;
      row[col(c.getAttribute('r') || 'A')] = val;
    }
    rows.push(Array.from(row, (x) => (x == null ? '' : String(x).trim())));
  }
  return rows.filter((r) => r.some(Boolean));
}

export async function readTable(file) {
  const buf = await file.arrayBuffer();
  const head = new Uint8Array(buf.slice(0, 4));
  if (head[0] === 0x50 && head[1] === 0x4b) return readXlsx(buf); // .xlsx (zip)
  if (head[0] === 0xd0 && head[1] === 0xcf) throw new Error('Starý formát .xls appka nevie prečítať. V Exceli dajte Uložiť ako → .xlsx.');
  const text = await readText(file);
  const first = text.split(/\r?\n/).slice(0, 10).join('\n');
  const sep = [';', '\t', ','].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  return splitCsv(text.replace(/^\ufeff/, ''), sep).map((r) => r.map((x) => x.trim()));
}

// poradie je dôležité: prvý pasujúci kľúč vyhráva (napr. „Telefón (zákonný zástupca)“ je telefón, nie rodič)
const COLS = [
  ['birth_number', /^(rodne cislo|rc$|r c$)/],
  ['birth', /(datum narodenia|rok narodenia|narodeni|narodenia|datum nar|rocnik|^rok$|^nar)/],
  ['phone', /(telefon|mobil|tel c|^tel$)/],
  ['email', /(mail)/],
  ['zip', /^(psc|postove smerovacie)/],
  ['no', /(popisne|supisne|orientacne|cislo domu|^cislo$|^c d$)/],
  ['city', /^(mesto|obec|mesto obec)/],
  ['street', /^(ulica)/],
  ['address', /^(adresa|bydlisko|trvale bydlisko)/],
  ['full', /^(dieta|meno a priezvisko|priezvisko a meno|cele meno|atlet|trener|clen|name)\b/],
  ['first', /^(meno|krstne meno|first name)$/],
  ['last', /^(priezvisko|last name|surname)$/],
  ['parent', /(rodic|zakonny|matka|otec)/],
];
const colKey = (h) => COLS.find(([, re]) => re.test(h))?.[0];

/** Dátum z 3.6.2013, 03.06.2013, 2013-06-03 alebo z čísla dátumu z Excelu -> 'RRRR-MM-DD' (inak ''). */
export function parseDateSk(v) {
  const s = String(v ?? '').trim();
  const iso = (y, m, d) => (m >= 1 && m <= 12 && d >= 1 && d <= 31 ? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : '');
  if (/^\d{5}(\.\d+)?$/.test(s)) { const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(s)) * 864e5); return iso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()); }
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/); if (m) return iso(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})$/); if (m) return iso(+m[3], +m[2], +m[1]);
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); if (m) return iso(+m[3], +m[2], +m[1]);
  return '';
}

/** Rodné číslo: vráti {value:'RRMMDD/XXXX', date:'RRRR-MM-DD'} alebo {error}. Prázdne -> {value:''}. */
export function checkBirthNumber(v) {
  const s = String(v ?? '').replace(/\s/g, '');
  if (!s) return { value: '' };
  const m = s.match(/^(\d{2})(\d{2})(\d{2})\/?(\d{3,4})$/);
  if (!m) return { error: 'Rodné číslo má tvar 130603/1234.' };
  const digits = m[1] + m[2] + m[3] + m[4];
  let yy = Number(m[1]), mm = Number(m[2]); const dd = Number(m[3]);
  if (mm > 70) mm -= 70; else if (mm > 50) mm -= 50; else if (mm > 20) mm -= 20;
  const year = digits.length === 9 ? 1900 + yy : yy < 54 ? 2000 + yy : 1900 + yy;
  if (digits.length === 10) {
    const r = Number(digits.slice(0, 9)) % 11;
    if (!(r === Number(digits[9]) || (r === 10 && digits[9] === '0'))) return { error: 'Rodné číslo nie je platné (nesedí kontrolná číslica).' };
  }
  const date = parseDateSk(`${dd}.${mm}.${year}`);
  if (!date) return { error: 'Rodné číslo nie je platné (zlý dátum).' };
  return { value: `${m[1]}${m[2]}${m[3]}/${m[4]}`, date };
}

/** Rok narodenia z 2015, 12.5.2015, 2015-05-12 alebo z čísla dátumu z Excelu. */
export function birthYear(v) {
  const s = String(v ?? '').trim();
  if (!s) return null;
  if (/^\d{5}(\.\d+)?$/.test(s)) return new Date(Date.UTC(1899, 11, 30) + Number(s) * 864e5).getUTCFullYear(); // dátum z Excelu
  let m = s.match(/(19|20)\d\d/);
  if (m) return Number(m[0]);
  m = s.match(/\b(\d{2})$/); // 12.5.15
  if (m) { const y = Number(m[1]); return y > (new Date().getFullYear() % 100) ? 1900 + y : 2000 + y; }
  return null;
}
const cap = (s) => String(s || '').trim().replace(/\s+/g, ' ');

/** „Hlavná 12, 949 01 Nitra“ -> {street, no, city, zip} */
export function splitAddress(a) {
  const s = cap(a); if (!s) return {};
  const out = {};
  const z = s.match(/\b(\d{3})\s?(\d{2})\b/);
  let rest = s;
  if (z) { out.zip = `${z[1]} ${z[2]}`; out.city = cap(s.slice(z.index + z[0].length).replace(/^[,\s]+/, '')); rest = s.slice(0, z.index); }
  const parts = rest.split(',').map(cap).filter(Boolean);
  const first = parts.shift() || '';
  const n = first.match(/^(.*?)\s+(\d+[\w/]*)$/);
  if (n) { out.street = n[1]; out.no = n[2]; } else out.street = first;
  if (!out.city && parts.length) out.city = parts.join(', ');
  return out;
}

/** Z riadkov tabuľky urobí zoznam atlétov s údajmi. */
export function parseRoster(rows) {
  const hi = rows.slice(0, 10).findIndex((r) => r.filter((c) => colKey(norm(c))).length >= 1 && r.some((c) => /meno|priezvisko|dieta|name|atlet|trener|clen/.test(norm(c))));
  const ci = {}; let body, headFull = '';
  if (hi >= 0) {
    rows[hi].forEach((h, i) => { const k = colKey(norm(h)); if (k && ci[k] == null) ci[k] = i; });
    headFull = norm(rows[hi][ci.full] || '');
    body = rows.slice(hi + 1);
  } else { // bez hlavičky: meno, priezvisko, rok narodenia
    Object.assign(ci, { first: 0, last: 1, birth: 2 });
    body = rows;
  }
  if (ci.full == null && (ci.first == null || ci.last == null)) {
    if (ci.first != null) { ci.full = ci.first; delete ci.first; }
    else throw new Error('V tabuľke chýba stĺpec s menom (Dieťa alebo Meno a Priezvisko).');
  }
  const get = (r, k) => (ci[k] != null ? cap(r[ci[k]]) : '');
  const out = [];
  for (const r of body) {
    let first = '', last = '';
    if (ci.first != null && ci.last != null) { first = get(r, 'first'); last = get(r, 'last'); }
    else {
      const parts = get(r, 'full').split(' ').filter(Boolean);
      if (/priezvisko a meno/.test(headFull)) { last = parts.shift() || ''; first = parts.join(' '); }
      else { last = parts.length > 1 ? parts.pop() : ''; first = parts.join(' '); }
    }
    if (!first && !last) continue;
    const bn = checkBirthNumber(get(r, 'birth_number'));
    const rawBirth = ci.birth != null ? r[ci.birth] : '';
    const birth_date = parseDateSk(rawBirth) || bn.date || '';
    const addr = ci.address != null ? splitAddress(get(r, 'address')) : {};
    out.push({
      first_name: first, last_name: last,
      birth_date: birth_date || null,
      birth_year: birth_date ? Number(birth_date.slice(0, 4)) : birthYear(rawBirth),
      birth_number: bn.value || '', bn_error: bn.error || '',
      address_street: get(r, 'street') || addr.street || '', address_no: get(r, 'no') || addr.no || '',
      address_city: get(r, 'city') || addr.city || '', address_zip: get(r, 'zip') || addr.zip || '',
      parent_name: get(r, 'parent'), phone: get(r, 'phone'), email: get(r, 'email'),
    });
  }
  return out;
}
