// Záložky Atléti a Vedenie/Tréneri: stav platieb a filter. node test/e2e-prehlad.mjs
import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const p = await b.newPage(); await p.setViewport({ width: 390, height: 844 });
const errs = []; p.on('pageerror', (e) => errs.push(e.message));
await p.goto(new URL('../docs/ukazka.html', import.meta.url).href + '?klub=ac-stavbar-nitra');
const w = (t = 300) => new Promise((r) => setTimeout(r, t));
await w(); await p.evaluate(() => localStorage.clear()); await p.reload(); await w();
await p.click('.adm'); await w(); await p.type('#code', '000000'); await p.click('#cf .primary'); await w();
const tab = async (t) => { for (const l of await p.$$('.atabs a')) if ((await l.evaluate((e) => e.innerText)) === t) { await l.click(); await w(); return; } };
for (const t of ['Atléti', 'Vedenie/Tréneri']) {
  await tab(t);
  console.log(t, await p.$$eval('[data-pf]', (x) => x.map((e) => e.innerText).join(' | ')));
  await p.click('[data-pf="owe"]'); await w();
  console.log('  nezaplatení:', await p.$$eval('.list .name', (x) => x.map((e) => e.innerText).join(', ')));
  console.log('  značky:', await p.$$eval('.list .badge', (x) => [...new Set(x.map((e) => e.innerText.split(' ')[0]))].join(',')));
  await p.screenshot({ path: `/tmp/shots/p-${t[0]}.png` });
  await p.click('[data-pf="all"]'); await w();
}
console.log('CHYBY', errs); await b.close();
