// Test nahratia atlétov a trénerov z Excelu v ukážke: node test/e2e-import.mjs
import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage(); await p.setViewport({ width: 390, height: 844 });
const errs = []; p.on('pageerror', (e) => errs.push(e.message));
await p.goto(new URL('../docs/ukazka.html', import.meta.url).href + '?klub=ac-stavbar-nitra');
const w = (t = 300) => new Promise((r) => setTimeout(r, t));
await w(); await p.evaluate(() => localStorage.clear()); await p.reload(); await w();
const login = async (i, code) => { await p.click(`[data-i="${i}"]`); await w(); await p.type('#code', code); await p.click('#cf .primary'); await w(); };
await login(0, '123456'); // tréner Gabika
await p.click('a[href^="#/import/"]'); await w();
await (await p.$('#rfile')).uploadFile(new URL('vzorky/atleti.xlsx', import.meta.url).pathname); await w(600);
await p.screenshot({ path: '/tmp/shots/i1.png', fullPage: true });
console.log('náhľad:', (await p.$eval('table.imp', (e) => e.innerText)).replace(/\s+/g, ' '));
await p.click('#impgo'); await w(800);
console.log('karta Kláry:', await (async () => { for (const a of await p.$$('th.nm a')) if ((await a.evaluate((e) => e.innerText)).includes('Klára')) { await a.click(); await w(); const t = (await p.$eval('section.card', (e) => e.innerText)).replace(/\n+/g, ' | '); await p.click('.back'); await w(); return t; } })());
console.log('v skupine:', (await p.$$eval('th.nm a', (a) => a.map((x) => x.innerText.replace('\n', ' ')))).join(', '));
await p.click('#out'); await w();
await p.click('.adm'); await w(); await p.type('#code', '000000'); await p.click('#cf .primary'); await w();
const groups = await p.$$eval('[data-group]', (x) => x.map((e) => [e.dataset.group, e.innerText]));
const staff = groups.find(([, t]) => t.startsWith('Vedenie'));
await p.click(`[data-group="${staff[0]}"]`); await w();
console.log('tlačidlo:', await p.$eval('a[href^="#/import/"]', (e) => e.innerText));
await p.click('a[href^="#/import/"]'); await w();
await (await p.$('#rfile')).uploadFile(new URL('vzorky/treneri.csv', import.meta.url).pathname); await w(600);
await p.click('#impgo'); await w(800);
console.log('vedenie:', (await p.$eval('main', (e) => e.innerText)).replace(/\s+/g, ' ').slice(0, 300));
// tréner pridá dieťa formulárom
await p.click('#out'); await w(); await login(0, '123456');
await p.click('a[href="#/clen-edit/new"]'); await w();
console.log('polia:', await p.$$eval('#f label', (l) => l.map((x) => x.childNodes[0].textContent.trim()).join(', ')));
await p.type('[name=first_name]', 'Nora'); await p.type('[name=last_name]', 'Nová');
await p.type('[name=birth_number]', '1356030005');
await p.type('[name=address_street]', 'Hlavná'); await p.type('[name=address_no]', '1'); await p.type('[name=address_city]', 'Nitra'); await p.type('[name=address_zip]', '94901');
await p.type('[name=phone]', '0905 222 333'); await p.type('[name=email]', 'nova@example.sk');
await p.screenshot({ path: '/tmp/shots/f1.png', fullPage: true });
await p.click('#f .primary'); await w();
console.log('tréner vidí:', (await p.$eval('section.card', (e) => e.innerText)).replace(/\n+/g, ' | '));
await p.click('#out'); await w();
await p.click('.adm'); await w(); await p.type('#code', '000000'); await p.click('#cf .primary'); await w();
for (const l of await p.$$('.atabs a')) if ((await l.evaluate((e) => e.innerText)) === 'Atléti') { await l.click(); await w(); break; }
await p.screenshot({ path: '/tmp/shots/a1.png' });
for (const a of await p.$$('main a[href^="#/clen/"]')) if ((await a.evaluate((e) => e.innerText)).includes('Nora')) { await a.click(); await w(); break; }
await p.click('a[href^="#/clen-edit/"]'); await w();
console.log('správca v úprave RČ:', await p.$eval('[name=birth_number]', (e) => e.value), 'dátum:', await p.$eval('[name=birth_date]', (e) => e.value));
await p.click('#f .primary'); await w();
console.log('správca vidí:', (await p.$eval('section.card', (e) => e.innerText)).replace(/\n+/g, ' | ').slice(0, 140));
console.log('CHYBY', errs); await b.close();
