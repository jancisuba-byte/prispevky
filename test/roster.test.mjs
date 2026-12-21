// node test/roster.test.mjs – rok narodenia a čítanie stĺpcov
import assert from 'node:assert/strict';
import { birthYear, parseRoster } from '../src/roster.js';
assert.equal(birthYear('2015'), 2015); assert.equal(birthYear('12.5.2016'), 2016); assert.equal(birthYear('42502'), 2016);
assert.equal(birthYear(''), null);
assert.deepEqual(parseRoster([['Meno', 'Priezvisko', 'Rok narodenia'], ['Ema', 'Nováková', '2019']]).map((r) => [r.first_name, r.last_name, r.birth_year]), [['Ema', 'Nováková', 2019]]);
assert.deepEqual(parseRoster([['Meno a priezvisko', 'Ročník'], ['Marta Kováčová', '1980']]).map((r) => [r.first_name, r.last_name, r.birth_year]), [['Marta', 'Kováčová', 1980]]);
assert.deepEqual(parseRoster([['Priezvisko a meno'], ['Kováčová Marta']]).map((r) => [r.first_name, r.last_name]), [['Marta', 'Kováčová']]);
assert.deepEqual(parseRoster([['Ema', 'Nováková', '2019']]).map((r) => r.last_name), ['Nováková']);
console.log('roster OK');
import { checkBirthNumber, parseDateSk, splitAddress } from '../src/roster.js';
assert.equal(parseDateSk('03.06.2013'), '2013-06-03'); assert.equal(parseDateSk('3.6.2013'), '2013-06-03'); assert.equal(parseDateSk('41428'), '2013-06-03');
assert.equal(checkBirthNumber('1306030000').error, undefined, 'RČ chlapec'); assert.equal(checkBirthNumber('130603/0000').date, '2013-06-03');
assert.equal(checkBirthNumber('1356030005').date, '2013-06-03'); // dievča +50
assert.ok(checkBirthNumber('1306030001').error); assert.ok(checkBirthNumber('abc').error);
assert.deepEqual(splitAddress('Hlavná 12, 949 01 Nitra'), { zip: '949 01', city: 'Nitra', street: 'Hlavná', no: '12' });
const rr = parseRoster([['Dieťa (Meno Priezvisko)', 'Dátum narodenia (dieťa)', 'Rodné číslo (dieťa)', 'Ulica', 'Popisné číslo', 'Mesto', 'PSČ', 'Telefónne číslo (zákonný zástupca)', 'E-mail (zákonný zástupca)'],
  ['Nora Nová', '03.06.2013', '1356030005', 'Hlavná', '12', 'Nitra', '949 01', '0905 111 222', 'a@b.sk']])[0];
assert.deepEqual([rr.first_name, rr.last_name, rr.birth_date, rr.birth_year, rr.birth_number, rr.address_street, rr.address_no, rr.address_city, rr.address_zip, rr.phone, rr.email, rr.parent_name],
  ['Nora', 'Nová', '2013-06-03', 2013, '135603/0005', 'Hlavná', '12', 'Nitra', '949 01', '0905 111 222', 'a@b.sk', '']);
console.log('roster 2 OK');
