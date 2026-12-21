// Prehliadačový test ukážky: node test/e2e-login.mjs (potrebuje google-chrome a puppeteer-core)
import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage(); await p.setViewport({ width: 390, height: 844 });
const errs = []; p.on('pageerror', (e) => errs.push(e.message));
await p.goto(new URL('../docs/ukazka.html', import.meta.url).href);
const w = (t = 300) => new Promise((r) => setTimeout(r, t));
const shot = (n) => p.screenshot({ path: `/tmp/shots/${n}.png` });
await w(); await shot('l1');
await p.click('[data-i="1"]'); await w(); await p.type('#code', '111111'); await p.click('#cf .primary'); await w();
console.log('zlý kód, ostáva výber:', !!(await p.$('.pick-group')));
await p.evaluate(() => (document.querySelector('#code').value = '')); await p.type('#code', '123456'); await p.click('#cf .primary'); await w();
await shot('l2');
await p.click('th.nm a'); await w();
console.log('karta dieťaťa:', await p.$eval('h1', (e) => e.innerText));
await p.click('.back'); await w();
console.log('späť:', await p.$eval('h1', (e) => e.innerText));
await w(5200); console.log('at logout:', await p.evaluate(() => { const r = document.querySelector('#out').getBoundingClientRect(); const el = document.elementFromPoint(r.x + 5, r.y + 5); return el.outerHTML.slice(0, 120); })); await p.click('#out'); await w();
await p.click('.adm'); await w(); await p.type('#code', '000000'); await p.click('#cf .primary'); await w();
await shot('l3');
for (const t of ['Prehľad', 'Deti', 'Nastavenia']) {
  for (const l of await p.$$('.atabs a')) if ((await l.evaluate((e) => e.innerText)) === t) { await l.click(); await w(); break; }
  console.log(t, '->', await p.$eval('h1', (e) => e.innerText));
}
await p.click('a[href="#/kody"]'); await w();
await p.type('.codef input', '777777'); await p.click('.codef .primary'); await w();
await w(5200); console.log('at logout:', await p.evaluate(() => { const r = document.querySelector('#out').getBoundingClientRect(); const el = document.elementFromPoint(r.x + 5, r.y + 5); return el.outerHTML.slice(0, 120); })); await p.click('#out'); await w();
await p.click('[data-i="0"]'); await w(); await p.type('#code', '777777'); await p.click('#cf .primary'); await w();
console.log('Gabika s novým kódom:', await p.$eval('.ghead', (e) => e.innerText).catch(() => 'ZLYHALO'));
// tréner pridá dieťa do svojej skupiny
await p.click('#out'); await w();
await p.click('[data-i="1"]'); await w(); await p.type('#code', '123456'); await p.click('#cf .primary'); await w();
await p.click('a[href="#/clen-edit/new"]'); await w();
console.log('skupiny vo formulári:', await p.$$eval('select[name=group_id] option', (o) => o.map((x) => x.textContent)));
console.log('polia:', await p.$$eval('#f label', (l) => l.map((x) => x.childNodes[0].textContent.trim()).join(', ')));
await p.type('input[name=first_name]', 'Adam'); await p.type('input[name=last_name]', 'Nový');
await p.click('#f .primary'); await w();
console.log('po uložení:', await p.$eval('h1', (e) => e.innerText));
await p.click('.back'); await w();
console.log('v tabuľke:', (await p.$$eval('th.nm a', (a) => a.map((x) => x.innerText.replace('\n', ' ')))).join(', '));
await shot('l4');
// štvorček celý rok
await p.click('[data-yr="4"]'); await w();
console.log('po zaškrtnutí:', await p.$eval('[data-yr="4"]', (e) => e.checked), await p.evaluate(() => document.querySelector('[data-yr="4"]').closest('tr').innerText.replace(/\s+/g, ' ')));
await shot('l5');
await p.click('[data-yr="4"]'); await w();
console.log('po odškrtnutí:', await p.$eval('[data-yr="4"]', (e) => e.checked), (await p.evaluate(() => document.querySelector('[data-yr="4"]').closest('tr').innerText.replace(/\s+/g, ' '))).slice(0, 80));
console.log('nové dieťa zablokované:', await p.evaluate(() => [...document.querySelectorAll('th.nm')].find((t) => t.innerText.includes('Adam')).querySelector('input').disabled));
await p.click('#out'); await w();
await p.click('[data-i="4"]'); await w(); await p.type('#code', '123456'); await p.click('#cf .primary'); await w();
const box = await p.$('[data-yr]:not(:checked)'); await box.click(); await w();
console.log('Silvia:', (await p.$eval('table.tbl', (t) => t.innerText)).replace(/\s+/g, ' '));
console.log('CHYBY', errs);
await b.close();
