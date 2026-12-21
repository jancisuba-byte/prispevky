// node test/statement.test.mjs – párovanie platieb z výpisu podľa poznámky
import assert from 'node:assert/strict';
import { matchMembers } from '../src/statement.js';
const M = [
  { id: 1, first_name: 'Ema', last_name: 'Nováková', birth_year: 2019 },
  { id: 2, first_name: 'Adam', last_name: 'Kováč', birth_year: 2014 },
  { id: 3, first_name: 'Martin', last_name: 'Kováč', birth_year: 2017 },
  { id: 4, first_name: 'Adam', last_name: 'Kováč', birth_year: 2016 }, // menovec
  { id: 5, first_name: 'Jakub', last_name: 'Tóth', birth_year: 2013 },
];
const t = (note, payer = '') => matchMembers({ note, payer }, M);
assert.deepEqual(t('Ema Nováková 2019'), { ids: [1], sure: true });
assert.deepEqual(t('prispevok 2026 Ema Novakova 2019'), { ids: [1], sure: true });
assert.deepEqual(t('Ema Nováková 2018'), { ids: [1], sure: false }); // zlý rok narodenia
assert.deepEqual(t('Adam Kovac 2016'), { ids: [4], sure: true }); // menovca rozlíši rok
assert.deepEqual(t('Adam Kovac'), { ids: [2, 4], sure: false }); // menovci bez roka
assert.deepEqual(t('Martin Kovac 2017, Adam Kovac 2014'), { ids: [2, 3], sure: true }); // súrodenci
assert.deepEqual(t('Toth 2013'), { ids: [5], sure: true }); // priezvisko + rok
assert.deepEqual(t('clensky Toth'), { ids: [5], sure: false });
assert.deepEqual(t('Jakub 2013'), { ids: [5], sure: false });
assert.equal(t('dar klubu').ids.length, 0);
console.log('statement OK');
