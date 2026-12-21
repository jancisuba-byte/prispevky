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

const COLS = {
  full: /^(meno a priezvisko|priezvisko a meno|cele meno|atlet|trener|clen|name)$/,
  first: /^(meno|krstne meno|first name)$/,
  last: /^(priezvisko|last name|surname)$/,
  birth: /(rok narodenia|narodeni|narodenia|datum nar|rocnik|^rok$|^nar)/,
  parent: /(rodic|zakonny|matka|otec)/,
  phone: /(telefon|mobil|tel c|^tel$)/,
  email: /(mail)/,
};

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

/** Z riadkov tabuľky urobí zoznam {first_name, last_name, birth_year, parent_name, phone, email}. */
export function parseRoster(rows) {
  const hi = rows.slice(0, 10).findIndex((r) => r.some((c) => Object.values(COLS).some((re) => re.test(norm(c)))));
  let ci, body;
  if (hi >= 0) {
    const head = rows[hi].map(norm);
    const f = (k) => head.findIndex((h) => COLS[k].test(h));
    ci = { full: f('full'), first: f('first'), last: f('last'), birth: f('birth'), parent: f('parent'), phone: f('phone'), email: f('email') };
    body = rows.slice(hi + 1);
  } else { // bez hlavičky: meno, priezvisko, rok narodenia
    ci = { full: -1, first: 0, last: 1, birth: 2, parent: -1, phone: -1, email: -1 };
    body = rows;
  }
  if (ci.full < 0 && (ci.first < 0 || ci.last < 0)) {
    if (ci.first >= 0 && ci.last < 0) { ci.full = ci.first; ci.first = -1; }
    else throw new Error('V tabuľke chýba stĺpec Meno alebo Priezvisko.');
  }
  const out = [];
  for (const r of body) {
    let first = '', last = '';
    if (ci.first >= 0 && ci.last >= 0) { first = cap(r[ci.first]); last = cap(r[ci.last]); }
    else {
      const parts = cap(r[ci.full]).split(' ');
      if (/priezvisko a meno/.test(norm(rows[hi]?.[ci.full] || ''))) { last = parts.shift() || ''; first = parts.join(' '); }
      else { last = parts.length > 1 ? parts.pop() : ''; first = parts.join(' '); }
    }
    if (!first && !last) continue;
    out.push({
      first_name: first, last_name: last,
      birth_year: ci.birth >= 0 ? birthYear(r[ci.birth]) : null,
      parent_name: ci.parent >= 0 ? cap(r[ci.parent]) : '',
      phone: ci.phone >= 0 ? cap(r[ci.phone]) : '',
      email: ci.email >= 0 ? cap(r[ci.email]) : '',
    });
  }
  return out;
}
