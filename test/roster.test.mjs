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
