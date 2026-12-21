// Test nahratia výpisu z účtu v ukážke: node test/e2e-vypis.mjs (potrebuje google-chrome a puppeteer-core)
import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage(); await p.setViewport({ width: 390, height: 844 });
const errs = []; p.on('pageerror', (e) => errs.push(e.message));
await p.goto(new URL('../docs/ukazka.html', import.meta.url).href + '?klub=ac-stavbar-nitra');
const w = (t = 300) => new Promise((r) => setTimeout(r, t));
const txt = async () => (await p.$eval('main', (e) => e.innerText)).replace(/\n+/g, ' | ');
await w(); await p.evaluate(() => localStorage.clear()); await p.reload(); await w();
await p.click('.adm'); await w(); await p.type('#code', '000000'); await p.click('#cf .primary'); await w();
for (const l of await p.$$('.atabs a')) if ((await l.evaluate((e) => e.innerText)) === 'Prehľad') { await l.click(); await w(); break; }
await p.click('a[href="#/vypis"]'); await w();
const up = async (f) => { const i = await p.$('#stfile'); await i.uploadFile(new URL(f, import.meta.url).pathname); await w(600); };
await up('vzorky/vypis-1250.csv');
await p.screenshot({ path: '/tmp/shots/v1.png', fullPage: true });
console.log('CSV:', await txt());
await p.click('#stsave'); await w(800);
console.log('PO ZÁPISE:', (await txt()).slice(0, 400));
await p.click('#stnew'); await w(); await up('vzorky/vypis-1250.csv');
console.log('ZNOVA:', (await txt()).slice(0, 300));
await p.click('#stnew'); await w(); await up('vzorky/vypis.xml');
console.log('XML:', await txt());
await p.click('#stsave'); await w(800);
console.log('úhrady z výpisu:', await p.evaluate(() => JSON.parse(localStorage.getItem('acsn-prispevky-demo-v10')).payments
  .filter((x) => String(x.note || '').startsWith('vypis:')).map((x) => `${x.member_id}/${x.month}/${x.amount}`).join(' ')));
console.log('CHYBY', errs); await b.close();
