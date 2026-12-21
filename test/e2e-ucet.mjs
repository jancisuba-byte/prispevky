// Test nastavenia účtu klubu v ukážke: node test/e2e-ucet.mjs
import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage(); await p.setViewport({ width: 390, height: 844 });
const errs = []; p.on('pageerror', (e) => errs.push(e.message));
await p.goto(new URL('../docs/ukazka.html', import.meta.url).href + '?klub=ac-stavbar-nitra');
const w = (t = 300) => new Promise((r) => setTimeout(r, t));
await w(); await p.evaluate(() => localStorage.clear()); await p.reload(); await w();
await p.click('.adm'); await w(); await p.type('#code', '000000'); await p.click('#cf .primary'); await w();
for (const l of await p.$$('.atabs a')) if ((await l.evaluate((e) => e.innerText)) === 'Nastavenia') { await l.click(); await w(); break; }
await p.click('a[href="#/ucet"]'); await w();
console.log('pôvodne:', await p.$eval('[name=iban]', (e) => e.value), '/', await p.$eval('[name=account_name]', (e) => e.value));
const set = async (sel, v) => { await p.$eval(sel, (e) => (e.value = '')); await p.type(sel, v); };
await set('[name=iban]', 'SK59 6500 0000 0000 2023 6791'); await p.click('#acc .primary'); await w();
console.log('zlý IBAN:', await p.$eval('.toast', (e) => e.innerText).catch(() => 'bez hlášky'));
await w(5200);
await set('[name=iban]', 'SK31 1200 0000 1987 4263 7541'); await set('[name=account_name]', 'AC Stavbár Nitra – príspevky');
await p.click('#acc .primary'); await w();
await p.screenshot({ path: '/tmp/shots/u1.png' });
await p.click('.atabs a'); await w(); await p.click('th.nm a'); await w();
console.log('karta dieťaťa:', await p.$eval('section.card .small', (e) => e.innerText));
console.log('CHYBY', errs); await b.close();
