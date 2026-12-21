import assert from 'node:assert/strict';
import { chargesFor, sumDebt, planFor } from '../src/fees.js';
const g40 = { monthly_fee: 40, annual_fee: 400 };
const g300 = { monthly_fee: null, annual_fee: 300 };
const today = new Date(2026, 2, 15); // 15. 3. 2026

// mesačne, chorý vo februári -> jan 40, feb 30, mar 40 splatné
let c = chargesFor({ joined_on: '2020-09-01', plan: 'monthly' }, g40, 2026, new Map([[2, true], [1, false]]), [], today);
assert.equal(c.length, 12);
assert.equal(sumDebt(c), 110);
assert.equal(c[1].amount, 30);
// zaplatený január
c = chargesFor({ joined_on: '2020-09-01', plan: 'monthly' }, g40, 2026, new Map([[2, true], [1, false]]), [{ month: 1, amount: 40 }], today);
assert.equal(sumDebt(c), 70);
// ročne 400, splatné hneď
c = chargesFor({ joined_on: '2020-09-01', plan: 'annual' }, g40, 2026, new Map([[2, true], [1, false]]), [], today);
assert.deepEqual(c.map((x) => [x.month, x.amount]), [[0, 400]]);
assert.equal(sumDebt(c), 400);
// nový člen od marca chce ročne -> iba mesačne, od marca
const nm = { joined_on: '2026-03-10', plan: 'annual' };
assert.equal(planFor(nm, g40, 2026), 'monthly');
c = chargesFor(nm, g40, 2026, new Map(), [], today);
assert.equal(c[0].month, 3); assert.equal(c.length, 10); assert.equal(sumDebt(c), 40);
// tréner výslovne odklikol „celý rok“ -> ročne aj pre nového člena
assert.equal(planFor({ ...nm, plans: { 2026: 'annual' } }, g40, 2026), 'annual');
// v ďalšom roku už môže ročne
assert.equal(planFor(nm, g40, 2027), 'annual');
// Silvia skupina: iba ročne, choroba sa neráta
c = chargesFor({ joined_on: '2019-01-01', plan: 'monthly' }, g300, 2026, new Map([[1, true], [2, true]]), [], today);
assert.deepEqual(c.map((x) => [x.month, x.amount]), [[0, 300]]);
// júl a august sa platia
c = chargesFor({ joined_on: '2020-01-01' }, g40, 2026, new Map(), [], new Date(2026, 11, 31));
assert.equal(sumDebt(c), 480);
// odišiel v máji
c = chargesFor({ joined_on: '2020-01-01', left_on: '2026-05-20' }, g40, 2026, new Map(), [], new Date(2026, 11, 31));
assert.equal(sumDebt(c), 200);
// budúci člen
assert.equal(chargesFor({ joined_on: '2027-01-05' }, g40, 2026).length, 0);
assert.equal(chargesFor({ joined_on: '2020-09-01' }, g40, 2026, new Map([[1, false]]), [], today)[0].marked, true);
assert.equal(chargesFor({ joined_on: '2020-09-01' }, g40, 2026, new Map(), [], today)[0].marked, false);
console.log('fees OK');
