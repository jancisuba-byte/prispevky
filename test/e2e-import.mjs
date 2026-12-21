// Test nahratia atlétov a trénerov z Excelu v ukážke: node test/e2e-import.mjs
import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage(); await p.setViewport({ width: 390, height: 844 });
const errs = []; p.on('pageerror', (e) => errs.push(e.message));
await p.goto(new URL('../docs/ukazka.html', import.meta.url).href);
const w = (t = 300) => new Promise((r) => setTimeout(r, t));
await w(); await p.evaluate(() => localStorage.clear()); await p.reload(); await w();
const login = async (i, code) => { await p.click(`[data-i="${i}"]`); await w(); await p.type('#code', code); await p.click('#cf .primary'); await w(); };
await login(0, '123456'); // tréner Gabika
await p.click('a[href^="#/import/"]'); await w();
await (await p.$('#rfile')).uploadFile(new URL('vzorky/atleti.xlsx', import.meta.url).pathname); await w(600);
await p.screenshot({ path: '/tmp/shots/i1.png', fullPage: true });
console.log('náhľad:', (await p.$eval('table.imp', (e) => e.innerText)).replace(/\s+/g, ' '));
await p.click('#impgo'); await w(800);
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
console.log('CHYBY', errs); await b.close();
